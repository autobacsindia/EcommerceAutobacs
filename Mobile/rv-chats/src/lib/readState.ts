/** Pure — tests/orderUpdates.test.ts. */
import type { ReadPart } from '../api/chat';
import type { Channel } from '../api/types';

/** The list's copy of a chat once one tab of it is read (until the server's own count arrives). */
export function readLocally(c: Channel, seq: number, part: ReadPart): Channel {
  const chat = part === 'updates' ? c.unreadChat ?? c.unread : 0;
  const updates = part === 'chat' ? c.unreadUpdates ?? 0 : 0;
  return {
    ...c,
    unreadChat: chat,
    unreadUpdates: updates,
    unread: chat + updates,
    ...(part !== 'updates' ? { unreadMentions: 0, lastReadSeq: Math.max(c.lastReadSeq, seq) } : {}),
    ...(part !== 'chat' ? { lastReadUpdatesSeq: Math.max(c.lastReadUpdatesSeq ?? 0, seq) } : {}),
  };
}
