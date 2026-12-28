/**
 * The GTM daily target (owner 2026-12-17), from /staff/sales-activity. The server
 * counts; this file only shapes what the screen says (services/salesActivityService.js
 * holds the rules of what counts as a completed follow-up).
 */
import apiClient from '@/lib/api-client';

export type DayCounts = { day: string; followUps: number; messages: number; calls: number; taken?: number };
export type Badge = { key: string; label: string; hint: string };
export type MyDay = DayCounts & {
  target: number;
  left: number;
  /** New leads taken today, its target and what is left (owner 2026-12-18). */
  taken: number;
  takenTarget: number;
  takenLeft: number;
  /** My Meta- and website-lead follow-ups past their "next follow-up by"; null when the count failed. */
  overdue: number | null;
  streak: number;
  streakCapped: boolean;
  badges: Badge[];
  week: DayCounts[];
};

export type ActivitySource = 'lead' | 'meta_lead' | 'whatsapp';

/** How a completed follow-up is counted, in the team's words. One place, shown on the card. */
export const COUNT_RULE = 'One customer, one real contact, with a result, counts once a day: a follow-up you record '
  + '(Responded, WhatsApp, Converted, Not interested, Others), or a WhatsApp message sent from the panel. '
  + '"No response" counts only after you pressed Call or sent a message to that customer today.';

/** 0…1 of the target done (capped at 1). */
export const progressOf = (done: number, target: number): number => (target > 0 ? Math.min(1, Math.max(0, done / target)) : 0);

/** The line under the ring. */
export function leftText(d: Pick<MyDay, 'followUps' | 'target' | 'left'>): string {
  if (d.left <= 0) return d.followUps > d.target ? `Target done, ${d.followUps - d.target} extra` : 'Target done for today';
  return `${d.left} left to reach ${d.target}`;
}

/** The new-leads line beside the rings. */
export function newLeadsText(d: Pick<MyDay, 'taken' | 'takenTarget' | 'takenLeft'>): string {
  if (d.takenLeft > 0) return `${d.takenLeft} more new lead${d.takenLeft === 1 ? '' : 's'} to take`;
  return d.taken > d.takenTarget ? `New leads done, ${d.taken - d.takenTarget} extra` : 'New leads done for today';
}

export function streakText(streak: number, capped: boolean): string {
  if (streak <= 0) return 'No streak yet: reach the target today to start one';
  return `${capped ? `${streak}+` : streak} workday${streak === 1 ? '' : 's'} in a row at the target`;
}

/** Weekday letter for a YYYY-MM-DD India day. */
export const weekdayOf = (day: string): string => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${day}T12:00:00+05:30`).getUTCDay()];

/**
 * The Call button was pressed: counted on the server (the number comes from our own
 * record, never from here). Fire-and-forget: a failed count must never stop the call.
 */
export function noteCallTap(source: ActivitySource, id: string, onDone?: () => void): void {
  apiClient.post('/staff/sales-activity/calls', { source, id }).then(() => onDone?.(), () => {});
}

/* ---------- The team report (admin + GTM head) ---------- */

export type PersonActivity = {
  id: string; name: string; head: boolean;
  totals: { followUps: number; messages: number; calls: number; taken?: number };
  daysAtTarget: number; workdays: number; averagePerWorkday: number;
  days: DayCounts[];
};
/** `takenTarget`: the new-leads target; missing from a server that is one release behind. */
export type TeamActivity = { from: string; to: string; target: number; takenTarget?: number; people: PersonActivity[] };
export type GtmMetricsPerson = {
  userId: string; name: string;
  replyTime: { replies: number; avgOfficeMinutes: number | null };
  closing: { responded: number; chats: number; leads: number; metaLeads: number; closed: number; ratePercent: number | null };
};
export type GtmMetrics = { days: number; definitions: { replyTime: string; closing: string }; people: GtmMetricsPerson[] };
/** GET /staff/sales-activity/month — the GTM team's month against its target, and my part of it. */
export type SalesMonth = {
  month: string; daysLeft: number; countdown: boolean;
  target: number; done: number; left: number; reached: boolean;
  /** null for the admin. */
  me: { sales: number; value: number } | null;
  /** Set once I have gone 3 workdays without a sale. */
  noSale: { days: number; lastSaleAt: string | null } | null;
};

export type TargetSetting = { dailyFollowUps: number; dailyNewLeads: number; /** Rupees, whole team. Absent from an older server. */ monthlyTeamSales?: number; updatedAt: string | null; updatedByName: string };

/** Who hears about new leads nobody has, outside office hours (null = the GTM head). */
export type OnCallSetting = {
  userId: string | null; name: string; updatedAt: string | null; updatedByName: string;
  choices: { id: string; name: string }[];
};

/** The longest range the server accepts (services/salesActivityService.js). */
export const MAX_REPORT_DAYS = 92;

/** Today as YYYY-MM-DD in India, whatever the computer's own time zone. */
export const istToday = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** A YYYY-MM-DD day moved by n days. */
export function addDays(day: string, n: number): string {
  const t = Date.parse(`${day}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export const RANGE_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'custom', label: 'Pick dates' },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]['key'];

/** The from/to India days for a preset. `custom` keeps whatever was picked. */
export function rangeOf(preset: Exclude<RangePreset, 'custom'>, now: Date = new Date()): { from: string; to: string } {
  const today = istToday(now);
  if (preset === 'yesterday') { const y = addDays(today, -1); return { from: y, to: y }; }
  if (preset === 'week') return { from: addDays(today, -6), to: today };
  if (preset === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: today, to: today };
}

/** Why a picked range can't be asked for, or '' when it can. */
export function rangeProblem(from: string, to: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return 'Pick both dates.';
  if (from > to) return 'The start date is after the end date.';
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (span > MAX_REPORT_DAYS) return `Pick at most ${MAX_REPORT_DAYS} days.`;
  return '';
}

/** "2 h 05 min" / "35 min" / "—" for office minutes. */
export function minutesText(min: number | null): string {
  if (min === null || !Number.isFinite(min)) return '—';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h} h ${String(m).padStart(2, '0')} min`;
}
