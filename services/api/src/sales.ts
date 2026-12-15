import { sql } from 'drizzle-orm';
import type { LinkSale, ResolveSaleInput } from '@ipc/contracts';
import type { Env } from './env.ts';
import { HttpError } from './lib/problem.ts';
import { provisionMember } from './members.ts';
import { getDb } from './repo.ts';

/**
 * Sales through a Razorpay payment link or payment page.
 *
 * The webhook (billing.ts) hands every payment that is not one of our own
 * checkout orders to `recordSale`. A sale is finished — account made (or
 * found), order and payment recorded so Revenue counts it, package given —
 * as soon as three things are known: the package, the buyer's email, and a
 * payment that covers the price. Whatever is missing, the sale waits in
 * Members → Online sales for an admin to supply.
 *
 * Razorpay can deliver `payment.captured`, `order.paid` and
 * `payment_link.paid` for one payment, in any order. They all land on one row
 * (unique payment id), each adding what it knows; finishing happens once.
 */

const requireDb = (env: Env) => {
  const db = getDb(env);
  if (!db) throw new HttpError(503, 'Needs a database');
  return db;
};

export type SaleFacts = {
  paymentId: string;
  razorpayOrderId?: string | null;
  paymentLinkId?: string | null;
  linkUrl?: string | null;
  amountPaise?: number | null;
  currency?: string | null;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  method?: string | null;
  raw?: unknown;
};

const norm = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
const lastSegment = (u: string) => norm(u).split('/').pop() ?? '';

/** The package whose payment link this is: same URL, or the link id / last segment matches. */
async function packageForLink(env: Env, linkUrl: string | null | undefined, linkId: string | null | undefined) {
  if (!linkUrl && !linkId) return null;
  const db = requireDb(env);
  const rows = await db.execute<{ id: string; payment_url: string }>(sql`
    select id, payment_url from packages where payment_url is not null
  `);
  const url = linkUrl ? norm(linkUrl) : null;
  const seg = linkUrl ? lastSegment(linkUrl) : null;
  const idTail = linkId?.replace(/^plink_/, '').toLowerCase() ?? null;
  for (const p of rows) {
    const mine = norm(p.payment_url);
    if (url && mine === url) return p.id;
    if (seg && seg.length >= 4 && lastSegment(p.payment_url) === seg) return p.id;
    if (idTail && mine.includes(idTail)) return p.id;
  }
  return null;
}

const phoneDigits = (p: string | null | undefined) => {
  const d = (p ?? '').replace(/[^\d]/g, '');
  if (!d) return null;
  return d.length === 10 ? `91${d}` : d;
};

export async function recordSale(env: Env, facts: SaleFacts): Promise<void> {
  const db = requireDb(env);
  const packageId = await packageForLink(env, facts.linkUrl, facts.paymentLinkId);
  const email = facts.email?.trim().toLowerCase() || null;
  await db.execute(sql`
    insert into link_sales (payment_id, razorpay_order_id, payment_link_id, link_url, amount_paise, currency,
                            email, phone, name, package_id, raw)
    values (${facts.paymentId}, ${facts.razorpayOrderId ?? null}, ${facts.paymentLinkId ?? null}, ${facts.linkUrl ?? null},
            ${facts.amountPaise ?? 0}, ${facts.currency ?? 'INR'}, ${email}, ${phoneDigits(facts.phone)},
            ${facts.name?.trim() || null}, ${packageId}, ${JSON.stringify(facts.raw ?? {})}::jsonb)
    on conflict (payment_id) do update set
      razorpay_order_id = coalesce(link_sales.razorpay_order_id, excluded.razorpay_order_id),
      payment_link_id   = coalesce(link_sales.payment_link_id, excluded.payment_link_id),
      link_url          = coalesce(link_sales.link_url, excluded.link_url),
      amount_paise      = greatest(link_sales.amount_paise, excluded.amount_paise),
      email             = coalesce(link_sales.email, excluded.email),
      phone             = coalesce(link_sales.phone, excluded.phone),
      name              = coalesce(link_sales.name, excluded.name),
      package_id        = coalesce(link_sales.package_id, excluded.package_id),
      updated_at        = now()
  `);
  await finishSale(env, facts.paymentId, { method: facts.method ?? null });
}

type SaleRow = {
  id: string; payment_id: string; razorpay_order_id: string | null; amount_paise: number; currency: string;
  email: string | null; phone: string | null; name: string | null; package_id: string | null; status: string;
  member_id: string | null;
};

/** Finishes a sale if everything is known; otherwise records what it is waiting for. */
async function finishSale(env: Env, paymentId: string, opts: { method?: string | null; acceptAmount?: boolean; adminId?: string | null }) {
  const db = requireDb(env);
  const [sale] = await db.execute<SaleRow>(sql`select * from link_sales where payment_id = ${paymentId}`);
  if (!sale || sale.status === 'done') return;

  const wait = async (status: string, error: string | null) => {
    await db.execute(sql`update link_sales set status = ${status}, error = ${error}, updated_at = now() where id = ${sale.id}::uuid`);
  };
  if (!sale.package_id) return wait('needs_package', 'Razorpay did not say which package this was for.');
  if (!sale.email) return wait('needs_email', 'Razorpay did not send the buyer’s email.');

  const [pkg] = await db.execute<{ price_paise: number; title: string }>(
    sql`select price_paise, title from packages where id = ${sale.package_id}::uuid`,
  );
  if (!pkg) return wait('needs_package', 'That package no longer exists.');
  if (!opts.acceptAmount && Number(pkg.price_paise) > 0 && Number(sale.amount_paise) < Number(pkg.price_paise)) {
    return wait(
      'needs_review',
      `Paid ₹${(Number(sale.amount_paise) / 100).toLocaleString('en-IN')}, but ${pkg.title} costs ₹${(Number(pkg.price_paise) / 100).toLocaleString('en-IN')}.`,
    );
  }

  // The account: an existing one is reused, a new one has no password yet.
  const { memberId, created } = await provisionMember(
    env,
    null,
    { fullName: sale.name ?? sale.email.split('@')[0]!, email: sale.email, tier: 'free', months: null, packageId: null, phone: sale.phone },
    { allowExisting: true, note: `Razorpay payment ${sale.payment_id}` },
  );

  // An order and its payment, so Revenue counts the sale like any other.
  const [order] = await db.execute<{ id: string }>(sql`
    insert into orders (user_id, package_id, amount_paise, currency, status, provider, provider_order_id, notes)
    values (${memberId}::uuid, ${sale.package_id}::uuid, ${sale.amount_paise}, ${sale.currency}, 'paid', 'razorpay',
            ${sale.razorpay_order_id ?? `link:${sale.payment_id}`}, ${JSON.stringify({ via: 'payment_link' })}::jsonb)
    on conflict (provider, provider_order_id) where provider_order_id is not null
      do update set updated_at = now()
    returning id
  `);
  await db.execute(sql`
    insert into payments (order_id, provider_payment_id, amount_paise, currency, status, method, captured_at)
    values (${order!.id}::uuid, ${sale.payment_id}, ${sale.amount_paise}, ${sale.currency}, 'captured', ${opts.method ?? null}, now())
    on conflict (provider_payment_id) do nothing
  `);
  // Claimed before granting, and only if nobody else has: payment.captured
  // and payment_link.paid arrive together, and each would otherwise extend
  // the package from the other's expiry.
  const claimed = await db.execute<{ id: string }>(sql`
    update link_sales set status = 'done', error = null, member_id = ${memberId}::uuid, order_id = ${order!.id}::uuid,
           member_created = ${created}, updated_at = now()
    where id = ${sale.id}::uuid and status <> 'done'
    returning id
  `);
  if (claimed.length === 0) return;
  try {
    await db.execute(sql`
      select public.grant_package(${memberId}::uuid, ${sale.package_id}::uuid, 'razorpay', ${order!.id}::uuid,
                                  ${opts.adminId ?? null}::uuid, ${`Razorpay payment ${sale.payment_id}`})
    `);
  } catch (error) {
    await wait('needs_review', `Could not give the package: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}

/* ── Studio ───────────────────────────────────────────────────────────── */

export async function listSales(env: Env): Promise<LinkSale[]> {
  const db = requireDb(env);
  const rows = await db.execute<{
    id: string; payment_id: string; amount_paise: number; email: string | null; phone: string | null; name: string | null;
    link_url: string | null; package_id: string | null; package_title: string | null; package_price: number | null;
    member_id: string | null; status: LinkSale['status']; error: string | null; member_created: boolean;
    link_sent_at: string | null; created_at: string;
  }>(sql`
    select s.*, p.title as package_title, p.price_paise as package_price
    from link_sales s left join packages p on p.id = s.package_id
    order by (s.status <> 'done') desc, s.created_at desc
    limit 100
  `);
  return rows.map((r) => ({
    id: r.id,
    paymentId: r.payment_id,
    amountPaise: Number(r.amount_paise) || 0,
    email: r.email,
    phone: r.phone,
    name: r.name,
    linkUrl: r.link_url,
    packageId: r.package_id,
    packageTitle: r.package_title,
    packagePricePaise: r.package_price === null ? null : Number(r.package_price),
    memberId: r.member_id,
    status: r.status,
    error: r.error,
    memberCreated: Boolean(r.member_created),
    linkSentAt: r.link_sent_at ? new Date(r.link_sent_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function resolveSale(env: Env, adminId: string, id: string, input: ResolveSaleInput): Promise<void> {
  const db = requireDb(env);
  const [sale] = await db.execute<{ payment_id: string; status: string }>(sql`select payment_id, status from link_sales where id = ${id}::uuid`);
  if (!sale) throw new HttpError(404, 'Sale not found');
  if (sale.status === 'done') return;
  await db.execute(sql`
    update link_sales set
      package_id = coalesce(${input.packageId}::uuid, package_id),
      email = coalesce(${input.email?.trim().toLowerCase() ?? null}, email),
      updated_at = now()
    where id = ${id}::uuid
  `);
  await finishSale(env, sale.payment_id, { acceptAmount: input.acceptAmount, adminId });
}

export async function markSaleLinkSent(env: Env, id: string): Promise<void> {
  const db = requireDb(env);
  await db.execute(sql`update link_sales set link_sent_at = now() where id = ${id}::uuid`);
}
