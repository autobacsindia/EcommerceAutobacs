/** The chats list filters. Pure — tests/channels.test.ts. */
import type { Channel } from '../api/types';
import { badgeCount } from './format';

export type Filter = 'all' | 'unread' | 'groups';

/**
 * Newest activity first, like WhatsApp; chats with no messages yet go last
 * (alphabetically). The web panel pins its team spaces on top instead — a
 * phone list reads better by recency.
 */
export function sortChannels(list: Channel[], pinned: readonly string[] = []): Channel[] {
  const at = (c: Channel) => (c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : 0);
  // Pinned chats sit on top in pin order (newest pin first), like WhatsApp.
  const pinRank = (c: Channel) => {
    const i = pinned.indexOf(c.id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...list].sort((a, b) => pinRank(a) - pinRank(b) || at(b) - at(a) || a.name.localeCompare(b.name));
}

/** How many chats each filter chip would show (the chip's little count). */
export function filterCounts(list: Channel[]): { unread: number; groups: number } {
  let unread = 0;
  let groups = 0;
  for (const c of list) {
    if (badgeCount(c) > 0) unread += 1;
    if (c.kind !== 'dm' || c.group) groups += 1;
  }
  return { unread, groups };
}

/** The person on the other end of a 1-to-1 chat (null for groups and spaces). */
export const dmPartnerId = (c: Pick<Channel, 'kind' | 'group' | 'partner'>): string | null =>
  c.kind === 'dm' && !c.group ? c.partner?.id ?? null : null;

export function filterChannels(list: Channel[], filter: Filter, q: string): Channel[] {
  const term = q.trim().toLowerCase();
  return list.filter((c) => {
    if (filter === 'unread' && badgeCount(c) === 0) return false;
    if (filter === 'groups' && c.kind === 'dm' && !c.group) return false;
    return !term || c.name.toLowerCase().includes(term);
  });
}

/** One line under a chat's name in its header. */
export function channelSubtitle(c: Channel): string {
  if (c.kind === 'dm' && !c.group) return c.partner?.teamLabel ?? '';
  if (c.group) return `${c.memberIds?.length ?? 0} people`;
  if (c.memberCount) return `${c.memberCount} members`;
  return c.description || '';
}
