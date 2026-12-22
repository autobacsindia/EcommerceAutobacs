/**
 * The GTM daily target and the team report — the same words and rules as RV web
 * (Front-end/web/src/components/staff/salesActivity/salesActivity.ts). The server
 * counts everything (services/salesActivityService.js); this file only shapes what
 * the screen says and which days are asked for. Tested in tests/salesActivity.test.ts.
 */
import { addDays, istDate } from './dates';

export type DayCounts = { day: string; followUps: number; messages: number; calls: number; taken?: number };
export type Badge = { key: string; label: string; hint: string };
/** GET /staff/sales-activity/me */
export type MyDay = DayCounts & {
  target: number;
  left: number;
  taken: number;
  takenTarget: number;
  takenLeft: number;
  /** My follow-ups past their "next follow-up by"; null when the count failed. */
  overdue: number | null;
  streak: number;
  streakCapped: boolean;
  badges: Badge[];
  week: DayCounts[];
};

export type PersonActivity = {
  id: string; name: string; head: boolean;
  totals: { followUps: number; messages: number; calls: number };
  daysAtTarget: number; workdays: number; averagePerWorkday: number;
  days: DayCounts[];
};
/** GET /staff/sales-activity/team?from=&to= */
export type TeamActivity = { from: string; to: string; target: number; people: PersonActivity[] };
export type GtmMetricsPerson = {
  userId: string; name: string;
  replyTime: { replies: number; avgOfficeMinutes: number | null };
  closing: { responded: number; chats: number; leads: number; metaLeads: number; closed: number; ratePercent: number | null };
};
/** GET /staff/gtm-metrics?days= */
/** Who gets new leads on their phone after office hours. No userId = the GTM head. */
export type OnCallSetting = {
  userId: string | null; name: string; updatedAt: string | null; updatedByName: string;
  choices: { id: string; name: string }[];
};
export type GtmMetrics = { days: number; definitions: { replyTime: string; closing: string }; people: GtmMetricsPerson[] };
/** GET/PUT /staff/sales-activity/target */
export type TargetSetting = { dailyFollowUps: number; dailyNewLeads: number; updatedAt: string | null; updatedByName: string };
export type TargetField = 'dailyFollowUps' | 'dailyNewLeads';

export const TARGET_LABEL: Record<TargetField, string> = {
  dailyFollowUps: 'Daily follow-up target (each person)',
  dailyNewLeads: 'New leads to take a day (each person)',
};

/** How a completed follow-up is counted, in the team's words (same sentence as RV web). */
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

export function streakText(streak: number, capped: boolean): string {
  if (streak <= 0) return 'No streak yet: reach the target today to start one';
  return `${capped ? `${streak}+` : streak} workday${streak === 1 ? '' : 's'} in a row at the target`;
}

/** 'Mon' for a YYYY-MM-DD India day. */
export const weekdayOf = (day: string): string => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${day}T12:00:00+05:30`).getUTCDay()];

/** The longest range the server accepts (services/salesActivityService.js MAX_REPORT_DAYS). */
export const MAX_REPORT_DAYS = 92;

export const RANGE_PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'custom', label: 'Pick dates' },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]['key'];

/** The from/to India days for a preset. */
export function rangeOf(preset: Exclude<RangePreset, 'custom'>, now: Date | number = Date.now()): { from: string; to: string } {
  const today = istDate(now);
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

/** Most follow-ups first, then by name (the RV web table's order). */
export function sortPeople(people: readonly PersonActivity[]): PersonActivity[] {
  return [...people].sort((a, b) => b.totals.followUps - a.totals.followUps || a.name.localeCompare(b.name));
}

/** The team row: activity counts added up (counts of actions, not money). */
export function teamTotals(people: readonly PersonActivity[]): { followUps: number; messages: number; calls: number } {
  return people.reduce((t, p) => ({
    followUps: t.followUps + p.totals.followUps, messages: t.messages + p.totals.messages, calls: t.calls + p.totals.calls,
  }), { followUps: 0, messages: 0, calls: 0 });
}

/** A target the admin typed: a whole number 1–500, or null. */
export function parseTarget(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 500 ? n : null;
}
