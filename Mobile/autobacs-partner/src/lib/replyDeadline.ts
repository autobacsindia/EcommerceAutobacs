/**
 * The reply-by line on an enquiry. Autobacs asks for a price within REPLY_HOURS of
 * sending an enquiry; the app counts that down from the time the enquiry was sent.
 * If the server ever sends its own `replyBy`, that wins — so the rule can move to
 * the server without an app change. Display only: nothing is blocked when late.
 * Pure, so `node --test` covers it.
 */
export const REPLY_HOURS = 24;
/** Under this, the countdown turns amber. */
export const SOON_MS = 4 * 3600_000;
const HOUR = 3600_000;

export type DeadlineInput = {
  state: 'waiting' | 'replied' | 'closed';
  createdAt: string;
  replyBy?: string | null;
};
export type DeadlineTone = 'ok' | 'soon' | 'late';
export type DeadlineLabel = { text: string; tone: DeadlineTone };

/** When the reply is due (ms), or null when the dates cannot be read. */
export function replyByMs(e: Pick<DeadlineInput, 'createdAt' | 'replyBy'>): number | null {
  const fromServer = e.replyBy ? Date.parse(e.replyBy) : NaN;
  if (Number.isFinite(fromServer)) return fromServer;
  const sent = Date.parse(e.createdAt);
  return Number.isFinite(sent) ? sent + REPLY_HOURS * HOUR : null;
}

export function timeLeft(ms: number): string {
  if (ms < 60_000) return 'less than a minute';
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h >= 24) return `${Math.floor(h / 24)} d ${h % 24} h`;
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The chip to show, or null (closed enquiry, or dates we cannot read). */
export function deadlineLabel(e: DeadlineInput, nowMs: number): DeadlineLabel | null {
  // Only an enquiry still waiting has a clock. Once answered there is nothing to
  // count (and `repliedAt` moves when a reply is edited, so "late" would be unfair).
  if (e.state !== 'waiting') return null;
  const due = replyByMs(e);
  if (due == null) return null;
  const left = due - nowMs;
  if (left <= 0) return { text: 'Overdue — please reply now', tone: 'late' };
  return { text: `Reply within ${timeLeft(left)}`, tone: left <= SOON_MS ? 'soon' : 'ok' };
}

/** "7 Dec, 2:30 pm" for the detail screen; '' when unreadable. */
export function replyByText(e: Pick<DeadlineInput, 'createdAt' | 'replyBy'>): string {
  const due = replyByMs(e);
  return due == null ? '' : new Date(due).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}
