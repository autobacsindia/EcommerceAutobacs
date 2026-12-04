/**
 * The little numbers on the Mentions and Calls tabs — the in-app side of
 * notifications, so nothing is missed when the phone's banners are off or
 * were swiped away. Pure — tests/activity.test.ts.
 *
 *   Mentions: @mentions of me (or my team / @all) the server still counts as
 *             unread (`unreadMentions`), muted chats included — an @mention
 *             gets through a mute, as on WhatsApp.
 *   Calls:    calls to me I did not pick up since I last opened the Calls tab.
 */
import type { CallHistoryItem, Channel, Message } from '../api/types';

export function unreadMentionTotal(channels: Pick<Channel, 'unreadMentions'>[]): number {
  return channels.reduce((n, c) => n + (c.unreadMentions > 0 ? c.unreadMentions : 0), 0);
}

const missed = (c: Pick<CallHistoryItem, 'direction' | 'outcome'>) =>
  c.direction === 'incoming' && (c.outcome === 'missed' || c.outcome === 'cancelled');

/** Missed calls newer than `seenAt` (all of them when the tab was never opened on this phone). */
export function newMissedCalls(calls: Pick<CallHistoryItem, 'direction' | 'outcome' | 'at'>[], seenAt: string | null): number {
  const since = seenAt ? Date.parse(seenAt) : Number.NEGATIVE_INFINITY;
  return calls.filter((c) => missed(c) && Date.parse(c.at) > since).length;
}

/** A Mentions-tab row I have not read yet: its chat's read position is still before it. */
export function isUnreadMention(m: Pick<Message, 'seq' | 'channelId' | 'channel'>, channels: Pick<Channel, 'id' | 'lastReadSeq'>[]): boolean {
  const id = m.channel ?? m.channelId;
  const c = channels.find((x) => x.id === id);
  return !!c && m.seq > c.lastReadSeq;
}

