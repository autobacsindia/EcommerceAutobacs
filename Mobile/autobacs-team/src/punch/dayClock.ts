/**
 * Today's live clock, worked out from the day's punches. Pure
 * (tests/dayClock.test.ts). Display only: the server computes the figures that
 * count, and the rules here mirror services/hr/attendance/dayRules.js so the
 * number on screen while working is the one the day closes with.
 */
import type { AttendanceDay, AttendanceStatus, BreakKind, Punch, PunchType } from '../api/types';

const MIN = 60_000;
/** The server's default break allowance, for a server that does not send it yet. */
const DEFAULT_BREAK_ALLOWANCE_MIN = 60;
/** Smaller differences are network delay, not a wrong phone clock. */
const MIN_SKEW_MS = 5_000;

type State = AttendanceStatus['today']['state'];

/** What may come next (mirrors the server's NEXT_TYPES). */
const NEXT: Record<State, PunchType[]> = {
  none: ['in'],
  out: ['in'],
  in: ['break_start', 'out'],
  break: ['break_end', 'out'],
};
const AFTER: Record<PunchType, State> = { in: 'in', out: 'out', break_start: 'break', break_end: 'in' };

export type DayClock = {
  /** Time that counts as worked: at work minus the break time over the allowance. */
  workedMs: number;
  /** The break running now. */
  openBreak: { startedAt: string; elapsedMs: number; kind: BreakKind | null } | null;
};

/** `now` = server time (serverNow). */
export function dayClock(s: AttendanceStatus, now: number): DayClock {
  let state: State = 'none';
  let sessionStart = 0;
  let breakStart = 0;
  let sessionMs = 0;
  let breakMs = 0;
  let open: Punch | null = null;
  for (const p of s.today.punches) {
    if (p.status === 'rejected' || !NEXT[state].includes(p.type)) continue;
    const at = Date.parse(p.at);
    if (p.type === 'in') sessionStart = at;
    if (p.type === 'break_start') {
      breakStart = at;
      open = p;
    }
    if (state === 'break') {
      breakMs += Math.max(0, at - breakStart);
      open = null;
    }
    if (p.type === 'out') sessionMs += Math.max(0, at - sessionStart);
    state = AFTER[p.type];
  }
  if (state === 'in' || state === 'break') sessionMs += Math.max(0, now - sessionStart);
  const elapsedMs = open ? Math.max(0, now - breakStart) : 0;
  const allowance = (s.shift.breakAllowanceMinutes ?? DEFAULT_BREAK_ALLOWANCE_MIN) * MIN;
  return {
    workedMs: Math.max(0, sessionMs - Math.max(0, breakMs + elapsedMs - allowance)),
    openBreak: open ? { startedAt: open.at, elapsedMs, kind: open.breakKind ?? null } : null,
  };
}

/** Server clock minus phone clock at the moment the answer arrived. */
export function withClockSkew(s: AttendanceStatus, phoneNow: number): AttendanceStatus {
  const diff = s.now ? Date.parse(s.now) - phoneNow : 0;
  return { ...s, clockSkewMs: Number.isFinite(diff) && Math.abs(diff) >= MIN_SKEW_MS ? diff : 0 };
}

export const serverNow = (s: AttendanceStatus, phoneNow: number) => phoneNow + (s.clockSkewMs ?? 0);

type NewPunch = Pick<Punch, 'type' | 'at'> & Partial<Punch>;

const istDay = (iso: string) => new Date(Date.parse(iso) + 330 * MIN).toISOString().slice(0, 10);

/**
 * The status with these punches added: ones waiting on the phone, or one the
 * server has just accepted (before the fresh status arrives), so the buttons
 * and the timers never lag behind what the person has just done.
 */
export function addPunches(s: AttendanceStatus, list: NewPunch[], day?: AttendanceDay | null): AttendanceStatus {
  const known = new Set(s.today.punches.map((p) => p.clientPunchId));
  const fresh = list
    .filter((p) => !(p.clientPunchId && known.has(p.clientPunchId)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let out = s;
  for (const p of fresh) {
    const date = p.date ?? istDay(p.at);
    // The first clock-in of a new day while the screen still holds the day before.
    if (p.type === 'in' && date > out.date) out = newDay(out, date);
    if (date !== out.date) continue;
    const state = AFTER[p.type];
    const punch: Punch = {
      id: p.clientPunchId ?? `local-${p.at}`, clientPunchId: '', date, source: 'app', offline: false, status: 'accepted', site: null,
      geo: { verdict: 'none', distanceM: null, accuracyM: null }, face: { verdict: 'skipped', score: null, livenessPassed: false }, reviewNote: '', ...p,
    };
    const breaks = out.alarms?.breaks;
    out = {
      ...out,
      today: { ...out.today, state, allowedTypes: NEXT[state], punches: [...out.today.punches, punch] },
      alarms: out.alarms && breaks
        ? { ...out.alarms, breaks: { ...breaks, startedAt: p.type === 'break_start' ? p.at : null, used: breaks.used + (p.type === 'break_start' ? 1 : 0) } }
        : out.alarms,
    };
  }
  return out !== s && day && day.date === out.date ? { ...out, today: { ...out.today, day } } : out;
}

/**
 * A status kept on the phone, as it stands now. A day that is over (or was never
 * closed) becomes an empty today, so the morning after offers "Clock in"; a night
 * shift still running from yesterday stays.
 */
export function statusForNow(s: AttendanceStatus, now: number): AttendanceStatus {
  const today = istDay(new Date(now).toISOString());
  if (s.date >= today) return s;
  const open = s.today.state === 'in' || s.today.state === 'break';
  const yesterday = istDay(new Date(now - 24 * 60 * MIN).toISOString());
  if (open && s.shift.end <= s.shift.start && s.date === yesterday) return s;
  return newDay(s, today);
}

function newDay(s: AttendanceStatus, date: string): AttendanceStatus {
  return {
    ...s,
    date,
    // Yesterday's work-from-home approval does not carry over.
    ...(s.workFromHome ? { workFromHome: null, anywhereAllowed: false } : {}),
    today: { state: 'none', allowedTypes: NEXT.none, punches: [], day: null },
    alarms: s.alarms ? { ...s.alarms, breaks: { ...s.alarms.breaks, used: 0, startedAt: null } } : s.alarms,
  };
}
