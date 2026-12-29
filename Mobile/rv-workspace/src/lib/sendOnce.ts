/**
 * Send once, for requests whose route has no repeat guard of its own: a support
 * reply (emailed to the customer), a new blog post, a new picture or video, a
 * logged contact on a lead.
 *
 *   - a second press while the first is going does nothing
 *   - when the answer is lost (no internet, time-out, server error) the record
 *     is READ AGAIN before anything can be sent a second time: found → it went;
 *     not found → the person is told, and the next press reads again first
 *   - a clear refusal (4xx) means nothing was saved, so it can be sent again
 *
 * `list` answers with the ids of the records that look like this one, read from
 * the server. A new id since the first press means it arrived. An attempt that
 * is not settled is kept for as long as the app is open, so leaving the screen
 * and coming back does not forget it. Pure — tested in tests/sendOnceRecords.test.ts.
 */
import { ApiError } from '../api/http';

/** The server may or may not have done it. */
export const mayHaveGone = (err: unknown): boolean => !(err instanceof ApiError) || err.status === 0 || err.status >= 500;

export class NotSureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotSureError';
  }
}

export type SendJob = {
  /** What is being written to, e.g. `support-reply:<ticket>`. One unsettled attempt each. */
  key: string;
  /** What was typed: an unsettled attempt is only ever about its own words. */
  what: string;
  send: () => Promise<unknown>;
  list: () => Promise<string[]>;
  /** For work the server finishes later (an email in a queue): how long before "not there" can be believed. */
  settleMs?: number;
};
/** `sent` now, `found` already there, or `busy`: the same thing is still going. */
export type SendResult = 'sent' | 'found' | 'busy';

type Attempt = { what: string; before: string[]; at: number };

export const NOT_SURE = 'The connection was lost, so we cannot tell if this was saved. Press again: the app checks first and never saves it twice.';
export const STILL_CHECKING = 'It is not there yet, but it may still arrive. Wait two minutes, then press again.';
export const CHECK_FAILED = 'Could not check if the first try went through. Nothing was sent again. Check your connection and press again.';

export function createSendGuard(now: () => number = Date.now) {
  const unsettled = new Map<string, Attempt>();
  const going = new Set<string>();

  async function arrived(job: SendJob, a: Attempt): Promise<boolean> {
    let ids: string[];
    try { ids = await job.list(); } catch { throw new NotSureError(CHECK_FAILED); }
    return ids.some((id) => !a.before.includes(id));
  }

  return {
    /** The words of an attempt that is not settled yet, to show them again (and not let them be changed). */
    unsettled: (key: string): string | null => unsettled.get(key)?.what ?? null,

    async run(job: SendJob): Promise<SendResult> {
      if (going.has(job.key)) return 'busy';
      going.add(job.key);
      try {
        const old = unsettled.get(job.key);
        if (old) {
          // `job.list` looks for these words, so it can only settle an attempt about the same ones.
          if (old.what !== job.what) throw new NotSureError(CHECK_FAILED);
          if (await arrived(job, old)) { unsettled.delete(job.key); return 'found'; }
          if (now() - old.at < (job.settleMs ?? 0)) throw new NotSureError(STILL_CHECKING);
        }
        // What is there before sending; if this fails nothing was sent, so its own error is shown.
        const attempt: Attempt = { what: job.what, before: old?.before ?? await job.list(), at: now() };
        try {
          await job.send();
        } catch (err) {
          if (!mayHaveGone(err)) { unsettled.delete(job.key); throw err; }
          unsettled.set(job.key, attempt);
          let there = false;
          try { there = await arrived(job, attempt); } catch { /* still offline: the next press checks */ }
          if (!there) throw new NotSureError(NOT_SURE);
          unsettled.delete(job.key);
          return 'found';
        }
        unsettled.delete(job.key);
        return 'sent';
      } finally {
        going.delete(job.key);
      }
    },
  };
}

/** The app's one guard. */
export const sendGuard = createSendGuard();

/** Text as compared: the server cleans HTML out of what it saves, so spacing and escapes may differ. */
export const sameWords = (s: string | null | undefined): string => (s ?? '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();
