/**
 * Sending a money action once.
 *
 *   - While one is being sent, a second press does nothing.
 *   - Refused by the server: the record is read again, so the screen shows why.
 *   - No clear answer (connection lost, timed out, server error): it MAY have been
 *     saved. The record is read again, and until that read works the next press only
 *     reads: it never sends blind.
 *
 * The client id / rev / form key stays with the open form, so a real second send
 * carries the same one and the server stores it once. Pure apart from what it is
 * given; tested in tests/sendOnce.test.ts.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { ApiError, errorMessage } from '../api/http';

/** Could the server have saved it even though we got an error? */
export function mayHaveSaved(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status === 0 || e.status === 408 || e.status >= 500;
}

export type SendResult<R> =
  | { kind: 'busy' }
  | { kind: 'done'; value: R }
  | { kind: 'refused'; error: unknown }
  /** No clear answer. `read`: the record has been read again since. */
  | { kind: 'unsure'; error: unknown; read: boolean }
  /** This press only read the record again (the one before had no clear answer). */
  | { kind: 'read' }
  | { kind: 'unread'; error: unknown };

export type SendOnce = {
  /** The next press reads the record instead of sending. */
  mustRead(): boolean;
  send<R>(run: () => Promise<R>, readAgain: () => Promise<unknown>): Promise<SendResult<R>>;
};

export function createSendOnce(): SendOnce {
  let busy = false;
  let mustRead = false;
  return {
    mustRead: () => mustRead,
    async send(run, readAgain) {
      if (busy) return { kind: 'busy' };
      busy = true;
      try {
        if (mustRead) {
          try {
            await readAgain();
            mustRead = false;
            return { kind: 'read' };
          } catch (error) {
            return { kind: 'unread', error };
          }
        }
        try {
          return { kind: 'done', value: await run() };
        } catch (error) {
          const unsure = mayHaveSaved(error);
          if (unsure) mustRead = true;
          try {
            await readAgain();
            mustRead = false;
          } catch { /* refused: the server's words are enough. Unsure: the next press reads first. */ }
          return unsure ? { kind: 'unsure', error, read: !mustRead } : { kind: 'refused', error };
        }
      } finally {
        busy = false;
      }
    },
  };
}

/** What the person reads after a press that did not finish cleanly ('' = nothing to say). */
export function sendText(r: SendResult<unknown>): string {
  switch (r.kind) {
    case 'busy':
    case 'done':
      return '';
    case 'refused':
      return errorMessage(r.error);
    case 'unsure':
      return `${errorMessage(r.error)} ${r.read
        ? 'It may have been saved. This page was read again just now: check it before you press again.'
        : 'It may have been saved, and this page could not be read again yet. Press “Check first” before you try again.'}`;
    case 'read':
      return 'This page is up to date now. If what you sent is not here, press again.';
    case 'unread':
      return `${errorMessage(r.error)} The page could not be read yet, so nothing was sent.`;
  }
}

/** Read these records from the server now. Throws when any of them could not be read (or none is on screen). */
export async function readRecords(qc: QueryClient, keys: readonly QueryKey[]): Promise<void> {
  const queries = keys.flatMap((queryKey) => qc.getQueryCache().findAll({ queryKey, type: 'active' })).filter((q) => !q.isDisabled());
  if (!queries.length) throw new Error('Open the order again to check it.');
  const before = new Map(queries.map((q) => [q.queryHash, q.state.dataUpdateCount]));
  await Promise.all(keys.map((queryKey) => qc.refetchQueries({ queryKey, type: 'active' }, { throwOnError: true })));
  // A read paused by "no connection" resolves without reading: that is not a read.
  if (queries.some((q) => q.state.dataUpdateCount === before.get(q.queryHash))) throw new Error('No internet connection.');
}
