import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type { CostLine, CostMeter, CostMonth, Costs, Expense, ExpenseInput } from '@ipc/contracts';
import { adminApi } from '../../shared/admin-api.ts';
import { relativeTime } from '../../shared/api.ts';
import { Page, PageHeader } from '../../shared/layout/AppShell.tsx';
import { Card, Chip, Icon } from '../../shared/ui/primitives.tsx';
import { SkeletonCard } from '../../shared/ui/Skeleton.tsx';
import { useToast } from '../../shared/ui/Toast.tsx';
import { ConfirmButton, Empty, ErrorNote, Field, Toolbar, fieldErrors } from './studio-ui.tsx';

/**
 * Studio → Costs: what it costs to keep the app running, month by month.
 *
 * Platform plans and measured usage come from the API (costs.ts); the admin
 * adds everything else as expenses. One unit everywhere: rupees.
 */

/* ── Formatting ───────────────────────────────────────────────────────── */

const rupee = (n: number) =>
  `₹${n.toLocaleString('en-IN', { maximumFractionDigits: n > 0 && n < 10 ? 2 : 0, minimumFractionDigits: 0 })}`;
const money = (n: number, currency: 'INR' | 'USD') =>
  currency === 'USD' ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : rupee(n);
const monthLabel = (key: string, style: 'long' | 'short' = 'long') =>
  new Date(`${key}-01T00:00:00`).toLocaleDateString('en-IN', { month: style, ...(style === 'long' ? { year: 'numeric' } : {}) });
const todayKey = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
const lastMonths = (n: number) => {
  const [y, m] = todayKey().split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
};

/* Series colours: one per kind of cost, the same in the chart, the
   breakdown and the legend. Validated as a set (dataviz validate_palette):
   violet / aqua / orange, adjacent CVD ΔE ≥ 9. */
const SERIES = {
  plans: { label: 'Platform plans', color: '#6250d6' },
  usage: { label: 'Measured usage', color: '#1baf7a' },
  expenses: { label: 'Your expenses', color: '#eb6834' },
} as const;
const KIND_COLOR: Record<CostLine['kind'], string> = {
  plan: SERIES.plans.color,
  usage: SERIES.usage.color,
  expense: SERIES.expenses.color,
  one_time: SERIES.expenses.color,
};

const CATEGORY_LABEL: Record<Expense['category'], string> = {
  hosting: 'Hosting',
  database: 'Database',
  video: 'Video',
  email: 'Email',
  domain: 'Domain',
  payments: 'Payments',
  software: 'Software',
  people: 'People',
  marketing: 'Marketing',
  other: 'Other',
};
const CADENCE_LABEL: Record<Expense['cadence'], string> = { monthly: 'Every month', yearly: 'Every year', one_time: 'One time' };

/* ── Page ─────────────────────────────────────────────────────────────── */

export function CostsPage() {
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(todayKey());
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [preset, setPreset] = useState<Partial<ExpenseInput> | null>(null);
  const key = ['admin', 'costs', month];
  const costs = useQuery({ queryKey: key, queryFn: () => adminApi.costs({ month }) });
  const refresh = useMutation({
    mutationFn: () => adminApi.costs({ month, refresh: true }),
    onSuccess: (data) => queryClient.setQueryData(key, data),
  });
  const reload = () => queryClient.invalidateQueries({ queryKey: ['admin', 'costs'] });
  const d = costs.data;

  return (
    <Page>
      <PageHeader
        title="Running costs"
        back="/admin"
        crumbs={[{ label: 'Studio', to: '/admin' }, { label: 'Costs' }]}
        actions={
          <Toolbar>
            <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="costs-month">
              {lastMonths(12).map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            {month === todayKey() && (
              <button type="button" className="btn btn-soft" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
                <Icon name="chart" size={13} />
                {refresh.isPending ? 'Measuring…' : 'Measure now'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-pink"
              onClick={() => {
                setPreset(null);
                setEditing('new');
              }}
            >
              <Icon name="plus" size={13} />
              Add expense
            </button>
          </Toolbar>
        }
      />
      <p className="muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.55, maxWidth: 760 }}>
        Everything it costs to keep the app running. <b>Platform plans</b> and <b>measured usage</b> (video storage, video
        processing, database) are worked out by the app itself from current list prices; add anything else you pay — the
        domain, Google Workspace, payment fees, people — as <b>your expenses</b>.
      </p>

      <ErrorNote error={costs.error ?? refresh.error} />
      {costs.isPending && (
        <>
          <SkeletonCard height={110} lines={2} />
          <SkeletonCard height={280} lines={4} />
        </>
      )}

      {editing && (
        <ExpenseForm
          expense={editing === 'new' ? null : editing}
          preset={preset}
          onDone={() => {
            setEditing(null);
            setPreset(null);
          }}
          onSaved={reload}
        />
      )}

      {d && (
        <>
          <Kpis d={d} />
          <div className="costs-grid">
            <HistoryCard history={d.history} selected={d.month} onPick={setMonth} />
            <BreakdownCard d={d} />
          </div>
          <div className="costs-grid">
            <MetersCard meters={d.meters} measuredAt={d.measuredAt} plan={d.supabasePlan} />
            <LibraryCard d={d} />
          </div>
          <ExpensesCard
            expenses={d.expenses}
            onEdit={(e) => setEditing(e)}
            onPreset={(p) => {
              setPreset(p);
              setEditing('new');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onChanged={reload}
          />
          <SettingsCard d={d} onSaved={reload} />
          <p className="dim" style={{ fontSize: 11.5, lineHeight: 1.6, margin: 0 }}>
            Usage is an estimate from list prices as of {new Date(d.pricesAsOf).toLocaleDateString('en-IN', { dateStyle: 'medium' })} (
            <a href="https://developers.cloudflare.com/r2/pricing/" target="_blank" rel="noreferrer">R2</a>,{' '}
            <a href="https://supabase.com/pricing" target="_blank" rel="noreferrer">Supabase</a>), converted at ₹{d.usdInr} to
            the dollar. The invoices from Cloudflare and Supabase are the final word. Add the VPS, Cloudflare Workers and Vercel
            plans under Your expenses with the amounts on their bills.
          </p>
        </>
      )}
    </Page>
  );
}

/* ── Headline numbers ─────────────────────────────────────────────────── */

function Kpis({ d }: { d: Costs }) {
  const margin = d.revenueInr - d.totalInr;
  return (
    <div className="kpi-grid costs-kpis">
      <div className="card kpi">
        <div className="kpi-head">
          <span className="kpi-icon">
            <Icon name="chart" size={16} />
          </span>
          <span className="kpi-label">{d.isCurrentMonth ? 'Cost this month' : `Cost in ${monthLabel(d.month, 'short')}`}</span>
        </div>
        <div className="kpi-value num">{rupee(d.totalInr)}</div>
        <div className="kpi-caption">≈ ${(d.totalInr / d.usdInr).toFixed(2)} · {d.isCurrentMonth ? 'so far, for the whole month' : 'whole month'}</div>
        <StackBar d={d} />
      </div>
      <div className="card kpi">
        <div className="kpi-head">
          <span className="kpi-icon">
            <Icon name="package" size={16} />
          </span>
          <span className="kpi-label">Revenue vs cost</span>
        </div>
        <div className="kpi-value num" style={{ color: margin >= 0 ? 'var(--green-ink, #1e7a52)' : 'var(--red)' }}>
          {margin >= 0 ? '+' : '−'}
          {rupee(Math.abs(margin))}
        </div>
        <div className="kpi-caption">
          {rupee(d.revenueInr)} taken in online payments{d.revenueInr === 0 ? ' (payment-link sales are not counted)' : ''}
        </div>
      </div>
      <div className="card kpi">
        <div className="kpi-head">
          <span className="kpi-icon">
            <Icon name="people" size={16} />
          </span>
          <span className="kpi-label">Cost per member</span>
        </div>
        <div className="kpi-value num">{rupee(d.perMemberInr)}</div>
        <div className="kpi-caption">
          {d.members.toLocaleString('en-IN')} members · {d.activeMembers.toLocaleString('en-IN')} signed in this month
        </div>
      </div>
      <div className="card kpi">
        <div className="kpi-head">
          <span className="kpi-icon">
            <Icon name="play" size={16} />
          </span>
          <span className="kpi-label">Video library</span>
        </div>
        <div className="kpi-value num">{d.library.videoHours < 10 ? d.library.videoHours.toFixed(1) : Math.round(d.library.videoHours)} h</div>
        <div className="kpi-caption">
          {d.library.lessonsWithVideo} uploaded lessons · {d.library.storedGb.toFixed(1)} GB stored
        </div>
      </div>
    </div>
  );
}

/** The month's total split into its three parts, as one thin bar. */
function StackBar({ d }: { d: Costs }) {
  const parts = [
    { ...SERIES.plans, v: d.plansInr },
    { ...SERIES.usage, v: d.usageInr },
    { ...SERIES.expenses, v: d.expensesInr },
  ].filter((p) => p.v > 0);
  if (d.totalInr <= 0) return null;
  return (
    <div className="costs-stack" role="img" aria-label={parts.map((p) => `${p.label} ${rupee(p.v)}`).join(', ')}>
      {parts.map((p) => (
        <span key={p.label} title={`${p.label}: ${rupee(p.v)}`} style={{ flexGrow: p.v, background: p.color }} />
      ))}
    </div>
  );
}

/* ── Six months ───────────────────────────────────────────────────────── */

function HistoryCard({ history, selected, onPick }: { history: CostMonth[]; selected: string; onPick: (m: string) => void }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card
      title="Last six months"
      action={
        <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => setAsTable((t) => !t)}>
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      }
    >
      <div className="costs-legend">
        {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((k) => (
          <span key={k}>
            <i style={{ background: SERIES[k].color }} />
            {SERIES[k].label}
          </span>
        ))}
        <span>
          <i className="costs-legend-line" />
          Revenue
        </span>
      </div>
      {asTable ? <HistoryTable history={history} /> : <HistoryChart history={history} selected={selected} onPick={onPick} />}
    </Card>
  );
}

function HistoryTable({ history }: { history: CostMonth[] }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="costs-table">
        <thead>
          <tr>
            <th>Month</th>
            <th>Plans</th>
            <th>Usage</th>
            <th>Expenses</th>
            <th>Total</th>
            <th>Revenue</th>
          </tr>
        </thead>
        <tbody>
          {history.map((m) => (
            <tr key={m.month}>
              <td>{monthLabel(m.month)}</td>
              <td className="num">{rupee(m.plansInr)}</td>
              <td className="num">{rupee(m.usageInr)}</td>
              <td className="num">{rupee(m.expensesInr)}</td>
              <td className="num" style={{ fontWeight: 600 }}>
                {rupee(m.totalInr)}
              </td>
              <td className="num">{rupee(m.revenueInr)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Nice" axis maximum: 1, 2 or 5 times a power of ten, at or above the data. */
function niceMax(v: number) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function HistoryChart({ history, selected, onPick }: { history: CostMonth[]; selected: string; onPick: (m: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 250;
  const pad = { l: 56, r: 12, t: 22, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const max = niceMax(Math.max(...history.map((m) => Math.max(m.totalInr, m.revenueInr)), 1));
  const y = (v: number) => pad.t + plotH - (v / max) * plotH;
  const band = plotW / history.length;
  const barW = Math.min(46, band * 0.52);
  const cx = (i: number) => pad.l + band * i + band / 2;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const shown = hover ?? history.findIndex((m) => m.month === selected);
  // The tooltip follows the pointer only; the picked month keeps its value label.
  const tip = hover !== null ? history[hover] : undefined;

  return (
    <div className="costs-chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Monthly running costs for the last six months">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'costs-axis' : 'costs-grid-line'} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="costs-tick">
              {rupee(t)}
            </text>
          </g>
        ))}
        {history.map((m, i) => {
          const segs = [
            { v: m.plansInr, c: SERIES.plans.color },
            { v: m.usageInr, c: SERIES.usage.color },
            { v: m.expensesInr, c: SERIES.expenses.color },
          ].filter((s) => s.v > 0);
          let acc = 0;
          const x = cx(i) - barW / 2;
          const active = i === shown;
          return (
            <g key={m.month} opacity={shown >= 0 && !active ? 0.55 : 1}>
              {segs.map((s, k) => {
                const top = y(acc + s.v);
                const bottom = y(acc);
                acc += s.v;
                // 2px surface gap between stacked fills; the top end is rounded.
                const h = Math.max(0, bottom - top - (k > 0 ? 2 : 0));
                const isTop = k === segs.length - 1;
                const r = isTop ? Math.min(4, h) : 0;
                const d = `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${top + h} Z`;
                return <path key={k} d={d} fill={s.c} />;
              })}
              <text x={cx(i)} y={H - 10} textAnchor="middle" className={active ? 'costs-tick is-on' : 'costs-tick'}>
                {monthLabel(m.month, 'short')}
              </text>
              {active && m.totalInr > 0 && (
                <text x={cx(i)} y={y(m.totalInr) - 7} textAnchor="middle" className="costs-value">
                  {rupee(m.totalInr)}
                </text>
              )}
            </g>
          );
        })}
        {/* Revenue: same unit, same axis — a line with markers. */}
        <polyline
          points={history.map((m, i) => `${cx(i)},${y(m.revenueInr)}`).join(' ')}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {history.map((m, i) => (
          <circle key={m.month} cx={cx(i)} cy={y(m.revenueInr)} r={4} fill="var(--ink)" stroke="#fff" strokeWidth={2} />
        ))}
        {/* Hit targets: the whole column, not just the bar. */}
        {history.map((m, i) => (
          <rect
            key={m.month}
            x={pad.l + band * i}
            y={pad.t}
            width={band}
            height={plotH + pad.b}
            fill="transparent"
            style={{ cursor: 'pointer' }}
            onMouseEnter={() => setHover(i)}
            onClick={() => onPick(m.month)}
          >
            <title>{`${monthLabel(m.month)}: ${rupee(m.totalInr)}`}</title>
          </rect>
        ))}
      </svg>
      {tip && (
        <div
          className="costs-tip"
          style={{ left: `${(cx(shown) / W) * 100}%`, transform: `translateX(${shown > history.length / 2 ? '-105%' : '5%'})` }}
        >
          <b>{monthLabel(tip.month)}</b>
          <TipRow color={SERIES.plans.color} label="Plans" v={tip.plansInr} />
          <TipRow color={SERIES.usage.color} label="Usage" v={tip.usageInr} />
          <TipRow color={SERIES.expenses.color} label="Expenses" v={tip.expensesInr} />
          <div className="costs-tip-total">
            <span>Total</span>
            <span className="num">{rupee(tip.totalInr)}</span>
          </div>
          <TipRow color="var(--ink)" label="Revenue" v={tip.revenueInr} line />
        </div>
      )}
    </div>
  );
}

function TipRow({ color, label, v, line }: { color: string; label: string; v: number; line?: boolean }) {
  return (
    <div className="costs-tip-row">
      <span>
        <i style={{ background: color, height: line ? 2 : 8, borderRadius: line ? 1 : 2 }} />
        {label}
      </span>
      <span className="num">{rupee(v)}</span>
    </div>
  );
}

/* ── Where the money goes ─────────────────────────────────────────────── */

function BreakdownCard({ d }: { d: Costs }) {
  const lines = [...d.lines].sort((a, b) => b.inr - a.inr);
  const max = Math.max(...lines.map((l) => l.inr), 1);
  return (
    <Card title={`Where the money goes · ${monthLabel(d.month, 'short')}`}>
      <div className="costs-lines">
        {lines.map((l) => (
          <div key={l.key} className="costs-line">
            <div className="costs-line-head">
              <span className="costs-line-name">{l.label}</span>
              <span className="dim costs-line-provider">{CATEGORY_LABEL[l.provider as Expense['category']] ?? l.provider}</span>
              <span className="num costs-line-amount">{rupee(l.inr)}</span>
            </div>
            <div className="costs-line-track">
              <span style={{ width: `${Math.max(l.inr > 0 ? 1.5 : 0, (l.inr / max) * 100)}%`, background: KIND_COLOR[l.kind] }} />
            </div>
            <div className="dim costs-line-detail">
              {l.usd !== null && l.usd > 0 ? `$${l.usd.toFixed(2)} · ` : ''}
              {l.detail}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ── Free allowances ──────────────────────────────────────────────────── */

function meterState(m: CostMeter) {
  const pct = m.included > 0 ? m.used / m.included : 0;
  if (pct > 1) return { tone: 'rose', icon: 'bell', label: 'Over the allowance — billed' } as const;
  if (pct >= 0.7) return { tone: 'amber', icon: 'bell', label: 'Close to the allowance' } as const;
  return { tone: 'green', icon: 'check', label: 'Within the allowance' } as const;
}

const fmtUse = (n: number) => (n >= 100 ? Math.round(n).toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));

function MetersCard({ meters, measuredAt, plan }: { meters: CostMeter[]; measuredAt: string | null; plan: 'free' | 'pro' }) {
  return (
    <Card
      title="Free allowances this month"
      action={<span className="dim" style={{ fontSize: 11.5 }}>{measuredAt ? `Measured ${relativeTime(measuredAt)}` : 'Not measured yet'}</span>}
    >
      <div className="costs-meters">
        {meters.map((m) => {
          const s = meterState(m);
          const pct = m.included > 0 ? Math.min(100, (m.used / m.included) * 100) : 0;
          return (
            <div key={m.key} className="costs-meter">
              <div className="kpi-progress-row">
                <span>{m.label}</span>
                <span className="num">
                  {fmtUse(m.used)} <span className="dim" style={{ fontWeight: 500 }}>of {fmtUse(m.included)} {m.unit}</span>
                </span>
              </div>
              <div className={`kpi-track kpi-${s.tone}`}>
                <span style={{ width: `${Math.max(pct, m.used > 0 ? 1.5 : 0)}%` }} />
              </div>
              <div className="costs-meter-foot">
                <span className={`costs-state costs-state-${s.tone}`}>
                  <Icon name={s.icon} size={11} strokeWidth={2.6} />
                  {s.label}
                </span>
                <span className="dim">{m.note}</span>
              </div>
            </div>
          );
        })}
      </div>
      {plan === 'free' && (
        <div className="callout" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
          The database is on Supabase's <b>free plan</b>: it pauses after 7 days without visits and keeps no backups. Move
          to Pro ($25 a month) before members rely on it, then set the plan below.
        </div>
      )}
    </Card>
  );
}

function LibraryCard({ d }: { d: Costs }) {
  const perHourGb = d.library.videoHours > 0 ? d.library.storedGb / d.library.videoHours : 4;
  // Storing one more hour of video, per month, past the free 10 GB.
  const perHourInr = perHourGb * 0.015 * d.usdInr;
  return (
    <Card title="Video, in numbers">
      <div className="costs-facts">
        <Fact label="Videos processed" value={String(d.library.videosProcessed)} sub={`${monthLabel(d.month, 'short')}`} />
        <Fact label="Processing time" value={`${d.library.processingMinutes} min`} sub="converting to 1080p / 720p / 360p" />
        <Fact label="Storage per hour" value={`${perHourGb.toFixed(1)} GB`} sub="of video, all three qualities" />
        <Fact label="Keeping 1 hour" value={rupee(perHourInr)} sub="a month, once past 10 GB" />
      </div>
      <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.55 }}>
        Members watching videos costs nothing extra — Cloudflare does not charge for streaming. What grows the bill is how
        many hours of video are stored. New uploads are converted on your VPS, which costs the same however much it does.
      </p>
    </Card>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="costs-fact">
      <span className="dim">{label}</span>
      <b className="num">{value}</b>
      <span className="dim">{sub}</span>
    </div>
  );
}

/* ── Expenses ─────────────────────────────────────────────────────────── */

const PRESETS: { label: string; input: Partial<ExpenseInput> }[] = [
  { label: 'VPS (video processing)', input: { name: 'VPS — video transcoder', category: 'video', cadence: 'monthly', currency: 'INR' } },
  { label: 'Cloudflare Workers', input: { name: 'Cloudflare Workers Paid', category: 'hosting', cadence: 'monthly', currency: 'USD', amount: 5 } },
  { label: 'Vercel', input: { name: 'Vercel', category: 'hosting', cadence: 'monthly', currency: 'USD' } },
  { label: 'Domain renewal', input: { name: 'Domain', category: 'domain', cadence: 'yearly', currency: 'INR' } },
  { label: 'Google Workspace', input: { name: 'Google Workspace', category: 'email', cadence: 'monthly', currency: 'INR' } },
  { label: 'Razorpay fees', input: { name: 'Razorpay fees', category: 'payments', cadence: 'monthly', currency: 'INR' } },
  { label: 'Developer / maintenance', input: { name: 'Developer & maintenance', category: 'people', cadence: 'monthly', currency: 'INR' } },
  { label: 'Ads & marketing', input: { name: 'Ads & marketing', category: 'marketing', cadence: 'monthly', currency: 'INR' } },
];

function ExpensesCard({
  expenses,
  onEdit,
  onPreset,
  onChanged,
}: {
  expenses: Expense[];
  onEdit: (e: Expense) => void;
  onPreset: (p: Partial<ExpenseInput>) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const remove = useMutation({
    mutationFn: (id: string) => adminApi.deleteExpense(id),
    onSuccess: () => {
      toast.show('Expense removed');
      onChanged();
    },
  });
  const monthly = expenses.filter((e) => !e.endsOn || e.endsOn >= new Date().toISOString().slice(0, 10)).reduce((a, e) => a + e.monthlyInr, 0);
  return (
    <Card
      title="Your expenses"
      action={
        expenses.length > 0 ? (
          <span className="dim" style={{ fontSize: 12 }}>
            {rupee(monthly)} a month in repeating costs
          </span>
        ) : undefined
      }
    >
      <div className="costs-presets">
        <span className="dim" style={{ fontSize: 12 }}>
          Quick add:
        </span>
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="btn btn-soft" onClick={() => onPreset(p.input)}>
            <Icon name="plus" size={11} />
            {p.label}
          </button>
        ))}
      </div>
      <ErrorNote error={remove.error} />
      {expenses.length === 0 ? (
        <Empty>No expenses logged yet. Add the domain, Google Workspace and anything else you pay for the app.</Empty>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="costs-table">
            <thead>
              <tr>
                <th>Expense</th>
                <th>Type</th>
                <th>Amount</th>
                <th>Repeats</th>
                <th>Per month</th>
                <th>Dates</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{e.name}</div>
                    {e.note && <div className="dim" style={{ fontSize: 11.5 }}>{e.note}</div>}
                  </td>
                  <td>
                    <Chip>{CATEGORY_LABEL[e.category]}</Chip>
                  </td>
                  <td className="num">{money(e.amount, e.currency)}</td>
                  <td>{CADENCE_LABEL[e.cadence]}</td>
                  <td className="num">{e.cadence === 'one_time' ? '—' : rupee(e.monthlyInr)}</td>
                  <td className="dim" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                    {e.cadence === 'one_time' ? e.startsOn : `From ${e.startsOn}${e.endsOn ? ` to ${e.endsOn}` : ''}`}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-ghost" onClick={() => onEdit(e)}>
                        Edit
                      </button>
                      <ConfirmButton label="Delete" confirmLabel="Really delete" onConfirm={() => remove.mutate(e.id)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type Draft = {
  name: string;
  category: Expense['category'];
  amount: string;
  currency: 'INR' | 'USD';
  cadence: Expense['cadence'];
  startsOn: string;
  endsOn: string;
  note: string;
};

function ExpenseForm({
  expense,
  preset,
  onDone,
  onSaved,
}: {
  expense: Expense | null;
  preset: Partial<ExpenseInput> | null;
  onDone: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const initial = useMemo<Draft>(
    () => ({
      name: expense?.name ?? preset?.name ?? '',
      category: expense?.category ?? preset?.category ?? 'other',
      amount: expense ? String(expense.amount) : '',
      currency: expense?.currency ?? preset?.currency ?? 'INR',
      cadence: expense?.cadence ?? preset?.cadence ?? 'monthly',
      startsOn: expense?.startsOn ?? new Date().toISOString().slice(0, 10),
      endsOn: expense?.endsOn ?? '',
      note: expense?.note ?? '',
    }),
    [expense, preset],
  );
  const [draft, setDraft] = useState<Draft>(initial);
  useEffect(() => setDraft(initial), [initial]);
  const amount = Number(draft.amount);
  const amountProblem = draft.amount.trim() !== '' && (!Number.isFinite(amount) || amount < 0) ? 'Enter a number, like 1200' : null;

  const save = useMutation({
    mutationFn: () => {
      const input: ExpenseInput = {
        name: draft.name.trim(),
        category: draft.category,
        amount,
        currency: draft.currency,
        cadence: draft.cadence,
        startsOn: draft.startsOn,
        endsOn: draft.cadence === 'one_time' || draft.endsOn === '' ? null : draft.endsOn,
        note: draft.note.trim() || null,
      };
      return expense ? adminApi.updateExpense(expense.id, input) : adminApi.addExpense(input);
    },
    onSuccess: () => {
      toast.show(expense ? 'Expense saved' : 'Expense added');
      onSaved();
      onDone();
    },
  });
  const errors = fieldErrors(save.error);
  const ready = draft.name.trim().length >= 2 && draft.amount.trim() !== '' && !amountProblem && draft.startsOn !== '';
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  return (
    <Card title={expense ? 'Edit expense' : 'Add an expense'}>
      {errors.rest && <ErrorNote error={new Error(errors.rest)} />}
      <div className="field-row">
        <Field label="What is it" error={errors.of('name')}>
          <input autoFocus value={draft.name} placeholder="Google Workspace" onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Type">
          <select value={draft.category} onChange={(e) => set('category', e.target.value as Draft['category'])}>
            {(Object.keys(CATEGORY_LABEL) as Draft['category'][]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="field-row">
        <Field label="Amount" error={amountProblem ?? errors.of('amount')}>
          <input
            inputMode="decimal"
            value={draft.amount}
            placeholder="1200"
            onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))}
          />
        </Field>
        <Field label="Currency">
          <select value={draft.currency} onChange={(e) => set('currency', e.target.value as Draft['currency'])}>
            <option value="INR">₹ Rupees</option>
            <option value="USD">$ Dollars</option>
          </select>
        </Field>
        <Field label="Repeats">
          <select value={draft.cadence} onChange={(e) => set('cadence', e.target.value as Draft['cadence'])}>
            <option value="monthly">Every month</option>
            <option value="yearly">Every year</option>
            <option value="one_time">One time</option>
          </select>
        </Field>
      </div>
      <div className="field-row">
        <Field label={draft.cadence === 'one_time' ? 'Paid on' : 'Starts'} error={errors.of('startsOn')}>
          <input type="date" value={draft.startsOn} onChange={(e) => set('startsOn', e.target.value)} />
        </Field>
        {draft.cadence !== 'one_time' && (
          <Field label="Ends (optional)" error={errors.of('endsOn')}>
            <input type="date" value={draft.endsOn} min={draft.startsOn} onChange={(e) => set('endsOn', e.target.value)} />
          </Field>
        )}
        <Field label="Note (optional)">
          <input value={draft.note} placeholder="2 users, Business Starter" onChange={(e) => set('note', e.target.value)} />
        </Field>
      </div>
      {draft.cadence === 'yearly' && (
        <p className="dim" style={{ fontSize: 12, margin: 0 }}>
          Yearly costs are spread over 12 months, so each month carries its share.
        </p>
      )}
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : expense ? 'Save expense' : 'Add expense'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </Toolbar>
    </Card>
  );
}

/* ── Settings ─────────────────────────────────────────────────────────── */

function SettingsCard({ d, onSaved }: { d: Costs; onSaved: () => void }) {
  const toast = useToast();
  const [rate, setRate] = useState(String(d.usdInr));
  const [plan, setPlan] = useState(d.supabasePlan);
  useEffect(() => {
    setRate(String(d.usdInr));
    setPlan(d.supabasePlan);
  }, [d.usdInr, d.supabasePlan]);
  const save = useMutation({
    mutationFn: () => adminApi.saveCostSettings({ usdInr: Number(rate), supabasePlan: plan }),
    onSuccess: () => {
      toast.show('Settings saved');
      onSaved();
    },
  });
  const dirty = rate !== String(d.usdInr) || plan !== d.supabasePlan;
  const valid = Number(rate) > 0;
  return (
    <Card title="Settings">
      <ErrorNote error={save.error} />
      <div className="field-row">
        <Field label="Dollar rate (₹ per $1)">
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label="Supabase plan">
          <select value={plan} onChange={(e) => setPlan(e.target.value as 'free' | 'pro')}>
            <option value="free">Free ($0)</option>
            <option value="pro">Pro ($25 a month)</option>
          </select>
        </Field>
      </div>
      <Toolbar>
        <button type="button" className="btn btn-pink" disabled={!dirty || !valid || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Save settings'}
        </button>
      </Toolbar>
    </Card>
  );
}
