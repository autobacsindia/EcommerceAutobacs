/** The rows of a chat's list. Pure — tests/rows.test.ts. */
import type { Message } from '../api/types';
import { dayKey, dayLabel } from './format';

export type Row =
  | {
      kind: 'msg';
      m: Message;
      /** Show the sender's name above the bubble (groups, first of a run). */
      showName: boolean;
      /** First bubble of a run by the same person on the same day — it gets the little tail. */
      first: boolean;
    }
  | { kind: 'day'; key: string; label: string }
  | { kind: 'unread'; key: 'unread'; count: number };

export type RowOptions = {
  /** Messages after this seq were unread when the chat was opened (the "N unread messages" divider). */
  unreadAfterSeq?: number | null;
  /** Who I am — my own messages never count as unread. */
  meId?: string;
};

/** Newest-first rows (for an inverted list) with a divider above each day's first message. */
export function buildRows(messages: Message[], groupChat: boolean, opts: RowOptions = {}): Row[] {
  const rows: Row[] = [];
  const after = opts.unreadAfterSeq ?? null;
  const isUnread = (m: Message) =>
    after !== null && !m.pending && m.seq > after && m.kind !== 'system' && m.sender?.id !== opts.meId;
  let unreadCount = 0;
  if (after !== null) for (const m of messages) if (isUnread(m)) unreadCount += 1;
  // The divider goes above the OLDEST unread message.
  const firstUnreadIdx = unreadCount ? messages.findIndex(isUnread) : -1;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    const older = messages[i - 1];
    const sameRun =
      !!older &&
      older.kind === m.kind &&
      older.sender?.id === m.sender?.id &&
      dayKey(older.createdAt) === dayKey(m.createdAt) &&
      i !== firstUnreadIdx;
    rows.push({ kind: 'msg', m, showName: groupChat && !sameRun, first: !sameRun });
    if (i === firstUnreadIdx) rows.push({ kind: 'unread', key: 'unread', count: unreadCount });
    if (!older || dayKey(older.createdAt) !== dayKey(m.createdAt)) {
      rows.push({ kind: 'day', key: `day-${dayKey(m.createdAt)}`, label: dayLabel(m.createdAt) });
    }
  }
  return rows;
}

/** Index of a message's row (for "tap a quote → jump to the original"); -1 when it is not loaded. */
export function rowIndexOf(rows: Row[], messageId: string): number {
  return rows.findIndex((r) => r.kind === 'msg' && r.m.id === messageId);
}
