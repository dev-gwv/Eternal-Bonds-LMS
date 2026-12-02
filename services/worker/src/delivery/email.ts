import type { Env } from '../env.ts';

/**
 * Sending email, behind one interface.
 *
 * Two implementations: Resend, and a console one that logs what it would have
 * sent. The console adapter is the default and is not a placeholder — sending
 * from a domain without SPF, DKIM and DMARC is how a club's address ends up on
 * a blocklist on its first campaign, permanently. Until those records exist,
 * logging is the correct behaviour, and `EMAIL_PROVIDER` is what changes it.
 */

export type Email = {
  to: string;
  subject: string;
  /** Both, always. A text/plain part materially improves deliverability. */
  html: string;
  text: string;
};

export interface Mailer {
  readonly name: string;
  send(email: Email): Promise<{ id: string }>;
}

class ConsoleMailer implements Mailer {
  readonly name = 'console';
  async send(email: Email) {
    console.log(
      JSON.stringify({
        mail: 'would_send',
        to: redact(email.to),
        subject: email.subject,
        chars: email.text.length,
      }),
    );
    return { id: `console-${crypto.randomUUID()}` };
  }
}

class ResendMailer implements Mailer {
  readonly name = 'resend';
  constructor(private readonly env: Env) {}

  async send(email: Email) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.env.EMAIL_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.env.EMAIL_FROM,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
        ...(this.env.EMAIL_REPLY_TO ? { reply_to: this.env.EMAIL_REPLY_TO } : {}),
      }),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      // Thrown, not swallowed: the caller records the failure against the
      // notification so it is visible rather than silently undelivered.
      throw new Error(`Resend rejected the message (${res.status}): ${detail.slice(0, 200)}`);
    }
    const body = (await res.json()) as { id: string };
    return { id: body.id };
  }
}

/**
 * SMTP over implicit TLS (port 465) — for Google Workspace (smtp.gmail.com)
 * with an app password, or any other SMTP server.
 *
 * Runs on Cloudflare Workers through `cloudflare:sockets`; there is no SMTP
 * library because the conversation is six commands. On Bun (a laptop) the
 * module does not exist, so local development stays on the console mailer.
 *
 * Gmail only sends as the signed-in account or one of its "Send mail as"
 * aliases, so a placeholder From (example.com) falls back to SMTP_USER.
 */
class SmtpMailer implements Mailer {
  readonly name = 'smtp';
  constructor(private readonly env: Env) {}

  async send(email: Email) {
    const { SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASSWORD: pass } = this.env;
    const from = fromHeader(this.env.EMAIL_FROM, user);
    const fromAddress = addressOf(from);
    const messageId = `<${crypto.randomUUID()}@${fromAddress.split('@')[1] ?? 'mail'}>`;

    // @ts-ignore — a Workers built-in; Bun and Node have no such module.
    const sockets = await import('cloudflare:sockets');
    const socket = sockets.connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let buffer = '';

    /** One SMTP reply, which may span several lines ("250-…" then "250 …"). */
    const reply = async (): Promise<{ code: number; text: string }> => {
      for (;;) {
        const lines = buffer.split('\r\n');
        const last = lines.findIndex((l) => /^\d{3} /.test(l));
        if (last !== -1) {
          const text = lines.slice(0, last + 1).join('\n');
          buffer = lines.slice(last + 1).join('\r\n');
          return { code: Number(lines[last]!.slice(0, 3)), text };
        }
        const { value, done } = await reader.read();
        if (done) throw new Error(`SMTP connection closed. Last: ${buffer.slice(0, 200)}`);
        buffer += decoder.decode(value, { stream: true });
      }
    };
    const expect = async (codes: number[], what: string) => {
      const r = await reply();
      if (!codes.includes(r.code)) {
        // Never includes the password: AUTH is the only line that carries it,
        // and only the server's answer is quoted.
        throw new Error(`SMTP ${what} failed (${r.code}): ${r.text.slice(0, 300)}`);
      }
      return r;
    };
    const command = async (line: string, codes: number[], what: string) => {
      await writer.write(encoder.encode(`${line}\r\n`));
      return expect(codes, what);
    };

    try {
      await expect([220], 'greeting');
      await command(`EHLO ${fromAddress.split('@')[1] ?? 'localhost'}`, [250], 'EHLO');
      await command(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`, [235], 'login (check SMTP_USER and the app password)');
      await command(`MAIL FROM:<${fromAddress}>`, [250], 'MAIL FROM');
      await command(`RCPT TO:<${email.to}>`, [250, 251], 'RCPT TO');
      await command('DATA', [354], 'DATA');
      const message = buildMime({ ...email, from, messageId, replyTo: this.env.EMAIL_REPLY_TO });
      await writer.write(encoder.encode(`${message}\r\n.\r\n`));
      await expect([250], 'message');
      await writer.write(encoder.encode('QUIT\r\n')).catch(() => {});
      return { id: messageId };
    } finally {
      await socket.close().catch(() => {});
    }
  }
}

export function createMailer(env: Env): Mailer {
  if (env.EMAIL_PROVIDER === 'smtp' && env.SMTP_USER && env.SMTP_PASSWORD) return new SmtpMailer(env);
  if (env.EMAIL_PROVIDER === 'resend' && env.EMAIL_API_KEY) return new ResendMailer(env);
  return new ConsoleMailer();
}

/** UTF-8 → base64, for headers, bodies and AUTH. */
function b64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const wrap76 = (s: string) => s.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const addressOf = (header: string) => (header.match(/<([^>]+)>/)?.[1] ?? header).trim();

/** EMAIL_FROM unless it is still the example.com placeholder. */
function fromHeader(configured: string, user: string): string {
  if (!/@example\.(com|test)\b/i.test(configured) && addressOf(configured).includes('@')) return configured;
  const name = configured.match(/^\s*([^<]+?)\s*</)?.[1] ?? '';
  return name ? `${name} <${user}>` : user;
}

/** A display name with non-ASCII characters needs RFC 2047 encoding. */
function encodeHeader(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${b64(value)}?=`;
}

function buildMime(m: Email & { from: string; messageId: string; replyTo: string }): string {
  const boundary = `b_${crypto.randomUUID().replace(/-/g, '')}`;
  const name = m.from.match(/^\s*([^<]+?)\s*</)?.[1];
  const from = name ? `${encodeHeader(name)} <${addressOf(m.from)}>` : m.from;
  const headers = [
    `From: ${from}`,
    `To: <${m.to}>`,
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${m.messageId}`,
    'MIME-Version: 1.0',
    ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  // Base64 bodies: no line-length limits, no dot-stuffing, any character set.
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(body))].join('\r\n');
  return [...headers, '', part('text/plain', m.text), part('text/html', m.html), `--${boundary}--`].join('\r\n');
}

/** A short message that proves the sender works end to end. */
export function testEmail(to: string, appUrl: string): Email {
  return {
    to,
    subject: 'Test email from Eternal Bonds',
    text: `This is a test. If you can read it, the app can send email.\n\n${appUrl}`,
    html: `<p>This is a test. If you can read it, the app can send email.</p><p><a href="${appUrl}">${appUrl}</a></p>`,
  };
}

/** Logs are read by people; a full address in one is a small data leak. */
function redact(address: string): string {
  const [name, domain] = address.split('@');
  if (!domain) return '***';
  return `${name?.slice(0, 2) ?? ''}***@${domain}`;
}

/* ── Templates ─────────────────────────────────────────────────────────────
   Plain, inline-styled HTML. Mail clients in 2026 still have the CSS support
   of a browser from 2005, so there is no framework here on purpose. */

const shell = (title: string, body: string, appUrl: string) => `
<!doctype html>
<html><body style="margin:0;padding:24px;background:#edeff7;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#2e2e38">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:28px">
    <div style="font-size:11px;letter-spacing:.14em;color:#8a8a99;text-transform:uppercase">Eternal Bonds</div>
    <h1 style="font-size:19px;font-weight:600;margin:14px 0 16px">${escapeHtml(title)}</h1>
    ${body}
    <div style="margin-top:26px;padding-top:16px;border-top:1px solid #f0f0f4;font-size:11px;color:#a8a8b8">
      You are receiving this because you are a member.
      <a href="${appUrl}/account" style="color:#e1588f">Change what you get emailed</a>.
    </div>
  </div>
</body></html>`;

export function digestEmail(
  name: string,
  stats: { minutes: number; xp: number; lessons: number },
  appUrl: string,
): Email {
  const hours = Math.floor(stats.minutes / 60);
  const rest = stats.minutes % 60;
  const spent = hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;

  const html = shell(
    `Your week, ${escapeHtml(name.split(' ')[0] ?? 'there')}`,
    `<p style="font-size:14px;line-height:1.6;margin:0 0 14px">
       You spent <strong>${spent}</strong> learning this week and earned <strong>${stats.xp} XP</strong>${
         stats.lessons > 0 ? `, finishing <strong>${stats.lessons}</strong> lesson${stats.lessons === 1 ? '' : 's'}` : ''
       }.</p>
     <p style="margin:0 0 20px"><a href="${appUrl}" style="display:inline-block;background:#f48fb1;color:#fff;text-decoration:none;font-size:13px;padding:10px 20px;border-radius:999px">Pick up where you left off</a></p>`,
    appUrl,
  );

  const text = `Your week at Eternal Bonds\n\n${spent} learning, ${stats.xp} XP${
    stats.lessons > 0 ? `, ${stats.lessons} lesson(s) finished` : ''
  }.\n\nPick up where you left off: ${appUrl}\n`;

  return { to: '', subject: `Your week: ${spent} and ${stats.xp} XP`, html, text };
}

export function activityEmail(title: string, body: string, link: string, appUrl: string): Email {
  const url = `${appUrl}${link}`;
  return {
    to: '',
    subject: title,
    html: shell(
      title,
      `<p style="font-size:14px;line-height:1.6;margin:0 0 18px">${escapeHtml(body)}</p>
       <p style="margin:0"><a href="${url}" style="display:inline-block;background:#f48fb1;color:#fff;text-decoration:none;font-size:13px;padding:10px 20px;border-radius:999px">Open it</a></p>`,
      appUrl,
    ),
    text: `${title}\n\n${body}\n\n${url}\n`,
  };
}

/** Member-supplied text reaches these templates; it has to be escaped. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
