/**
 * Pure helpers for the daily screens (tested in tests/daily.test.ts).
 */
import type { Celebration } from '../api/daily';

/** Digits only, Indian numbers as 91XXXXXXXXXX; null when it isn't a phone number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  if (/^\d{11,15}$/.test(digits)) return digits;
  return null;
}

export const callLink = (raw: string): string | null => {
  const n = normalizePhone(raw);
  return n ? `tel:+${n}` : null;
};

export const whatsappLink = (raw: string): string | null => {
  const n = normalizePhone(raw);
  return n ? `https://wa.me/${n}` : null;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Wed 3 Dec" — day and month only, never a year. */
export function dayMonth(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "Birthday today" / "3 years at Autobacs · Wed 3 Dec". */
export function celebrationLine(c: Celebration): string {
  const what = c.kind === 'birthday'
    ? 'Birthday'
    : `${c.years ?? 1} year${(c.years ?? 1) === 1 ? '' : 's'} at Autobacs`;
  return c.isToday ? `${what} today` : `${what} · ${dayMonth(c.date)}`;
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** "just now", "5 min ago", "3 h ago", "2 days ago", or "3 Dec". */
export function postedAgo(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.max(0, Math.floor((now - t) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} day${d === 1 ? '' : 's'} ago`;
  const ist = new Date(t + 5.5 * 3600_000);
  return `${ist.getUTCDate()} ${MONTHS[ist.getUTCMonth()]}`;
}
