/** The chats list filters. Pure — tests/channels.test.ts. */
import type { Channel, DeletedGroup } from '../api/types';
import { badgeCount, updatesUnread } from './format';
import { isBetweenTeams } from './chatLook';

/**
 * The five tabs. Spaces = the whole company, team and topic spaces and groups
 * of a few people; Between teams = the private chats between two whole teams
 * (the same split as the web chat's sidebar). One-to-one chats are in All only.
 * Order updates = the automatic posts (order paid, shipped, refunds…), which
 * the server puts in team spaces; they are kept out of the chats themselves,
 * like the web's per-space "Order updates" tab.
 */
export type Filter = 'all' | 'unread' | 'spaces' | 'teams' | 'updates';

/** A space that receives automatic order updates: the team spaces (Back-end chatBusinessUpdates). */
export const hasOrderUpdates = (c: Pick<Channel, 'kind' | 'key' | 'unreadUpdates'>): boolean =>
  c.kind === 'space' && (!!c.key?.startsWith('team:') || updatesUnread(c) > 0);

const isPerson = (c: Channel) => c.kind === 'dm' && !c.group;
export const isSpace = (c: Channel) => !isPerson(c) && !isBetweenTeams(c);

/**
 * Newest activity first, like WhatsApp; chats with no messages yet go last
 * (alphabetically). The web panel pins its team spaces on top instead — a
 * phone list reads better by recency.
 */
/** Order updates: spaces with new updates first, then the rest by name. */
export function sortUpdates(list: Channel[]): Channel[] {
  return [...list].sort((a, b) => Number(updatesUnread(b) > 0) - Number(updatesUnread(a) > 0) || a.name.localeCompare(b.name));
}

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
export function filterCounts(list: Channel[]): { unread: number; spaces: number; teams: number; updates: number } {
  let unread = 0;
  let spaces = 0;
  let teams = 0;
  // Order updates: how many spaces have updates not read yet (a count of new, like Unread).
  let updates = 0;
  for (const c of list) {
    if (badgeCount(c) > 0) unread += 1;
    if (isSpace(c)) spaces += 1;
    else if (isBetweenTeams(c)) teams += 1;
    if (hasOrderUpdates(c) && updatesUnread(c) > 0) updates += 1;
  }
  return { unread, spaces, teams, updates };
}

/** The person on the other end of a 1-to-1 chat (null for groups and spaces). */
export const dmPartnerId = (c: Pick<Channel, 'kind' | 'group' | 'partner'>): string | null =>
  c.kind === 'dm' && !c.group ? c.partner?.id ?? null : null;

export function filterChannels(list: Channel[], filter: Filter, q: string): Channel[] {
  const term = q.trim().toLowerCase();
  return list.filter((c) => {
    if (filter === 'unread' && badgeCount(c) === 0) return false;
    if (filter === 'spaces' && !isSpace(c)) return false;
    if (filter === 'teams' && !isBetweenTeams(c)) return false;
    if (filter === 'updates' && !hasOrderUpdates(c)) return false;
    return !term || c.name.toLowerCase().includes(term);
  });
}

/** The picture for a chat: the other person's, or the group's own. */
export const channelPhoto = (c: Channel): string | null => c.partner?.avatarUrl || c.photoUrl || null;

/** One line under a chat's name in its header. */
export function channelSubtitle(c: Channel): string {
  if (c.kind === 'dm' && !c.group) return c.partner?.teamLabel ?? '';
  if (c.group) return `${c.memberIds?.length ?? 0} people`;
  if (c.memberCount) return `${c.memberCount} members`;
  return c.description || '';
}

/** "5 people · deleted 3 Dec 2026 by Anu", under a deleted group's name. */
export function deletedGroupLine(g: Pick<DeletedGroup, 'memberCount' | 'deletedAt' | 'deletedBy'>): string {
  const day = g.deletedAt && new Date(g.deletedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  return [`${g.memberCount} ${g.memberCount === 1 ? 'person' : 'people'}`, day && `deleted ${day}${g.deletedBy ? ` by ${g.deletedBy}` : ''}`].filter(Boolean).join(' · ');
}

/** Why a new space name will be refused before we ask the server (null = fine). Same limits as the server: 2–60 characters. */
export function spaceNameProblem(name: string): string | null {
  const n = name.trim();
  if (n.length < 2) return 'Give the space a name (at least 2 characters).';
  if (n.length > 60) return 'Keep the name under 60 characters.';
  if (!/[a-z0-9]/i.test(n)) return 'Use letters or numbers in the name.';
  return null;
}
