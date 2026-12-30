/**
 * The alarm screen's words and its form rules. Pure — tests/alarms.test.ts.
 * The server re-checks everything (services/hr/attendance/reasonService.js);
 * these rules only catch mistakes before sending, with the same limits.
 */
import type { AlarmAnswerInput, AlarmChoice, AlarmKind, RingKind } from '../api/types';

export type ChoiceInfo = { value: AlarmChoice; label: string; hint: string };

export const CHOICES: Record<AlarmKind, ChoiceInfo[]> = {
  clock_in: [
    { value: 'late', label: "I'm late today", hint: 'Tell us when you will arrive. The alarm rings again then.' },
    { value: 'not_coming', label: "I'm not coming in today", hint: 'Also apply for leave in the Leave tab.' },
    { value: 'working_outside', label: "I'm working outside today", hint: 'Client visit, field work, another branch…' },
  ],
  clock_out: [
    // Sent as 'overtime' because that is the server's stored name. It only moves the alarm.
    { value: 'overtime', label: "I'm still working", hint: 'Pick how much longer. The alarm rings again after that.' },
    { value: 'forgot', label: 'I forgot, I already left', hint: 'Then ask HR to fix the day with your real leaving time.' },
  ],
  left_area: [
    { value: 'official_work', label: 'Official work outside', hint: 'Bank, delivery, client visit…' },
    { value: 'on_break', label: "I'm on a break", hint: 'Next time press "Start a break" before you go out.' },
    { value: 'left_for_day', label: "I've left for the day", hint: 'Then ask HR to fix the day with your real leaving time.' },
    { value: 'other', label: 'Something else', hint: 'Write what happened.' },
  ],
};

export const HEADLINE: Record<RingKind, { title: string; icon: 'alarm-outline' | 'log-out-outline' | 'walk-outline' | 'cafe-outline' }> = {
  clock_in: { title: "You haven't clocked in", icon: 'alarm-outline' },
  clock_out: { title: 'Did you forget to clock out?', icon: 'log-out-outline' },
  left_area: { title: 'You left the work site', icon: 'walk-outline' },
  break_over: { title: 'Your break is over', icon: 'cafe-outline' },
};

export const STAY_OPTIONS = [
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 90, label: '1½ hours' },
  { minutes: 120, label: '2 hours' },
  { minutes: 180, label: '3 hours' },
] as const;

export const REASON_MIN = 3;
export const REASON_MAX = 500;
const LATE_MAX_MS = 12 * 3600_000;

export type Draft = {
  clientId: string;
  kind: AlarmKind;
  choice: AlarmChoice | null;
  reason: string;
  /** late: 'HH:MM' India time, today. */
  arriveAt?: string;
  overtimeMinutes?: number;
  /** When the alarm/event happened (left_area: when they left). */
  eventAt?: string;
};

/** India-time 'HH:MM' on `date` → ISO instant. */
const istIso = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm}:00+05:30`)).toISOString();

/** Checks the form; returns the server input, or the first problem in plain words. */
export function buildAnswer(d: Draft, now: number, today: string): { ok: true; input: AlarmAnswerInput } | { ok: false; error: string } {
  if (!d.choice) return { ok: false, error: 'Pick one answer.' };
  if (!CHOICES[d.kind].some((c) => c.value === d.choice)) return { ok: false, error: 'Pick one answer.' };
  const reason = d.reason.trim().replace(/\s+/g, ' ');
  if (reason.length < REASON_MIN) return { ok: false, error: 'Please write the reason.' };
  if (reason.length > REASON_MAX) return { ok: false, error: `Keep the reason under ${REASON_MAX} characters.` };
  const input: AlarmAnswerInput = { clientId: d.clientId, kind: d.kind, choice: d.choice, reason, ...(d.eventAt ? { eventAt: d.eventAt } : {}) };
  if (d.choice === 'late') {
    if (!d.arriveAt || !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.arriveAt)) return { ok: false, error: 'Pick when you will arrive.' };
    const at = istIso(today, d.arriveAt);
    const ms = Date.parse(at);
    if (ms <= now) return { ok: false, error: 'Pick an arrival time later than now.' };
    if (ms - now > LATE_MAX_MS) return { ok: false, error: 'Pick an arrival time within the next 12 hours.' };
    input.expectedAt = at;
  }
  if (d.choice === 'overtime') {
    const m = d.overtimeMinutes ?? 0;
    if (!Number.isInteger(m) || m < 15 || m > 720) return { ok: false, error: 'Pick how long you will stay.' };
    input.overtimeMinutes = m;
  }
  return { ok: true, input };
}

/** A sensible first arrival time: the next half hour, 30+ min from now ('HH:MM', India time). */
export function suggestArrival(now: number): string {
  const ist = new Date(now + 330 * 60_000);
  let mins = ist.getUTCHours() * 60 + ist.getUTCMinutes() + 30;
  mins = Math.ceil(mins / 30) * 30;
  mins = Math.min(mins, 23 * 60 + 30);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}
