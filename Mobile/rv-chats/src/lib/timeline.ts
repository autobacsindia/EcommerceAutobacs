/**
 * Keeping a chat's message list right as live events and our own sends arrive.
 * The rules match the web panel (hooks/queries/useTeamChat.ts):
 *   - the timeline holds top-level messages, ordered by latest thread activity
 *     (`activitySeq`), so a thread with a new reply moves to the bottom;
 *   - a message we sent is shown at once (`pending: 'sending'`) and replaced by
 *     the server's copy, matched by `clientId` — never shown twice;
 *   - the same event twice changes nothing (the stream may replay on reconnect).
 * Pure — tests/timeline.test.ts.
 */
import type { Channel, ChatEvent, Message, Poll, Reaction } from '../api/types';
import type { OpenView } from '../state/keys';
import { chatUnread, isOrderUpdate, updatesUnread } from './format';
import { isOnScreen } from './openView';
import { mentionsMe } from './mentions';

const order = (m: Message) => m.activitySeq ?? m.seq ?? Number.MAX_SAFE_INTEGER;

export function sortTimeline(list: Message[]): Message[] {
  // Pending sends (no seq yet) stay at the bottom in the order they were typed.
  return [...list].sort((a, b) => {
    const pa = a.pending ? 1 : 0;
    const pb = b.pending ? 1 : 0;
    if (pa !== pb) return pa - pb;
    return order(a) - order(b);
  });
}

/** Add or replace one top-level message (by id, or by our clientId for a pending send). */
export function upsert(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id || (!!m.clientId && x.clientId === m.clientId));
  if (i === -1) return sortTimeline([...list, m]);
  const prev = list[i];
  const next = [...list];
  // Keep my own per-viewer fields (starred, an admin's earlier versions) — a broadcast does not carry them.
  const editHistory = m.editHistory ?? prev.editHistory;
  next[i] = { ...m, starred: m.starred ?? prev.starred, ...(editHistory ? { editHistory } : {}) };
  return sortTimeline(next);
}

export function patch(list: Message[], id: string, fn: (m: Message) => Message): Message[] {
  let hit = false;
  const next = list.map((m) => {
    if (m.id !== id) return m;
    hit = true;
    return fn(m);
  });
  return hit ? next : list;
}

export const setReactions = (list: Message[], id: string, reactions: Reaction[]) => patch(list, id, (m) => ({ ...m, reactions }));

export const setPoll = (list: Message[], id: string, poll: Poll) => patch(list, id, (m) => ({ ...m, poll }));

export const markDeleted = (list: Message[], id: string, byAdmin?: boolean) =>
  patch(list, id, (m) => ({ ...m, deleted: true, ...(byAdmin ? { deletedByAdmin: true } : {}), text: '', attachments: [], refs: [], reactions: [], poll: null, editableUntil: null }));

/**
 * Messages I deleted for myself while the app is running. Live events go to
 * everyone in the chat and still carry such a message as its thread's root, so
 * without this a colleague's reply would put it back on my screen.
 */
const hiddenIds = new Set<string>();
export const rememberHidden = (ids: Iterable<string>): void => {
  for (const id of ids) hiddenIds.add(id);
};
/** Another person signed in on this phone: they hid nothing. */
export const forgetHidden = (): void => hiddenIds.clear();

const upsertRoot = (list: Message[], root: Message | null | undefined) => (root && !hiddenIds.has(root.id) ? upsert(list, root) : list);

/** Apply a live event to one chat's top-level timeline. Returns the same array when nothing changed. */
export function applyToTimeline(list: Message[], ev: ChatEvent): Message[] {
  switch (ev.type) {
    case 'message':
      // A reply lives in its thread; the timeline only moves its root.
      if (ev.message.threadRoot) return upsertRoot(list, ev.thread);
      return upsert(list, ev.message);
    case 'message_edited':
      if (ev.message.threadRoot) return upsertRoot(list, ev.thread);
      return list.some((m) => m.id === ev.message.id) ? upsert(list, ev.message) : list;
    case 'message_deleted': {
      const next = markDeleted(list, ev.messageId, ev.byAdmin);
      return upsertRoot(next, ev.thread);
    }
    case 'message_reactions':
      return ev.threadRoot ? list : setReactions(list, ev.messageId, ev.reactions);
    case 'message_poll':
      return ev.threadRoot ? list : setPoll(list, ev.messageId, ev.poll);
    case 'message_preview':
      return ev.threadRoot ? list : patch(list, ev.messageId, (m) => ({ ...m, preview: ev.preview }));
    default:
      return list;
  }
}

/**
 * The timeline after re-reading the newest page (app reopened, live feed
 * reconnected, a pin changed).
 *
 * Older pages the person already scrolled up to are KEPT when the fresh page
 * joins on to them (it shares a message with what is on screen, or it is the
 * whole chat) — otherwise the list would snap back to the newest messages
 * while they are reading. If the fresh page does not reach what was loaded
 * (more than a page arrived while away) the old list is dropped, so there is
 * never a hidden hole in the middle of a conversation. Sends still on their
 * way (or failed) always stay.
 */
export function mergeRefetch(
  prev: { messages: Message[]; nextBefore: number | null } | undefined,
  fetched: { messages: Message[]; nextBefore: number | null },
): { messages: Message[]; nextBefore: number | null } {
  // A page asked for just before "delete for me" may still hold the message.
  const page = fetched.messages.some((m) => hiddenIds.has(m.id)) ? { ...fetched, messages: fetched.messages.filter((m) => !hiddenIds.has(m.id)) } : fetched;
  // A send whose answer was lost is in the page already: the server's copy wins, not our "Not sent" one.
  const arrived = new Set(page.messages.map((m) => m.clientId).filter(Boolean));
  const pending = prev?.messages.filter((m) => m.pending && !arrived.has(m.clientId)) ?? [];
  const kept = prev?.messages.filter((m) => !m.pending) ?? [];
  const fresh = new Set(page.messages.map((m) => m.id));
  const joins = page.nextBefore !== null && kept.some((m) => fresh.has(m.id));
  if (!prev || !joins) return { messages: pending.reduce(upsert, page.messages), nextBefore: page.nextBefore };
  return { messages: [...page.messages, ...pending].reduce(upsert, kept), nextBefore: prev.nextBefore };
}

/** Apply a live event to one thread's replies (root handled separately). */
export function applyToThread(rootId: string, replies: Message[], ev: ChatEvent): Message[] {
  switch (ev.type) {
    case 'message':
      if (ev.message.threadRoot !== rootId) return replies;
      return upsertBySeq(replies, ev.message);
    case 'message_edited':
      return ev.message.threadRoot === rootId && replies.some((m) => m.id === ev.message.id) ? upsertBySeq(replies, ev.message) : replies;
    case 'message_deleted':
      return markDeleted(replies, ev.messageId, ev.byAdmin);
    case 'message_reactions':
      return ev.threadRoot === rootId ? setReactions(replies, ev.messageId, ev.reactions) : replies;
    case 'message_poll':
      return ev.threadRoot === rootId ? setPoll(replies, ev.messageId, ev.poll) : replies;
    case 'message_preview':
      return ev.threadRoot === rootId ? patch(replies, ev.messageId, (m) => ({ ...m, preview: ev.preview })) : replies;
    default:
      return replies;
  }
}

function upsertBySeq(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id || (!!m.clientId && x.clientId === m.clientId));
  const next = i === -1 ? [...list, m] : list.map((x, j) => (j === i ? m : x));
  return next.sort((a, b) => (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || (a.seq ?? 0) - (b.seq ?? 0));
}
export { upsertBySeq as upsertReply };

/**
 * The chats list after a new message: the preview, the time, and — unless I
 * sent it or it is on my screen right now — one more unread in the tab it
 * belongs to, counted the way the server counts (chatService listChannels):
 *   - an order update (`kind: 'system'`) → the Order updates tab;
 *   - a thread reply → neither tab (the Threads list counts it), but an
 *     @mention in it still counts;
 *   - anything else → the Chat tab.
 * The badges read `unreadChat` first, so that is the number that must move.
 * The server's next list refresh corrects anything this guesses.
 */
export function bumpChannel(channels: Channel[], m: Message, meId: string, open: OpenView | null, myTeam: string | null = null): Channel[] {
  const i = channels.findIndex((c) => c.id === m.channelId);
  if (i === -1) return channels;
  const c = channels[i];
  if (m.seq <= c.lastMessageSeq) return channels; // already counted (replayed event)
  const mine = m.sender?.id === meId;
  const seen = mine || isOnScreen(open, m);
  const addressed = mentionsMe(m, meId, myTeam);
  const lane = isOrderUpdate(m) ? 'updates' : m.threadRoot ? 'thread' : 'chat';
  let chat = chatUnread(c);
  let updates = updatesUnread(c);
  let counts: Partial<Channel>;
  if (lane === 'updates') {
    updates = seen ? 0 : updates + 1;
    counts = seen ? { lastReadUpdatesSeq: m.seq } : {};
  } else if (lane === 'thread') {
    counts = { unreadMentions: c.unreadMentions + (!seen && addressed ? 1 : 0) };
  } else {
    chat = seen ? 0 : chat + 1;
    counts = seen ? { lastReadSeq: m.seq, unreadMentions: 0 } : { unreadMentions: c.unreadMentions + (addressed ? 1 : 0) };
  }
  const next: Channel = {
    ...c,
    lastMessageSeq: m.seq,
    lastMessageAt: m.createdAt,
    lastPreview: { by: m.sender?.name ?? '', mine, text: m.text || (m.attachments.length ? (/^audio\//.test(m.attachments[0].mime) ? '🎤 Voice message' : '📎 File') : ''), deleted: false },
    ...counts,
    unreadChat: chat,
    unreadUpdates: updates,
    unread: chat + updates,
  };
  // Order is the screen's job (lib/channels sortChannels).
  return channels.map((x, j) => (j === i ? next : x));
}

/**
 * A live "seen" event: in a one-to-one chat the other person's position only
 * moves forward; in a group, "seen" means seen by ALL, which one event cannot
 * tell — the caller refetches the list instead (returns null).
 */
export function applySeen(channels: Channel[], ev: { channelId: string; userId: string; seq: number }, meId: string): Channel[] | null {
  if (ev.userId === meId) return channels;
  const c = channels.find((x) => x.id === ev.channelId);
  if (!c || c.kind !== 'dm') return channels;
  if (c.group) return null;
  if ((c.othersReadSeq ?? 0) >= ev.seq) return channels;
  return channels.map((x) => (x.id === c.id ? { ...x, othersReadSeq: ev.seq } : x));
}

/** My message's tick: still sending, sent (✓), or read by everyone else (✓✓). Spaces show ✓ only. */
export type Tick = 'pending' | 'sent' | 'seen';
export function tickFor(m: { pending?: string; seq: number }, othersReadSeq: number | null | undefined): Tick {
  if (m.pending) return 'pending';
  return othersReadSeq != null && othersReadSeq >= m.seq ? 'seen' : 'sent';
}

export const totalUnread = (channels: Channel[]): number =>
  channels.reduce((n, c) => n + (c.notify === 'mentions' ? c.unreadMentions : c.notify === 'off' ? 0 : c.unreadChat ?? c.unread), 0);
