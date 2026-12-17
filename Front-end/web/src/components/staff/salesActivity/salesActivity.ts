/**
 * The GTM daily target (owner 2026-12-17), from /staff/sales-activity. The server
 * counts; this file only shapes what the screen says (services/salesActivityService.js
 * holds the rules of what counts as a completed follow-up).
 */
import apiClient from '@/lib/api-client';

export type DayCounts = { day: string; followUps: number; messages: number; calls: number };
export type Badge = { key: string; label: string; hint: string };
export type MyDay = DayCounts & {
  target: number;
  left: number;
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
