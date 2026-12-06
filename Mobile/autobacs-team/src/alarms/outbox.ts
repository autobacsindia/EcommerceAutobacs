/**
 * Alarm answers waiting to reach the server. An answer is saved on the phone
 * FIRST, so it counts at once (the alarm stops, "late until 11:30" moves the
 * next ring) and survives no signal, a closed app or a dead battery; then it
 * is sent, and re-sent until the server answers. The server is idempotent on
 * `clientId`, so a resend after a lost reply is still one answer.
 *
 * Also holds the "left the work site" events the background task records
 * (choice null): the answer later reuses the same clientId.
 *
 * Pure over a JsonStore (tests/alarms.test.ts); the app uses the punch
 * queue's file store.
 */
import { ApiError } from '../api/http';
import type { AlarmAnswer, AlarmAnswerInput } from '../api/types';
import type { JsonStore } from '../punch/queue';
import { isRetryable } from '../punch/queue';
import { istDay, type LocalAnswer } from './plan';

export type Waiting = {
  employeeId: string;
  input: AlarmAnswerInput;
  /** India-time day of the event (eventAt). */
  date: string;
  savedAt: string;
  attempts: number;
  /** Set when the server refused it for good (shown, then dropped). */
  refused?: string;
};

const KEY = 'alarm-outbox.v1';
/** An answer older than this is dropped unsent (the server refuses > 2 days). */
const MAX_AGE_MS = 2 * 24 * 3600_000;

export function createOutbox(store: JsonStore, now: () => number = Date.now) {
  let lock: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = lock.then(fn, fn);
    lock = run.catch(() => undefined);
    return run;
  };
  const read = async () => (await store.read<Waiting[]>(KEY)) ?? [];

  return {
    list: () => serial(read),

    /** Save (or replace by clientId: the answer to a stored left-area event). */
    save: (employeeId: string, input: AlarmAnswerInput) =>
      serial(async () => {
        const all = await read();
        const at = input.eventAt ? Date.parse(input.eventAt) : now();
        const row: Waiting = { employeeId, input: { ...input, eventAt: new Date(at).toISOString() }, date: istDay(at), savedAt: new Date(now()).toISOString(), attempts: 0 };
        await store.write(KEY, [...all.filter((w) => w.input.clientId !== input.clientId), row]);
        return row;
      }),

    /** Send what is waiting for this employee, oldest first. Stops at the first "try later". */
    flush: (employeeId: string, send: (input: AlarmAnswerInput) => Promise<{ reason: AlarmAnswer }>) =>
      serial(async () => {
        const all = await read();
        const keep: Waiting[] = [];
        const sent: AlarmAnswer[] = [];
        let stopped = false;
        for (const w of all) {
          if (w.employeeId !== employeeId || w.refused || stopped) {
            keep.push(w);
            continue;
          }
          if (now() - Date.parse(w.input.eventAt ?? w.savedAt) > MAX_AGE_MS) continue; // too old: drop
          try {
            sent.push((await send(w.input)).reason);
          } catch (err) {
            if (isRetryable(err)) {
              keep.push({ ...w, attempts: w.attempts + 1 });
              stopped = true;
            } else {
              keep.push({ ...w, refused: err instanceof ApiError ? err.message : 'Not saved' });
            }
          }
        }
        await store.write(KEY, keep);
        return { sent, waiting: keep.filter((w) => !w.refused).length };
      }),

    dismiss: (clientId: string) =>
      serial(async () => {
        await store.write(KEY, (await read()).filter((w) => w.input.clientId !== clientId));
      }),

    /** Signed out: nothing of the last person stays on a shared phone. */
    clear: () => serial(() => store.write(KEY, [])),
  };
}

export type Outbox = ReturnType<typeof createOutbox>;

/** Waiting answers as the alarm plan reads them (they count before the server confirms). */
export function localAnswers(waiting: Waiting[], employeeId: string): LocalAnswer[] {
  return waiting
    .filter((w) => w.employeeId === employeeId && !w.refused && w.input.choice)
    .map((w) => ({
      kind: w.input.kind,
      choice: w.input.choice,
      date: w.date,
      expectedAt: w.input.expectedAt ?? null,
      overtimeMinutes: w.input.overtimeMinutes ?? null,
      answeredAt: w.savedAt,
    }));
}

/** The newest unanswered left-area event (the alarm screen answers it). */
export function openLeftArea(waiting: Waiting[], employeeId: string): Waiting | null {
  const open = waiting.filter((w) => w.employeeId === employeeId && w.input.kind === 'left_area' && !w.input.choice && !w.refused);
  return open[open.length - 1] ?? null;
}
