/**
 * Is this message / notification part of what is on screen right now?
 * Pure — tests/openView.test.ts.
 */
import type { Message } from '../api/types';
import type { OpenView } from '../state/keys';
import { pushTarget } from '../push/routes';
import { isOrderUpdate } from './format';

/** A live message the person is looking at as it arrives (so it is read, not unread). */
export function isOnScreen(open: OpenView | null, m: Pick<Message, 'channelId' | 'kind' | 'threadRoot'>): boolean {
  if (!open || open.channelId !== m.channelId) return false;
  if (open.view === 'thread') return m.threadRoot === open.threadRoot;
  return open.view === 'updates' ? isOrderUpdate(m) : !m.threadRoot && !isOrderUpdate(m);
}

/** Where a found message opens: on itself, in its thread, or among the space's order updates. */
export function messageParams(m: Pick<Message, 'id' | 'seq' | 'kind' | 'threadRoot'>, channelId: string): { id: string; thread?: string; msg?: string; at?: string; view?: string } {
  if (m.threadRoot) return { id: channelId, thread: m.threadRoot };
  return { id: channelId, msg: m.id, at: String(m.seq), ...(isOrderUpdate(m) ? { view: 'updates' } : {}) };
}

let taps = 0;
/**
 * The same, for going BACK to a chat that is already open under this screen
 * (dismissTo). `jump` differs on every tap: without it, choosing the same
 * result twice leaves the chat's params unchanged and nothing moves.
 */
export function jumpParams(m: Pick<Message, 'id' | 'seq' | 'kind' | 'threadRoot'>, channelId: string): ReturnType<typeof messageParams> & { jump: string } {
  taps += 1;
  return { ...messageParams(m, channelId), jump: String(taps) };
}

/** A notification for exactly what is on screen: no banner, no ding. */
export function isPushOnScreen(open: OpenView | null, data: unknown): boolean {
  const to = pushTarget(data);
  if (!open || !to || to.pathname !== '/chat/[id]' || to.params.id !== open.channelId) return false;
  if (to.params.thread) return open.view === 'thread' && open.threadRoot === to.params.thread;
  return to.params.view === 'updates' ? open.view === 'updates' : open.view === 'chat';
}
