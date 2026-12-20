/**
 * The Forward screen's chat list. Pure — tests/forward.test.ts.
 */
import type { Channel } from '../api/types';

/** WhatsApp's limit: a forward reaches at most five chats at once. */
export const MAX_FORWARD = 5;

/** Chats you can forward into, newest first, filtered by name. */
export function forwardTargets(list: Channel[], term: string): Channel[] {
  const t = term.trim().toLowerCase();
  return list
    .filter((c) => !t || c.name.toLowerCase().includes(t))
    .slice()
    .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
}
