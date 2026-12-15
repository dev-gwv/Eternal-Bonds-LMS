/* Same formatting as the web app (apps/web/src/shared/api.ts + format.ts).
   The club runs on Indian time, so dates are shown in IST everywhere. */
const IST = 'Asia/Kolkata';

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: IST, ...opts });

export const timeRange = (startsAt: string, endsAt: string) => {
  const f = fmt({ hour: 'numeric', minute: '2-digit' });
  return `${f.format(new Date(startsAt))} – ${f.format(new Date(endsAt))} IST`;
};

export const dayHeading = (iso: string) => fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
export const monthShort = (iso: string) => fmt({ month: 'short' }).format(new Date(iso)).toUpperCase();
export const dayNumber = (iso: string) => fmt({ day: '2-digit' }).format(new Date(iso));
export const longDate = (iso: string) => fmt({ day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

export const relativeTime = (iso: string) => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
};

export const durationLabel = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
};

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

export const tierLabel = (tier: string) => tier.charAt(0).toUpperCase() + tier.slice(1);

export const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100);

/** Strips the handful of markdown marks the club uses, for plain-text display. */
export const plain = (md: string) =>
  md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .trim();

/** "1 lesson", "3 lessons". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
