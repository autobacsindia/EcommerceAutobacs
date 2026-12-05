/**
 * "Something new is waiting for you — refresh your lists."
 *
 * The panel already holds one live stream per tab (GET /chat/stream, fed by
 * services/chatEvents.js over Redis pub/sub). This rides on it rather than
 * opening a second realtime channel: a `work` event names the people it is for,
 * and the stream route passes it on only to those people, stripped of the list.
 *
 * It carries no data — just "refetch". The panel then re-reads the bell, tasks,
 * projects, hot soup and approvals through the normal REST endpoints, which
 * apply every permission check as usual. So a dropped event costs a delay (the
 * bell's own poll still catches it), never a wrong or leaked answer.
 *
 * Best effort and never throws: whatever caused it is already saved.
 */
import mongoose from 'mongoose';
import { publishChatEvent } from './chatEvents.js';

export const WORK_EVENT = 'work';
/** One event's recipient list stays small (≈ the whole staff at most). */
export const MAX_WORK_RECIPIENTS = 500;

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/**
 * Tell these people's open panel tabs to refresh their work lists.
 * @param {Array<string|{_id: unknown}>} people
 * @param {string} [what] a hint for logs/clients ('inbox', ...); never trusted for access.
 */
export function publishWork(people = [], what = 'inbox') {
  try {
    const users = [...new Set((Array.isArray(people) ? people : []).map(idOf))]
      .filter((id) => mongoose.isValidObjectId(id))
      .slice(0, MAX_WORK_RECIPIENTS);
    if (!users.length) return;
    void publishChatEvent({ type: WORK_EVENT, what: String(what).slice(0, 30), users }).catch(() => {});
  } catch { /* never break the write that caused it */ }
}

/**
 * What the stream should send `userId` for a raw event, or null.
 * Only `work` events addressed to this person pass; the recipient list never leaves the server.
 */
export function workEventFor(userId, event) {
  if (!event || event.type !== WORK_EVENT || !Array.isArray(event.users)) return null;
  if (!event.users.includes(idOf(userId))) return null;
  return { type: WORK_EVENT, what: typeof event.what === 'string' ? event.what : 'inbox' };
}

export default { publishWork, workEventFor, WORK_EVENT };
