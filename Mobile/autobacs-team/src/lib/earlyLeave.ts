/**
 * "Leave early" form (pure — tests/earlyLeave.test.ts). The phone only offers times the
 * server's own limits allow and catches obvious mistakes; the SERVER checks the day,
 * the time and the monthly count again when it is sent.
 */
import type { EarlyLeaveInput, EarlyLeaveOptions, EarlyLeaveRequest } from '../api/types';
import { formatClock, isRealDate } from './dates';

export const EL_REASON_MIN = 3;
export const EL_REASON_MAX = 500;
/** Offered times are this many minutes apart. */
export const EL_STEP = 15;

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const DAY = 24 * 60;
const hhmmOf = (min: number) => {
  const t = ((min % DAY) + DAY) % DAY;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

/** "30 min", "1 h", "1 h 30 min" */
export function earlyBy(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ') || '0 min';
}

/** Times to pick, latest first. `nowHHMM` (IST) only for today: a time that has passed is not offered. */
export function earlyTimes(o: Pick<EarlyLeaveOptions, 'start' | 'end' | 'maxMinutes' | 'graceMinutes'>, nowHHMM: string | null): { value: string; label: string; early: string }[] {
  const start = minutesOf(o.start);
  // A night shift ends the next day.
  const end = minutesOf(o.end) + (minutesOf(o.end) <= start ? DAY : 0);
  let now = nowHHMM === null ? -1 : minutesOf(nowHHMM);
  if (nowHHMM !== null && end > DAY && now < start) now += DAY;
  const out: { value: string; label: string; early: string }[] = [];
  for (let e = EL_STEP; e <= o.maxMinutes; e += EL_STEP) {
    const at = end - e;
    if (e <= o.graceMinutes || at <= start || at <= now) continue;
    out.push({ value: hhmmOf(at), label: formatClock(hhmmOf(at)), early: earlyBy(e) });
  }
  return out;
}

export type EarlyLeaveDraft = { date: string; leaveAt: string | null; reason: string };
export type EarlyLeaveErrors = Partial<Record<'date' | 'leaveAt' | 'reason', string>>;

export function validateEarlyLeave(d: EarlyLeaveDraft, today: string): { ok: true; input: Omit<EarlyLeaveInput, 'clientRequestId'> } | { ok: false; errors: EarlyLeaveErrors } {
  const errors: EarlyLeaveErrors = {};
  const reason = d.reason.trim();
  if (!isRealDate(d.date)) errors.date = 'Pick the day.';
  else if (d.date < today) errors.date = 'Ask before you leave. For a past day, talk to HR.';
  if (!d.leaveAt) errors.leaveAt = 'Pick the time you want to leave.';
  if (reason.length < EL_REASON_MIN) errors.reason = 'Say why, e.g. "Doctor\'s appointment".';
  else if (reason.length > EL_REASON_MAX) errors.reason = `Keep it under ${EL_REASON_MAX} letters.`;
  if (Object.keys(errors).length || !d.leaveAt) return { ok: false, errors };
  return { ok: true, input: { date: d.date, leaveAt: d.leaveAt, reason } };
}

/** "2 Jan, 3:30 pm (1 h 30 min early)" */
export const earlyWhen = (r: Pick<EarlyLeaveRequest, 'date' | 'leaveAt' | 'minutesEarly'>, formatDay: (d: string) => string) =>
  `${formatDay(r.date)}, ${formatClock(r.leaveAt)} (${earlyBy(r.minutesEarly)} early)`;

/** "0 of 2 used in January" for the month of the chosen day. */
export function usedText(o: Pick<EarlyLeaveOptions, 'date' | 'used' | 'perMonth'>): string {
  const month = new Date(`${o.date.slice(0, 7)}-15T00:00:00Z`).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  return `${o.used} of ${o.perMonth} used in ${month}`;
}

/** What Today says about my request for this day; null = nothing to say. */
export function earlyLeaveNote(r: EarlyLeaveOptions['request'], state: string): { title: string; text: string; tone: 'ok' | 'warn' } | null {
  if (!r || state === 'out') return null;
  const at = formatClock(r.leaveAt);
  if (r.status === 'approved') return { title: `You can leave at ${at} today`, text: 'Clock out when you go. There is no early mark.', tone: 'ok' };
  return { title: `Asked to leave at ${at} today`, text: 'Not approved yet. If you go before the answer, today\'s usual rules apply.', tone: 'warn' };
}
