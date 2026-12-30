/**
 * Polls (WhatsApp-style). The server owns the tally (chatService.votePoll): a
 * vote says what my whole choice should BE, so a double tap or a retry lands
 * in the same state. These helpers draw a tap at once with the same rule, and
 * check the "Create poll" form with the server's limits so a bad poll is
 * caught before it is sent. Pure — tests/poll.test.ts.
 */
import type { Poll } from '../api/types';

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 12;
export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 100;

/** What `userId` has chosen. */
export const myVotes = (poll: Poll, userId: string): string[] =>
  poll.options.filter((o) => o.userIds.includes(userId)).map((o) => o.id);

/** My choice after tapping an answer: single-answer moves (or takes back), multi-answer toggles. */
export function nextVotes(poll: Poll, userId: string, optionId: string): string[] {
  const mine = myVotes(poll, userId);
  if (mine.includes(optionId)) return mine.filter((id) => id !== optionId);
  return poll.multiple ? [...mine, optionId] : [optionId];
}

/** `poll` with `userId`'s whole choice set to `optionIds` (the server's rule). */
export function withVote(poll: Poll, userId: string, optionIds: string[]): Poll {
  const chosen = new Set(optionIds);
  const options = poll.options.map((o) => {
    const others = o.userIds.filter((id) => id !== userId);
    const userIds = chosen.has(o.id) ? [...others, userId] : others;
    return { ...o, userIds, count: userIds.length };
  });
  return { ...poll, options, voterCount: new Set(options.flatMap((o) => o.userIds)).size };
}

/** Bar length for an answer, 0–1, against the most-voted answer (WhatsApp draws it this way). */
export function barShare(poll: Poll, optionId: string): number {
  const top = Math.max(0, ...poll.options.map((o) => o.count));
  const o = poll.options.find((x) => x.id === optionId);
  return top && o ? o.count / top : 0;
}

/**
 * The form, cleaned: trimmed question, the non-empty answers. `error` is why
 * it cannot be sent yet (null = ready). The server checks all of this again.
 */
export function checkPollDraft(question: string, options: string[]): { question: string; options: string[]; error: string | null } {
  const q = question.trim().replace(/\s+/g, ' ');
  const list = options.map((o) => o.trim().replace(/\s+/g, ' ')).filter(Boolean);
  let error: string | null = null;
  if (!q) error = 'Type a question';
  else if (q.length > POLL_QUESTION_MAX) error = `A question can be up to ${POLL_QUESTION_MAX} characters`;
  else if (list.length < POLL_MIN_OPTIONS) error = `Add at least ${POLL_MIN_OPTIONS} options`;
  else if (list.length > POLL_MAX_OPTIONS) error = `Up to ${POLL_MAX_OPTIONS} options`;
  else if (list.some((o) => o.length > POLL_OPTION_MAX)) error = `Each option can be up to ${POLL_OPTION_MAX} characters`;
  else if (new Set(list.map((o) => o.toLowerCase())).size !== list.length) error = 'Each option must be different';
  return { question: q, options: list, error };
}

/** The option boxes after typing into box `i`: typing in the last one opens another, up to the limit. */
export function editOption(options: string[], i: number, value: string): string[] {
  const next = options.map((o, j) => (j === i ? value : o));
  if (i === next.length - 1 && value.trim() && next.length < POLL_MAX_OPTIONS) next.push('');
  return next;
}

/** The option boxes, and which one takes the cursor when it appears (-1 = none). */
export type OptionBoxes = { options: string[]; focusAt: number };
/** Typing never moves the cursor: the rest of the word would land in the box it opened. */
export const typeOption = (b: OptionBoxes, i: number, value: string): OptionBoxes => ({ options: editOption(b.options, i, value), focusAt: -1 });
/** "Add option" does: the person asked for that box. */
export const addOption = (b: OptionBoxes): OptionBoxes => ({ options: [...b.options, ''], focusAt: b.options.length });
export const removeOption = (b: OptionBoxes, i: number): OptionBoxes => ({ options: b.options.filter((_, j) => j !== i), focusAt: -1 });

/**
 * The poll card's width for a screen this wide. A fixed width (not min/max)
 * matters: with a shrink-to-fit bubble, Android measured wrapped answers a
 * line short and "View votes" spilled out under the next message.
 * Room = the bubble's widest (`bubbleMax`: narrower in a group, where the
 * sender's face takes space), minus the bubble's own 20 padding. Without it:
 * 82% of (screen − 20 row padding).
 */
export const POLL_CARD_MAX = 300;
export function pollCardWidth(screenWidth: number, bubbleMax?: number): number {
  const room = Math.floor((bubbleMax ?? (screenWidth - 20) * 0.82) - 20);
  return Math.max(180, Math.min(POLL_CARD_MAX, room));
}
