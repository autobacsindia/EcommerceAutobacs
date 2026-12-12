import type { PunchType } from '../api/types';

/**
 * Which punch button is the big one on the Today card, and which sit
 * underneath as smaller buttons. The server decides what is allowed
 * (`allowedTypes`); this only decides the order people see.
 *
 * - On a break → "End my break" is the big button, Clock out is small.
 * - Working with breaks left → "Start a break" is big, Clock out is small.
 * - Working with every break used → Clock out is big (no break button).
 * - Not clocked in → Clock in is big.
 */
export type PunchButtons = { main: PunchType | null; others: PunchType[] };

export function punchButtons(
  allowed: readonly PunchType[],
  breaks: { left: number } | null,
): PunchButtons {
  const has = (t: PunchType) => allowed.includes(t);
  const outBelow: PunchType[] = has('out') ? ['out'] : [];

  if (has('break_end')) return { main: 'break_end', others: outBelow };
  // No break policy (null) means the server did not limit breaks, so a break is still possible.
  if (has('break_start') && (!breaks || breaks.left > 0)) return { main: 'break_start', others: outBelow };
  if (has('in')) return { main: 'in', others: [] };
  if (has('out')) return { main: 'out', others: [] };
  return { main: null, others: [] };
}
