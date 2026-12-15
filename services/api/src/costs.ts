import { sql } from 'drizzle-orm';
import { withUser } from '@ipc/db';
import type { CostLine, CostMeter, CostMonth, Costs, CostSettingsInput, Expense, ExpenseInput } from '@ipc/contracts';
import type { Env } from './env.ts';
import { HttpError } from './lib/problem.ts';
import { bucketUsage, r2Configured } from './lib/r2.ts';
import { getDb } from './repo.ts';

/**
 * Running costs: what the club pays to keep the app up, month by month.
 *
 * Three sources, added up per month:
 *   - plans:    the Supabase plan (Free or Pro, set on the page);
 *   - usage:    what the app measures about itself — video storage in R2,
 *               database size and active members — priced with the list
 *               prices below. Video processing runs on the club's own VPS,
 *               a flat bill, so its minutes are shown but not priced;
 *   - expenses: everything an admin logs by hand: the VPS, the Cloudflare
 *               and Vercel plans, the domain, Google Workspace, payment
 *               fees, people, one-off bills.
 *
 * Usage is an estimate from list prices; the providers' invoices are the
 * final word. The prices are dated so a stale number is visible as stale.
 */

export const PRICES_AS_OF = '2026-12-01';

/** USD list prices. Sources: developers.cloudflare.com/r2/pricing, supabase.com/pricing. */
const PRICE = {
  r2: { perGbMonth: 0.015, freeGb: 10 },
  supabase: {
    free: { usd: 0, dbGb: 0.5, mau: 50_000 },
    pro: { usd: 25, dbGb: 8, mau: 100_000, perGb: 0.125, perMau: 0.00325 },
  },
} as const;

/** The app went live in October 2026 (web on Vercel, API on Workers). */
const LIVE_SINCE = '2026-10';
/** Storage is measured by listing the bucket; at most this often unless asked. */
const SNAPSHOT_TTL_MS = 6 * 3600_000;
const GB = 1024 ** 3;

const requireDb = (env: Env) => {
  const db = getDb(env);
  if (!db) throw new HttpError(503, 'Needs a database');
  return db;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/* ── Months (India time) ──────────────────────────────────────────────── */

const IST_MS = 5.5 * 3600_000;
const monthKey = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 7);
/** Start of the month as a UTC instant (midnight IST on the 1st). */
const monthStart = (key: string) => new Date(Date.parse(`${key}-01T00:00:00Z`) - IST_MS);
const addMonths = (key: string, n: number) => {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/* ── Video processing (the VPS) ───────────────────────────────────────── */

type Job = { start: number; end: number };

/** Minutes the VPS spent converting. Its bill is flat (logged as an expense), so this is not priced. */
function processingTime(jobs: Job[]) {
  const busySec = jobs.reduce((a, j) => a + Math.max(0, (j.end - j.start) / 1000), 0);
  return { busySec };
}

/* ── Expenses ─────────────────────────────────────────────────────────── */

type ExpenseRow = {
  id: string; name: string; category: Expense['category']; amount: string | number; currency: 'INR' | 'USD';
  cadence: Expense['cadence']; starts_on: string | Date; ends_on: string | Date | null; note: string | null;
};

const dateOnly = (d: string | Date | null) =>
  d === null ? null : typeof d === 'string' ? d.slice(0, 10) : new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);

function toExpense(r: ExpenseRow, usdInr: number): Expense {
  const amount = Number(r.amount);
  const inr = r.currency === 'USD' ? amount * usdInr : amount;
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    amount,
    currency: r.currency,
    cadence: r.cadence,
    startsOn: dateOnly(r.starts_on)!,
    endsOn: dateOnly(r.ends_on),
    note: r.note,
    monthlyInr: round2(r.cadence === 'monthly' ? inr : r.cadence === 'yearly' ? inr / 12 : 0),
  };
}

/** What an expense adds to one month, in rupees. Yearly is spread evenly; one-time lands in its month. */
function expenseInMonth(e: Expense, key: string, usdInr: number): number {
  const amount = e.currency === 'USD' ? e.amount * usdInr : e.amount;
  const start = e.startsOn.slice(0, 7);
  const end = e.endsOn?.slice(0, 7) ?? null;
  if (e.cadence === 'one_time') return start === key ? amount : 0;
  if (start > key || (end !== null && end < key)) return 0;
  return e.cadence === 'monthly' ? amount : amount / 12;
}

/* ── Measuring ────────────────────────────────────────────────────────── */

type Snapshot = { taken_at: string | Date; r2_bytes: string | number; r2_objects: number; db_bytes: string | number; active_members: number };

async function measure(env: Env): Promise<void> {
  const db = requireDb(env);
  const r2 = r2Configured(env) ? await bucketUsage(env).catch(() => null) : null;
  const [row] = await db.execute<{ db_bytes: string; active: number }>(sql`
    select pg_database_size(current_database())::bigint as db_bytes,
           (select count(*)::int from auth.users where last_sign_in_at > now() - interval '30 days') as active
  `);
  await db.execute(sql`
    insert into cost_usage_snapshots (r2_bytes, r2_objects, db_bytes, active_members)
    values (${r2?.bytes ?? 0}, ${r2?.objects ?? 0}, ${Number(row?.db_bytes ?? 0)}, ${row?.active ?? 0})
  `);
}

/* ── The page ─────────────────────────────────────────────────────────── */

export async function getCosts(env: Env, adminId: string, opts: { month?: string; refresh?: boolean }): Promise<Costs> {
  const db = requireDb(env);
  const current = monthKey(new Date());
  const month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) && opts.month <= current ? opts.month : current;
  const isCurrent = month === current;

  const [settings] = await db.execute<{ usd_inr: string; supabase_plan: 'free' | 'pro' }>(
    sql`select usd_inr, supabase_plan from cost_settings where id`,
  );
  const usdInr = Number(settings?.usd_inr ?? 88);
  const plan = settings?.supabase_plan ?? 'free';
  const inr = (usd: number) => usd * usdInr;

  // A fresh measurement for the current month when the last one is old.
  const [latest] = await db.execute<Snapshot>(sql`select * from cost_usage_snapshots order by taken_at desc limit 1`);
  if (isCurrent && (opts.refresh || !latest || Date.now() - new Date(latest.taken_at).getTime() > SNAPSHOT_TTL_MS)) {
    await measure(env);
  }

  const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5));
  const from = monthStart(months[0]!);
  const to = monthStart(addMonths(month, 1));

  const [snapshots, jobs, expenseRows, revenue, counts, library] = await Promise.all([
    db.execute<Snapshot>(sql`
      select * from cost_usage_snapshots where taken_at < ${to.toISOString()}::timestamptz order by taken_at asc
    `),
    db.execute<{ start: string | Date; finished_at: string | Date }>(sql`
      -- Jobs from before started_at existed: never more than 10 minutes, so
      -- time spent waiting in the queue is not counted as processing.
      select coalesce(started_at, greatest(created_at, finished_at - interval '10 minutes')) as start, finished_at
      from video_transcodes
      where kind = 'transcode' and finished_at is not null
        and finished_at >= ${from.toISOString()}::timestamptz and finished_at < ${to.toISOString()}::timestamptz
    `),
    withUser(db, adminId, (tx) =>
      tx.execute<ExpenseRow>(sql`select * from app_expenses order by starts_on desc, created_at desc`),
    ),
    db.execute<{ month: string; paise: string }>(sql`
      select to_char(captured_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, sum(amount_paise)::bigint as paise
      from payments
      where status = 'captured' and captured_at >= ${from.toISOString()}::timestamptz and captured_at < ${to.toISOString()}::timestamptz
      group by 1
    `).catch(() => [] as { month: string; paise: string }[]),
    db.execute<{ members: number; active: number }>(sql`
      select (select count(*)::int from public.users) as members,
             (select count(*)::int from auth.users where last_sign_in_at >= ${monthStart(month).toISOString()}::timestamptz
                and last_sign_in_at < ${to.toISOString()}::timestamptz) as active
    `),
    db.execute<{ lessons: number; seconds: string | null }>(sql`
      select count(*)::int as lessons, sum(duration_seconds)::bigint as seconds
      from lessons where video_provider = 'r2' and video_status = 'ready'
    `),
  ]);

  const expenses = expenseRows.map((r) => toExpense(r, usdInr));
  const revenueBy = new Map(revenue.map((r) => [r.month, Number(r.paise) / 100]));
  const jobsBy = new Map<string, Job[]>();
  for (const j of jobs) {
    const end = new Date(j.finished_at).getTime();
    const key = monthKey(new Date(end));
    const list = jobsBy.get(key) ?? [];
    list.push({ start: new Date(j.start).getTime(), end });
    jobsBy.set(key, list);
  }
  /** The last measurement taken before the end of a month (storage carries over). */
  const snapshotFor = (key: string) => {
    const end = monthStart(addMonths(key, 1)).getTime();
    let found: Snapshot | null = null;
    for (const s of snapshots) if (new Date(s.taken_at).getTime() < end) found = s;
    return found;
  };

  const storageUsd = (bytes: number) => Math.max(0, bytes / GB - PRICE.r2.freeGb) * PRICE.r2.perGbMonth;
  const supabaseBase = PRICE.supabase[plan].usd;

  const monthFigures = (key: string) => {
    const live = key >= LIVE_SINCE;
    const plansUsd = live ? supabaseBase : 0;
    const snap = snapshotFor(key);
    const processing = processingTime(jobsBy.get(key) ?? []);
    const usageUsd = snap ? storageUsd(Number(snap.r2_bytes)) : 0;
    const expensesInr = expenses.reduce((a, e) => a + expenseInMonth(e, key, usdInr), 0);
    return { plansUsd, usageUsd, expensesInr, snap, processing };
  };

  const history: CostMonth[] = months.map((key) => {
    const f = monthFigures(key);
    const plansInr = inr(f.plansUsd);
    const usageInr = inr(f.usageUsd);
    return {
      month: key,
      plansInr: round2(plansInr),
      usageInr: round2(usageInr),
      expensesInr: round2(f.expensesInr),
      totalInr: round2(plansInr + usageInr + f.expensesInr),
      revenueInr: round2(revenueBy.get(key) ?? 0),
    };
  });

  /* This month, line by line. */
  const f = monthFigures(month);
  const snap = f.snap;
  const storedBytes = Number(snap?.r2_bytes ?? 0);
  const dbBytes = Number(snap?.db_bytes ?? 0);
  const members = counts[0]?.members ?? 0;
  const active = isCurrent ? Math.max(counts[0]?.active ?? 0, snap?.active_members ?? 0) : (counts[0]?.active ?? 0);
  const limits = PRICE.supabase[plan];
  const supaOverUsd =
    plan === 'pro'
      ? Math.max(0, dbBytes / GB - PRICE.supabase.pro.dbGb) * PRICE.supabase.pro.perGb +
        Math.max(0, active - PRICE.supabase.pro.mau) * PRICE.supabase.pro.perMau
      : 0;
  const live = month >= LIVE_SINCE;

  const lines: CostLine[] = [];
  if (live) {
    lines.push({
      key: 'supabase', label: plan === 'pro' ? 'Supabase Pro plan' : 'Supabase Free plan', provider: 'Supabase', kind: 'plan',
      usd: supabaseBase + supaOverUsd, inr: round2(inr(supabaseBase + supaOverUsd)),
      detail: plan === 'pro'
        ? 'Database, sign-in and backups. 8 GB database and 100,000 monthly members included.'
        : 'Free, but it pauses after a week with no visits and has no backups. Switch to Pro before launch.',
    });
  }
  const storUsd = snap ? storageUsd(storedBytes) : 0;
  lines.push({
    key: 'storage', label: 'Video storage', provider: 'Cloudflare R2', kind: 'usage',
    usd: round2(storUsd), inr: round2(inr(storUsd)),
    detail: `${(storedBytes / GB).toFixed(2)} GB stored · first 10 GB free, then $0.015 per GB a month. Streaming to members is free.`,
  });
  lines.push({
    key: 'processing', label: 'Video processing', provider: 'Your VPS', kind: 'usage',
    usd: 0, inr: 0,
    detail: `${Math.round(f.processing.busySec / 60)} min converting this month · the VPS is a flat bill: log it under expenses.`,
  });
  for (const e of expenses) {
    const v = expenseInMonth(e, month, usdInr);
    if (v <= 0) continue;
    lines.push({
      key: `expense:${e.id}`, label: e.name, provider: e.category, kind: e.cadence === 'one_time' ? 'one_time' : 'expense',
      usd: e.currency === 'USD' ? round2(e.cadence === 'yearly' ? e.amount / 12 : e.amount) : null, inr: round2(v),
      detail: e.cadence === 'yearly' ? `${e.currency === 'USD' ? '$' : '₹'}${e.amount} a year, spread over 12 months` : e.cadence === 'one_time' ? 'One-time' : 'Every month',
    });
  }

  const meters: CostMeter[] = [
    { key: 'storage', label: 'Video storage', used: round2(storedBytes / GB), included: PRICE.r2.freeGb, unit: 'GB', note: '$0.015 per GB a month after that — about ₹1.3 per GB.' },
    { key: 'db', label: 'Database size', used: round2(dbBytes / GB), included: limits.dbGb, unit: 'GB', note: plan === 'pro' ? '$0.125 per GB after 8 GB.' : 'The free plan stops at 0.5 GB — Pro raises it to 8 GB.' },
    { key: 'mau', label: 'Members signed in this month', used: active, included: limits.mau, unit: 'members', note: plan === 'pro' ? '$0.00325 per member after 100,000.' : 'Free plan: 50,000.' },
  ];

  const plansInr = inr(f.plansUsd + (live ? supaOverUsd : 0));
  const usageInr = inr(f.usageUsd);
  const totalInr = plansInr + usageInr + f.expensesInr;

  return {
    month,
    isCurrentMonth: isCurrent,
    usdInr,
    supabasePlan: plan,
    totalInr: round2(totalInr),
    plansInr: round2(plansInr),
    usageInr: round2(usageInr),
    expensesInr: round2(f.expensesInr),
    revenueInr: round2(revenueBy.get(month) ?? 0),
    members,
    activeMembers: active,
    perMemberInr: round2(members > 0 ? totalInr / members : 0),
    lines,
    meters,
    history,
    library: {
      videoHours: round2(Number(library[0]?.seconds ?? 0) / 3600),
      lessonsWithVideo: library[0]?.lessons ?? 0,
      storedGb: round2(storedBytes / GB),
      processingMinutes: Math.round(f.processing.busySec / 60),
      videosProcessed: (jobsBy.get(month) ?? []).length,
    },
    expenses,
    measuredAt: snap ? new Date(snap.taken_at).toISOString() : null,
    pricesAsOf: PRICES_AS_OF,
  };
}

/* ── Writing ──────────────────────────────────────────────────────────── */

export async function createExpense(env: Env, adminId: string, input: ExpenseInput): Promise<void> {
  const db = requireDb(env);
  await withUser(db, adminId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      insert into app_expenses (name, category, amount, currency, cadence, starts_on, ends_on, note, created_by)
      values (${input.name}, ${input.category}, ${input.amount}, ${input.currency}, ${input.cadence},
              ${input.startsOn}::date, ${input.endsOn}::date, ${input.note}, ${adminId}::uuid)
      returning id
    `);
    if (rows.length === 0) throw new HttpError(403, 'Only an admin can log expenses');
  });
}

export async function updateExpense(env: Env, adminId: string, id: string, input: ExpenseInput): Promise<void> {
  const db = requireDb(env);
  await withUser(db, adminId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      update app_expenses set
        name = ${input.name}, category = ${input.category}, amount = ${input.amount}, currency = ${input.currency},
        cadence = ${input.cadence}, starts_on = ${input.startsOn}::date, ends_on = ${input.endsOn}::date,
        note = ${input.note}, updated_at = now()
      where id = ${id}::uuid
      returning id
    `);
    if (rows.length === 0) throw new HttpError(404, 'Expense not found');
  });
}

export async function deleteExpense(env: Env, adminId: string, id: string): Promise<void> {
  const db = requireDb(env);
  await withUser(db, adminId, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`delete from app_expenses where id = ${id}::uuid returning id`);
    if (rows.length === 0) throw new HttpError(404, 'Expense not found');
  });
}

export async function saveCostSettings(env: Env, adminId: string, input: CostSettingsInput): Promise<void> {
  const db = requireDb(env);
  await withUser(db, adminId, (tx) =>
    tx.execute(sql`
      update cost_settings set usd_inr = ${input.usdInr}, supabase_plan = ${input.supabasePlan}, updated_at = now()
      where id
    `),
  );
}
