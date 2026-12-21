/** Who reacted — the rows and tabs of the reactions sheet. Pure — tests/reactions.test.ts. */
import type { Person, Reaction } from '../api/types';

export type Reactor = { key: string; userId: string; emoji: string; person: Person | null; mine: boolean };

/** Everyone who reacted (or only with `emoji`): me first, like WhatsApp, then in the order the server lists them. */
export function reactorsOf(reactions: Reaction[], people: Person[], meId: string, emoji: string | null = null): Reactor[] {
  const byId = new Map(people.map((p) => [p.id, p]));
  const rows = reactions
    .filter((r) => emoji === null || r.emoji === emoji)
    .flatMap((r) => r.userIds.map((id) => ({ key: `${r.emoji}-${id}`, userId: id, emoji: r.emoji, person: byId.get(id) ?? null, mine: id === meId })));
  return [...rows.filter((r) => r.mine), ...rows.filter((r) => !r.mine)];
}

export const reactionTotal = (reactions: Reaction[]): number => reactions.reduce((n, r) => n + r.userIds.length, 0);

/** The tab to show: the one chosen, or "All" once nobody has that emoji on any more. */
export const liveTab = (reactions: Reaction[], chosen: string | null): string | null =>
  chosen !== null && reactions.some((r) => r.emoji === chosen) ? chosen : null;

/** My tap drawn at once, by the server's own rule: twice on is one, the last one off removes the emoji. */
export function withReaction(reactions: Reaction[], meId: string, emoji: string, on: boolean): Reaction[] {
  const has = reactions.some((r) => r.emoji === emoji);
  if (on && !has) return [...reactions, { emoji, count: 1, userIds: [meId] }];
  return reactions
    .map((r) => {
      if (r.emoji !== emoji || r.userIds.includes(meId) === on) return r;
      const userIds = on ? [...r.userIds, meId] : r.userIds.filter((id) => id !== meId);
      return { ...r, userIds, count: userIds.length };
    })
    .filter((r) => r.userIds.length > 0);
}
