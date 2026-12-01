/** The rows of a chat's list. Pure — tests/rows.test.ts. */
import type { Message } from '../api/types';
import { dayKey, dayLabel } from './format';

export type Row = { kind: 'msg'; m: Message; showName: boolean } | { kind: 'day'; key: string; label: string };

/** Newest-first rows (for an inverted list) with a divider above each day's first message. Exported for tests. */
export function buildRows(messages: Message[], groupChat: boolean): Row[] {
  const rows: Row[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    const older = messages[i - 1];
    const sameRun = !!older && older.kind === m.kind && older.sender?.id === m.sender?.id && dayKey(older.createdAt) === dayKey(m.createdAt);
    rows.push({ kind: 'msg', m, showName: groupChat && !sameRun });
    if (!older || dayKey(older.createdAt) !== dayKey(m.createdAt)) {
      rows.push({ kind: 'day', key: `day-${dayKey(m.createdAt)}`, label: dayLabel(m.createdAt) });
    }
  }
  return rows;
}
