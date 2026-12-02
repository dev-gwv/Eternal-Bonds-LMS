import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import type { ImportMemberResult, Package } from '@ipc/contracts';
import { adminApi } from '../../shared/admin-api.ts';
import { tierLabel } from '../../shared/format.ts';
import { Card, Chip, Icon } from '../../shared/ui/primitives.tsx';
import { useToast } from '../../shared/ui/Toast.tsx';
import { accessMessage, normalisePhone, whatsAppUrl } from './AddMember.tsx';
import { ErrorNote, Field, Toolbar } from './studio-ui.tsx';
import { parseDelimited } from '../../shared/csv.ts';

/**
 * Bulk import: a spreadsheet of students becomes accounts with the access
 * each row asks for. Three steps on one card — choose a file, check the
 * preview, import — then the results, with sign-in links made on demand
 * (they expire in about an hour, so they are never made in advance).
 */

const TIERS = ['free', 'silver', 'diamond', 'franchisee'] as const;
type Tier = (typeof TIERS)[number];
const BATCH = 25;

const TEMPLATE =
  'name,email,phone,membership,months,package\n' +
  'Dr. Priya Sharma,priya@example.com,9876543210,silver,12,\n' +
  'Rahul Verma,rahul@example.com,,diamond,,NABH Accreditation Bundle\n';

/* ── CSV ──────────────────────────────────────────────────────────────── */

type Column = 'fullName' | 'email' | 'phone' | 'tier' | 'months' | 'package';
const HEADERS: Record<Column, string[]> = {
  fullName: ['name', 'fullname', 'studentname', 'membername'],
  email: ['email', 'emailaddress', 'mail', 'emailid'],
  phone: ['phone', 'mobile', 'whatsapp', 'phonenumber', 'mobilenumber', 'contact', 'whatsappnumber'],
  tier: ['membership', 'tier', 'plan', 'level'],
  months: ['months', 'duration', 'for', 'validity', 'validitymonths'],
  package: ['package', 'bundle', 'course', 'packagename'],
};

type Row = {
  line: number;
  fullName: string;
  email: string;
  phone: string | null;
  tier: Tier;
  months: number | null;
  packageId: string | null;
  packageTitle: string | null;
  problems: string[];
};

function toRows(table: string[][], packages: Package[], defaults: { tier: Tier; months: number | null }): { rows: Row[]; missing: string[] } {
  const [head = [], ...body] = table;
  const index = {} as Record<Column, number>;
  head.forEach((h, i) => {
    const key = h.toLowerCase().replace(/[^a-z]/g, '');
    for (const col of Object.keys(HEADERS) as Column[]) if (HEADERS[col].includes(key) && index[col] === undefined) index[col] = i;
  });
  const missing = (['fullName', 'email'] as Column[]).filter((c) => index[c] === undefined).map((c) => (c === 'fullName' ? 'name' : 'email'));
  if (missing.length) return { rows: [], missing };

  const seen = new Set<string>();
  const rows = body.map((cells, i): Row => {
    const get = (c: Column) => (index[c] === undefined ? '' : (cells[index[c]] ?? '').trim());
    const problems: string[] = [];
    const email = get('email').toLowerCase();
    const fullName = get('fullName');
    if (fullName.length < 2) problems.push('Name is missing');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push('Email does not look right');
    else if (seen.has(email)) problems.push('Same email appears earlier in the file');
    seen.add(email);

    const rawTier = get('tier').toLowerCase();
    const tier = (rawTier === '' ? defaults.tier : (TIERS as readonly string[]).includes(rawTier) ? rawTier : null) as Tier | null;
    if (!tier) problems.push(`Membership “${get('tier')}” — use free, silver, diamond or franchisee`);

    const rawMonths = get('months').toLowerCase();
    let months: number | null = defaults.months;
    if (rawMonths !== '') {
      if (/^(lifetime|none|no end|forever|0)$/.test(rawMonths)) months = null;
      else if (/^\d+$/.test(rawMonths) && Number(rawMonths) >= 1 && Number(rawMonths) <= 120) months = Number(rawMonths);
      else problems.push(`Months “${get('months')}” — use a number from 1 to 120, or “lifetime”`);
    }

    const rawPackage = get('package');
    let pkg: Package | undefined;
    if (rawPackage) {
      const key = rawPackage.toLowerCase();
      pkg = packages.find((p) => p.title.toLowerCase() === key || p.slug === key);
      if (!pkg) problems.push(`No package called “${rawPackage}”`);
    }

    const rawPhone = get('phone');
    const phone = rawPhone ? normalisePhone(rawPhone) : null;
    if (rawPhone && (!phone || phone.length < 7 || phone.length > 15)) problems.push(`Phone “${rawPhone}” does not look right`);

    return {
      line: i + 2,
      fullName,
      email,
      phone,
      tier: tier ?? 'free',
      months,
      packageId: pkg?.id ?? null,
      packageTitle: pkg?.title ?? null,
      problems,
    };
  });
  return { rows, missing: [] };
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/* ── Screen ───────────────────────────────────────────────────────────── */

export function ImportMembersCard({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const packages = useQuery({ queryKey: ['admin', 'packages'], queryFn: adminApi.packages });
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [defaultTier, setDefaultTier] = useState<Tier>('free');
  const [defaultMonths, setDefaultMonths] = useState('12');
  const [existing, setExisting] = useState<Set<string> | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<(ImportMemberResult & { phone: string | null })[] | null>(null);

  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    return toRows(parseDelimited(text), packages.data ?? [], {
      tier: defaultTier,
      months: defaultMonths === '' ? null : Number(defaultMonths),
    });
  }, [text, packages.data, defaultTier, defaultMonths]);
  const rows = parsed?.rows ?? [];
  const good = rows.filter((r) => r.problems.length === 0);
  const bad = rows.filter((r) => r.problems.length > 0);

  const load = async (raw: string, name: string | null) => {
    setText(raw);
    setFileName(name);
    setExisting(null);
    setResults(null);
    setError(null);
    const emails = toRows(parseDelimited(raw), packages.data ?? [], { tier: 'free', months: 12 }).rows.map((r) => r.email);
    if (emails.length === 0) return;
    setChecking(true);
    try {
      const r = await adminApi.checkEmails(emails);
      setExisting(new Set(r.existing));
    } catch (e) {
      setError(e as Error);
    } finally {
      setChecking(false);
    }
  };

  const run = async () => {
    setError(null);
    setProgress({ done: 0, total: good.length });
    const out: (ImportMemberResult & { phone: string | null })[] = [];
    try {
      for (let i = 0; i < good.length; i += BATCH) {
        const chunk = good.slice(i, i + BATCH);
        const r = await adminApi.importMembers({
          rows: chunk.map((row) => ({
            fullName: row.fullName,
            email: row.email,
            tier: row.tier,
            months: row.months,
            packageId: row.packageId,
            phone: row.phone,
          })),
        });
        r.results.forEach((res, k) => out.push({ ...res, phone: chunk[k]?.phone ?? null }));
        setProgress({ done: Math.min(good.length, i + BATCH), total: good.length });
      }
    } catch (e) {
      setError(e as Error);
    } finally {
      setResults(out);
      setProgress(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'members'] });
    }
  };

  if (results) return <ImportResults results={results} onDone={onDone} />;

  return (
    <Card
      title="Import members from a spreadsheet"
      action={
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Close
        </button>
      }
    >
      <ol className="import-steps">
        <li>
          Put your students in a sheet with the columns <b>name</b> and <b>email</b> — and, if you like, <b>phone</b>,{' '}
          <b>membership</b>, <b>months</b> and <b>package</b>.{' '}
          <button type="button" className="btn-link" onClick={() => download('members-template.csv', TEMPLATE)}>
            Download the template
          </button>
        </li>
        <li>In Excel or Google Sheets, save it as <b>CSV</b> — or copy the cells and paste them below.</li>
        <li>Check the preview, then import. Everyone gets an account with no password; you send them their sign-in link.</li>
      </ol>

      <div className="field-row">
        <Field label="Membership when a row leaves it empty">
          <select value={defaultTier} onChange={(e) => setDefaultTier(e.target.value as Tier)}>
            {TIERS.map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="For how long, when a row leaves it empty">
          <select value={defaultMonths} onChange={(e) => setDefaultMonths(e.target.value)}>
            <option value="1">1 month</option>
            <option value="3">3 months</option>
            <option value="6">6 months</option>
            <option value="12">1 year</option>
            <option value="24">2 years</option>
            <option value="">No end date</option>
          </select>
        </Field>
      </div>

      <div className="import-drop">
        <label className="btn btn-soft">
          <Icon name="upload" size={13} />
          {fileName ? 'Choose another file' : 'Choose CSV file'}
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await load(await f.text(), f.name);
              e.target.value = '';
            }}
          />
        </label>
        <span className="dim" style={{ fontSize: 12 }}>
          {fileName ? fileName : 'or paste rows (with the header row) here:'}
        </span>
      </div>
      <textarea
        className="import-paste"
        value={text}
        placeholder={'name\temail\tphone\nDr. Priya Sharma\tpriya@example.com\t9876543210'}
        onChange={(e) => {
          setText(e.target.value);
          setExisting(null);
          setFileName(null);
        }}
        onBlur={() => text.trim() && !existing && void load(text, fileName)}
      />

      <ErrorNote error={error} />
      {parsed?.missing.length ? (
        <div className="alert">
          The first row needs column names. Missing: <b>{parsed.missing.join(' and ')}</b>. Download the template to see
          the layout.
        </div>
      ) : null}

      {rows.length > 0 && (
        <>
          <div className="import-summary">
            <Chip tone="green">{good.filter((r) => !existing?.has(r.email)).length} new</Chip>
            {existing && good.some((r) => existing.has(r.email)) && (
              <Chip tone="yellow">
                {(() => {
                  const n = good.filter((r) => existing.has(r.email)).length;
                  return `${n} already ${n === 1 ? 'a member' : 'members'} — access will be added`;
                })()}
              </Chip>
            )}
            {bad.length > 0 && <Chip tone="pink">{bad.length} with problems — skipped</Chip>}
            {checking && <span className="dim">Checking who already has an account…</span>}
          </div>
          <div className="import-table-wrap">
            <table className="costs-table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Membership</th>
                  <th>Package</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.problems.length ? 'import-bad' : undefined}>
                    <td className="dim">{r.line}</td>
                    <td>{r.fullName || '—'}</td>
                    <td className="nowrap">{r.email || '—'}</td>
                    <td className="dim nowrap">{r.phone ? `+${r.phone}` : '—'}</td>
                    <td>
                      {tierLabel(r.tier)}
                      {r.tier !== 'free' && <span className="dim"> · {r.months === null ? 'no end' : `${r.months} mo`}</span>}
                    </td>
                    <td>{r.packageTitle ?? <span className="dim">—</span>}</td>
                    <td>
                      {r.problems.length ? (
                        <span className="import-problem">{r.problems.join(' · ')}</span>
                      ) : existing?.has(r.email) ? (
                        <Chip tone="yellow">Existing</Chip>
                      ) : (
                        <Chip tone="green">New</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {progress && (
        <div className="import-progress">
          <div className="kpi-track">
            <span style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </div>
          <span className="dim">
            Importing {progress.done} of {progress.total}…
          </span>
        </div>
      )}

      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={good.length === 0 || Boolean(progress) || checking} onClick={() => void run()}>
          {progress ? 'Importing…' : `Import ${good.length} member${good.length === 1 ? '' : 's'}`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone} disabled={Boolean(progress)}>
          Cancel
        </button>
        {packages.isPending && <span className="dim">Loading packages…</span>}
      </Toolbar>
    </Card>
  );
}

/* ── Results ──────────────────────────────────────────────────────────── */

function ImportResults({ results, onDone }: { results: (ImportMemberResult & { phone: string | null })[]; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const ok = results.filter((r) => r.memberId);
  const count = (s: ImportMemberResult['status']) => results.filter((r) => r.status === s).length;

  const fresh = async (r: ImportMemberResult & { phone: string | null }) => {
    const l = await adminApi.memberAccessLink(r.memberId!);
    return { ...l, phone: l.phone ?? r.phone };
  };

  const copy = async (r: ImportMemberResult & { phone: string | null }) => {
    setBusy(r.email);
    try {
      const l = await fresh(r);
      await navigator.clipboard.writeText(accessMessage(l));
      setSent((s) => new Set(s).add(r.email));
      toast.show(`Message for ${r.fullName} copied`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not make the link');
    } finally {
      setBusy(null);
    }
  };

  const openWhatsApp = async (r: ImportMemberResult & { phone: string | null }) => {
    // Opened first, filled after: browsers block a pop-up opened after an await.
    const win = window.open('about:blank', '_blank');
    setBusy(r.email);
    try {
      const l = await fresh(r);
      if (win) win.location.href = whatsAppUrl(l.phone, accessMessage(l));
      setSent((s) => new Set(s).add(r.email));
    } catch (e) {
      win?.close();
      toast.show(e instanceof Error ? e.message : 'Could not make the link');
    } finally {
      setBusy(null);
    }
  };

  const downloadLinks = async () => {
    setBusy('all');
    try {
      const lines = ['name,email,phone,sign-in link,message'];
      for (const r of ok) {
        const l = await fresh(r);
        lines.push([l.fullName, l.email, l.phone ?? '', l.link, accessMessage(l)].map(csvCell).join(','));
      }
      download(`sign-in-links-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`, lines.join('\n'));
      toast.show(`${ok.length} links downloaded — they work for about an hour`);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not make the links');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card
      title="Import finished"
      action={
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Close
        </button>
      }
    >
      <div className="import-summary">
        {count('created') > 0 && <Chip tone="green">{count('created')} accounts created</Chip>}
        {count('updated') > 0 && <Chip tone="yellow">{count('updated')} existing {count('updated') === 1 ? 'member' : 'members'} given access</Chip>}
        {count('unchanged') > 0 && <Chip>{count('unchanged')} already {count('unchanged') === 1 ? 'a member' : 'members'}, nothing to add</Chip>}
        {count('failed') > 0 && <Chip tone="pink">{count('failed')} failed</Chip>}
      </div>
      <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55 }}>
        Send each new member their sign-in link. Links are made when you press the button and work for about an hour —
        so send them now, or come back later; nothing expires until you make it. Members can also use{' '}
        <b>Forgot password?</b> on the sign-in page with the email you imported.
      </p>
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={busy !== null || ok.length === 0} onClick={() => void downloadLinks()}>
          <Icon name="upload" size={13} />
          {busy === 'all' ? 'Making links…' : `Download all ${ok.length} sign-in links (CSV)`}
        </button>
      </Toolbar>
      <div className="import-table-wrap">
        <table className="costs-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Result</th>
              <th aria-label="Send" />
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.email} className={r.status === 'failed' ? 'import-bad' : undefined}>
                <td>{r.fullName}</td>
                <td className="nowrap">{r.email}</td>
                <td>
                  {r.status === 'created' && <Chip tone="green">Created</Chip>}
                  {r.status === 'updated' && <Chip tone="yellow">Access added</Chip>}
                  {r.status === 'unchanged' && <Chip>No change</Chip>}
                  {r.status === 'failed' && <span className="import-problem">{r.error}</span>}
                </td>
                <td>
                  {r.memberId && (
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                      {sent.has(r.email) && <Chip tone="green">Link made</Chip>}
                      <button type="button" className="btn btn-soft" disabled={busy !== null} onClick={() => void copy(r)}>
                        {busy === r.email ? 'Making link…' : 'Copy message'}
                      </button>
                      <button type="button" className="btn btn-soft" disabled={busy !== null} onClick={() => void openWhatsApp(r)}>
                        WhatsApp
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
