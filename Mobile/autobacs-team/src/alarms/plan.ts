/**
 * WHEN the phone rings, worked out from the server's status. Pure — every case
 * is in tests/alarms.test.ts. The phone schedules these as local alarms, so
 * they ring with no internet and with the app closed.
 *
 *   clock_in   that day's start + grace on each working day of the next week (not on a
 *              quiet day, not once clocked in). "Late until 11:30" moves
 *              today's alarm to 11:30; any other answer ends it for today.
 *   clock_out  shift end, while clocked in. "Still working, 1 h" moves it to 1 h
 *              after the answer; "forgot" / "left early" ends it.
 *   break_over the open break's start + break minutes.
 *
 * Each rings `repeatTimes` times, `repeatMinutes` apart (an unanswered alarm
 * comes back); the server tells the team head after the last one.
 * Times are India time, like the shift.
 */
import type { AlarmAnswer, AlarmPlan, AttendanceStatus, BreakKind, PunchType, RingKind } from '../api/types';
import { addPunches } from '../punch/dayClock';
import type { QueuedPunch } from '../punch/queue';

export type Ring = {
  /** Stable per (kind, round, repeat) so a reschedule replaces, never doubles. */
  id: string;
  kind: RingKind;
  at: number;
  title: string;
  body: string;
};

/** A local answer not yet confirmed by the server (offline). It counts at once. */
export type LocalAnswer = Pick<AlarmAnswer, 'kind' | 'choice' | 'expectedAt' | 'overtimeMinutes' | 'date'> & { answeredAt: string };

const MIN = 60_000;
/** iOS keeps at most 64 pending local notifications; stay well under. */
export const MAX_RINGS = 48;

/** An instant from an India-time day + 'HH:MM'. */
export function istAt(date: string, hhmm: string): number {
  return Date.parse(`${date}T${hhmm}:00+05:30`);
}

/** 'YYYY-MM-DD' in India time. */
export function istDay(ms: number): string {
  return new Date(ms + 330 * MIN).toISOString().slice(0, 10);
}

export function addDay(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
}

/** The latest answered answer of `kind` on `date` (server rows + not-yet-sent local ones). */
export function latestAnswer(kind: AlarmAnswer['kind'], date: string, answers: (AlarmAnswer | LocalAnswer)[]): (AlarmAnswer | LocalAnswer) | null {
  let best: (AlarmAnswer | LocalAnswer) | null = null;
  for (const a of answers) {
    if (a.kind !== kind || !a.choice || a.date !== date) continue;
    if (!best || Date.parse(a.answeredAt ?? '') > Date.parse(best.answeredAt ?? '')) best = a;
  }
  return best;
}

function repeats(kind: RingKind, round: string, base: number, plan: AlarmPlan, now: number, text: (i: number) => { title: string; body: string }): Ring[] {
  const out: Ring[] = [];
  const times = Math.max(1, plan.repeatTimes || 3);
  const every = Math.max(1, plan.repeatMinutes || 5) * MIN;
  for (let i = 0; i < times; i += 1) {
    const at = base + i * every;
    if (at <= now) continue;
    out.push({ id: `alarm-${kind}-${round}-${i}`, kind, at, ...text(i) });
  }
  return out;
}

const again = (i: number) => (i ? ' (reminder)' : '');

/**
 * Every ring due from `now` on. `local` = answers saved on the phone that the
 * server has not confirmed yet (so an offline "I'm late" still moves the alarm).
 */
/**
 * What to schedule, honouring the Developer head's "Alarm" feature switch: off → nothing
 * (scheduleRings then cancels every alarm already set). Unknown counts as on.
 */
export function ringsToSchedule(alarmOn: boolean, s: AttendanceStatus, now: number, local: LocalAnswer[] = []): Ring[] {
  return alarmOn ? ringsFor(s, now, local) : [];
}

/** Does this person clock in by themselves? Not when HR records it, and not an Admin who need not. */
export const needsClock = (s: Pick<AttendanceStatus, 'manualAttendance' | 'clockNeeded'>) => !s.manualAttendance && s.clockNeeded !== false;
/** True when the server has switched every alarm off for this person (Admins and HR, unless they ask for them). */
export const allAlarmsOff = (plan: AlarmPlan | undefined) =>
  !!plan && !plan.enabled.clockIn && !plan.enabled.clockOut && !plan.enabled.leftArea && !plan.enabled.breakOver;

export function ringsFor(s: AttendanceStatus, now: number, local: LocalAnswer[] = []): Ring[] {
  const plan = s.alarms;
  if (!plan || s.manualAttendance) return [];
  const answers = [...plan.answers, ...local];
  const { shift } = s;
  const grace = plan.graceMinutes ?? shift.graceMinutes ?? 0;
  const state = s.today.state;
  const out: Ring[] = [];

  // Clock-in: today and the next working days.
  if (plan.enabled.clockIn) {
    for (let d = 0; d < 8; d += 1) {
      const date = addDay(s.date, d);
      if (plan.quietDays[date]) continue;
      if (d > 0 && (shift.weeklyOff || []).includes(weekday(date))) continue;
      const start = istAt(date, plan.startByDate?.[date] ?? shift.start);
      let base = start + grace * MIN;
      let round = date;
      if (d === 0) {
        if (state !== 'none') continue; // already clocked in (or out) today
        const a = latestAnswer('clock_in', date, answers);
        if (a && a.choice !== 'late') continue;
        if (a?.expectedAt) {
          base = Date.parse(a.expectedAt);
          round = `${date}-${base}`;
        }
      }
      const late = round !== date;
      out.push(
        ...repeats('clock_in', round, base, plan, now, (i) => ({
          title: late ? `You said you'd be here by ${clock(base)}${again(i)}` : `You haven't clocked in${again(i)}`,
          body: late ? 'Clock in now, or tell us when you will arrive.' : `Your shift started at ${clock(start)}. Clock in, or tell us why.`,
        })),
      );
    }
  }

  // Clock-out: while clocked in today.
  if (plan.enabled.clockOut && (state === 'in' || state === 'break')) {
    let end = istAt(s.date, shift.end);
    if (shift.end <= shift.start) end += 24 * 60 * MIN; // overnight shift
    const a = latestAnswer('clock_out', s.date, answers);
    if (!a || a.choice === 'overtime') {
      const base = a?.overtimeMinutes ? Math.max(end, Date.parse(a.answeredAt ?? '') || end) + a.overtimeMinutes * MIN : end;
      const later = !!a?.overtimeMinutes;
      out.push(
        ...repeats('clock_out', `${s.date}-${base}`, base, plan, now, (i) => ({
          title: later ? `Time to clock out?${again(i)}` : `Did you forget to clock out?${again(i)}`,
          body: later ? 'Clock out now, or tell us if you need more time.' : `Your shift ended at ${clock(end)}. Clock out, or tell us why.`,
        })),
      );
    }
  }

  // Break over.
  if (plan.enabled.breakOver && state === 'break' && plan.breaks.startedAt) {
    const base = Date.parse(plan.breaks.startedAt) + plan.breaks.minutes * MIN;
    out.push(
      ...repeats('break_over', String(Date.parse(plan.breaks.startedAt)), base, plan, now, (i) => ({
        title: `Your break is over${again(i)}`,
        body: `Your ${plan.breaks.minutes}-minute break ended at ${clock(base)}. Tap to end the break.`,
      })),
    );
  }

  return out.sort((x, y) => x.at - y.at).slice(0, MAX_RINGS);
}

/** A punch saved on the phone and not sent yet (no connection). */
export type QueuedPunchLite = { type: PunchType; at: string; state: string; clientPunchId?: string; breakKind?: BreakKind | null };

export const toLite = (items: QueuedPunch[]): QueuedPunchLite[] =>
  items.map((q) => ({ type: q.input.type, at: q.input.at ?? q.createdAt, state: q.state, clientPunchId: q.input.clientPunchId, breakKind: q.input.breakKind }));

/**
 * The status as it will be once the waiting punches reach the server. A break
 * started with no connection must still ring when it is over (and count on
 * Today): the server does not know about it yet.
 */
export function withQueuedPunches(s: AttendanceStatus, queued: QueuedPunchLite[]): AttendanceStatus {
  return addPunches(s, queued.filter((q) => q.state === 'pending'));
}

/** "1 of 2 breaks used" / null when there is no limit. */
export function breaksLeft(plan: AlarmPlan | undefined): { used: number; perDay: number; left: number } | null {
  if (!plan || !(plan.breaks.perDay > 0)) return null;
  return { used: plan.breaks.used, perDay: plan.breaks.perDay, left: Math.max(0, plan.breaks.perDay - plan.breaks.used) };
}

/** A stable signature of a ring list: reschedule only when it changed. */
export function signature(rings: Ring[]): string {
  return rings.map((r) => `${r.id}@${r.at}`).join('|');
}
