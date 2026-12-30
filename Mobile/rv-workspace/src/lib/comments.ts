/** Small rules for task comments. Pure: tests/comments.test.ts. */
import type { Comment, CommentPage, Mentionable, Person } from '../api/tasks';

/** One tap reactions (any emoji others chose on RV web shows too). */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👏', '🙏', '✅', '👀'];

/** Yours to edit or delete: only inside the window the server gave. */
export const canChange = (c: Pick<Comment, 'editableUntil' | 'deleted'>, now = Date.now()): boolean =>
  !c.deleted && !!c.editableUntil && new Date(c.editableUntil).getTime() > now;

export const hasReacted = (c: Pick<Comment, 'reactions'>, emoji: string): boolean => !!c.reactions?.some((r) => r.emoji === emoji && r.mine);

type Pages = { pages: CommentPage[]; pageParams: unknown[] };
/** The server's copy of one comment, put in its place in the loaded pages. */
export const putComment = (next: Comment) => (d: Pages | undefined): Pages | undefined =>
  (d ? { ...d, pages: d.pages.map((p) => ({ ...p, comments: p.comments.map((c) => (c.id === next.id ? next : c)) })) } : d);

/** Who a comment can be given to: me first, then everyone who may be mentioned here. */
export const assignable = (d: { people: Mentionable[]; me?: Person }): Mentionable[] => {
  const me = d.me?.id ? [{ id: d.me.id, name: `${d.me.name} (me)`, onTask: true }] : [];
  return [...me, ...d.people.filter((p) => p.id !== d.me?.id)];
};
