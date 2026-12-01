/** The chats list filters. Pure — tests/channels.test.ts. */
import type { Channel } from '../api/types';
import { badgeCount } from './format';

export type Filter = 'all' | 'unread' | 'groups';

/**
 * Newest activity first, like WhatsApp; chats with no messages yet go last
 * (alphabetically). The web panel pins its team spaces on top instead — a
 * phone list reads better by recency.
 */
export function sortChannels(list: Channel[]): Channel[] {
  const at = (c: Channel) => (c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : 0);
  return [...list].sort((a, b) => at(b) - at(a) || a.name.localeCompare(b.name));
}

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
