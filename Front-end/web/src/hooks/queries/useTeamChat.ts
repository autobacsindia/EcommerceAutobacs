'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { uploadDirect } from '@/lib/directUpload';
import { useAuth } from '@/context/AuthContext';
import { chatKeys } from './keys';
import { pollInterval } from './useNotifications';
import { TYPING_SEND_EVERY_MS } from '@/lib/chatTyping';

export interface ChatPerson {
  id: string;
  name: string;
  role: 'admin' | 'staff';
  team: string | null;
  teamLabel: string | null;
  isHead: boolean;
  /** Profile photo, or '' / absent for initials. */
  avatarUrl?: string;
  /** Their status ("On leave till Fri"), when set and not yet expired. From /chat/people only. */
  status?: ChatStatus | null;
}

export interface ChatStatus {
  text: string;
  /** When it clears itself; null = until they clear it. */
  until: string | null;
}

/** A status still in force (the server drops expired ones; this covers a page left open past `until`). */
export const liveStatus = (s?: ChatStatus | null): ChatStatus | null =>
  s && (!s.until || new Date(s.until).getTime() > Date.now()) ? s : null;

/** A group setting: who may do it. */
export type GroupRule = 'everyone' | 'admins';

export interface ChatChannel {
  id: string;
  kind: 'space' | 'dm';
  key: string | null;
  name: string;
  description: string;
  /** 'teams': the private conversation between two whole teams. */
  audience: 'all' | 'team' | 'members' | 'teams';
  team: string | null;
  /** audience 'teams' only: the two teams. */
  teams?: string[] | null;
  /** audience 'teams' only: the OTHER team, from where I sit (null for admins). */
  withTeam?: string | null;
  system: boolean;
  partner: ChatPerson | null;
  memberCount: number | null;
  /** The conversation's standing Google Meet link, if one is saved. */
  meetUrl?: string | null;
  /** May I change it? (spaces: admins and heads; DMs and groups: anyone in it) */
  canSetMeet?: boolean;
  /** A group conversation (a DM with 3-8 people). Its name is the others' names. */
  group?: boolean;
  /** Group conversation: who is in it. */
  memberIds?: string[];
  /** May I add and remove people? (admin; in a group people made also its group admins and a head in it) */
  canManageMembers?: boolean;
  /** These four are absent from an older server. May I change its name, photo and description? */
  canEditDetails?: boolean;
  /** Do I run this group (company admin, or one of its group admins)? */
  canRunGroup?: boolean;
  /** May I write here? False only where just the group admins may. */
  canPost?: boolean;
  canLeave?: boolean;
  /** Who may find and join it. Absent from an older server = private. */
  whoJoins?: JoinRule | null;
  /** People waiting to be let in, if I can let them in. */
  joinRequests?: number;
  /** The group's own photo. */
  photoUrl?: string | null;
  lastMessageSeq: number;
  lastMessageAt: string | null;
  /**
   * The newest message, for the Home list. `mine`: I wrote it ("You: …").
   * A deleted one has `deleted` and no text. Null before the first message
   * (or from an older server).
   */
  lastPreview?: { by: string; mine: boolean; text: string; deleted: boolean } | null;
  /** Read position of the Chat tab. */
  lastReadSeq: number;
  /** Read position of the Order updates tab (read separately from Chat). */
  lastReadUpdatesSeq?: number;
  /** Unread per tab; `unread` is their sum. Optional only for an older server. */
  unreadChat?: number;
  unreadUpdates?: number;
  unread: number;
  /** My notification setting here. Absent from an older server = 'all'. */
  notify?: NotifyLevel;
  /** On '@mentions only': the unread that @mentions me or my team. */
  unreadMentions?: number;
}

/** How loudly a conversation reaches me, as in Google Chat. */
export type NotifyLevel = 'all' | 'mentions' | 'off';

export const notifyOf = (c: ChatChannel): NotifyLevel => c.notify ?? 'all';

/**
 * What a conversation adds to my badges and chime: everything on "All", only
 * what @mentions me on "@mentions only", nothing on "Off". (Its own row still
 * shows the plain unread count, greyed — see TeamChat.)
 */
export function countedUnread(c: ChatChannel): { chat: number; updates: number } {
  const level = notifyOf(c);
  if (level === 'off') return { chat: 0, updates: 0 };
  if (level === 'mentions') return { chat: c.unreadMentions ?? 0, updates: 0 };
  return { chat: unreadChatOf(c), updates: unreadUpdatesOf(c) };
}

/** Which tab of a conversation a read applies to. */
export type ReadPart = 'chat' | 'updates';

/** Unread people's messages / order updates in a channel (an older server only sends `unread`). */
export const unreadChatOf = (c: ChatChannel) => c.unreadChat ?? c.unread;
export const unreadUpdatesOf = (c: ChatChannel) => c.unreadUpdates ?? 0;
export const readUpdatesSeqOf = (c: ChatChannel) => c.lastReadUpdatesSeq ?? c.lastReadSeq;

export interface ChatAttachment {
  url: string;
  kind: 'image' | 'video' | 'file';
  name: string;
  mime: string;
  size: number;
}

export interface ChatRef {
  type: 'order';
  code: string;
  id: string;
}

export interface ChatFile extends ChatAttachment {
  id: string;
  messageId: string;
  sharedBy: ChatPerson | null;
  sharedAt: string;
}

export interface RecentOrder {
  id: string;
  code: string;
  customer: string;
  total: number;
  status: string;
  placedAt: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  seq: number;
  kind: 'user' | 'system' | 'call';
  text: string;
  /** kind 'call': what happened to a one-to-one call (components/calls). */
  call?: { callId: string; media: 'audio' | 'video'; outcome: 'completed' | 'declined' | 'missed' | 'cancelled' | 'failed'; durationSec: number } | null;
  deleted: boolean;
  sender: ChatPerson | null;
  clientId: string | null;
  attachments: ChatAttachment[];
  mentions: string[];
  mentionTeams: string[];
  /** "@all" — everyone in the conversation. */
  mentionAll?: boolean;
  refs: ChatRef[];
  /** A forwarded copy: who wrote the original and when (never where). */
  forwarded?: { by: string; at: string } | null;
  /** Pinned to the top of its conversation: by whom, when. */
  pinned?: { by: string; at: string } | null;
  /** The card for its first link (text only), once the server has fetched it. */
  preview?: { url: string; title: string; description: string; site: string } | null;
  /** The message this one quotes, as it read when quoted. */
  quote?: ChatQuote | null;
  /** Emoji reactions, in the order each emoji was first used. */
  reactions?: ChatReaction[];
  /** A poll (the question is also in `text`). Null on a deleted one. */
  poll?: ChatPoll | null;
  /**
   * Have I starred it? Only on responses to me (pages, threads, search) — a
   * live broadcast never carries it, so caches keep what they had (keepStar).
   */
  starred?: boolean;
  createdAt: string;
  /** Set on a reply: the top-level message it belongs to. */
  threadRoot?: string | null;
  /** Top-level only: the seq of the newest thing in its thread — the timeline's order. */
  activitySeq?: number | null;
  replyCount?: number;
  lastReply?: ChatLastReply | null;
  /** Client-only: still being sent / failed to send. */
  pending?: boolean;
  failed?: boolean;
  /** The author changed the text after sending. */
  edited?: boolean;
  editedAt?: string | null;
  /**
   * Until when its author may still edit or delete it. Null on system posts and
   * deleted messages. A hint for the UI — the server enforces the real window.
   */
  editableUntil?: string | null;
  /** Admins only: the text before each edit, oldest first. */
  editHistory?: { text: string; editedAt: string }[];
  /** Admins only: when a deleted message was deleted. */
  deletedAt?: string;
  /** Admins only: who deleted it. */
  deletedBy?: string | null;
  /** Removed by whoever runs the group, not by its sender. */
  deletedByAdmin?: boolean;
}

/** One emoji on a message: how many people, and who (the people can see the channel). */
export interface ChatReaction {
  emoji: string;
  count: number;
  userIds: string[];
}

/** One answer of a poll: its count and who chose it (tallied by the server). */
export interface ChatPollOption {
  id: string;
  text: string;
  count: number;
  userIds: string[];
}

export interface ChatPoll {
  question: string;
  /** May a person pick more than one answer? */
  multiple: boolean;
  options: ChatPollOption[];
  /** How many people voted at all (a person counts once, even with several answers). */
  voterCount: number;
}

export interface ChatQuote {
  id: string;
  seq: number;
  by: string;
  /** Empty when the quoted message was since deleted (except for admins). */
  preview: string;
  deleted?: boolean;
}

export interface ChatLastReply {
  at: string;
  by: string;
  preview: string;
  mentions: string[];
}

/** Where a top-level message sits in the timeline. Pending sends go last. */
const orderOf = (m: ChatMessage) => (m.pending ? Infinity : m.activitySeq ?? m.seq);

export interface MessagePage {
  messages: ChatMessage[];
  nextBefore: number | null;
}

/** True for accounts that may use team chat (the API enforces the same rule). */
export function useCanChat(): boolean {
  const { user } = useAuth();
  return !!user && (user.role === 'admin' || (user.role === 'staff' && !!user.staff));
}

export function useChatChannels(options: { poll?: boolean } = {}) {
  const enabled = useCanChat();
  return useQuery({
    queryKey: chatKeys.channels(),
    queryFn: async () => (await apiClient.get<{ channels: ChatChannel[] }>('/chat/channels')).channels ?? [],
    enabled,
    staleTime: 15_000,
    // Nav badges poll; the open chat page is kept fresh by the live stream instead.
    // They keep polling (slower) in a hidden tab, so the chat sound still plays
    // for someone in another tab or app — see useNotifications.ts.
    refetchInterval: options.poll ? pollInterval(30_000) : false,
    refetchIntervalInBackground: !!options.poll,
  });
}

/**
 * Unread messages from PEOPLE across every channel — the "Chat" nav badge.
 * Automatic order updates are not messages anyone wrote: counting them made the
 * badge read 79 when a handful of people had written. They have their own
 * quiet row in the bell. Muted conversations do not count.
 */
export function useChatUnreadTotal(): number {
  const { data } = useChatChannels({ poll: true });
  return (data ?? []).reduce((n, c) => n + countedUnread(c).chat, 0);
}

const newestFirst = (a: ChatChannel, b: ChatChannel) =>
  new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime();

/**
 * Unread split by tab, for the bell: people's messages with the chat that got
 * the newest one (where "Unread messages" opens), and order updates with the
 * space that most recently got one (where "Unread order updates" opens).
 */
export function useChatUnreadSplit(): { chat: number; updates: number; chatChannelId: string | null; updatesChannelId: string | null } {
  const { data } = useChatChannels({ poll: true });
  const list = [...(data ?? [])].sort(newestFirst);
  return {
    chat: list.reduce((n, c) => n + countedUnread(c).chat, 0),
    updates: list.reduce((n, c) => n + countedUnread(c).updates, 0),
    chatChannelId: list.find((c) => countedUnread(c).chat > 0)?.id ?? null,
    updatesChannelId: list.find((c) => countedUnread(c).updates > 0)?.id ?? null,
  };
}

export function useChatPeople(enabled = true) {
  const canChat = useCanChat();
  return useQuery({
    queryKey: chatKeys.people(),
    queryFn: async () => (await apiClient.get<{ people: ChatPerson[] }>('/chat/people')).people ?? [],
    enabled: enabled && canChat,
    staleTime: 5 * 60_000,
  });
}

/**
 * Who has team chat open — the green dot. Polled while chat is on screen;
 * "online" means exactly that and nothing more (see chatService).
 */
export function usePresence(enabled = true): Set<string> {
  const canChat = useCanChat();
  const { data } = useQuery({
    queryKey: chatKeys.presence(),
    queryFn: async () => (await apiClient.get<{ online: string[] }>('/chat/presence')).online ?? [],
    enabled: enabled && canChat,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  return useMemo(() => new Set(data ?? []), [data]);
}

/** Set (text, optional until) or clear (null) my status. */
export function useSetStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: { text: string; until: string | null } | null): Promise<{ status: ChatStatus | null }> =>
      status
        ? apiClient.put<{ status: ChatStatus | null }>('/chat/status', status)
        : apiClient.delete<{ status: ChatStatus | null }>('/chat/status'),
    onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.people() }),
  });
}

export function useChatMe() {
  const enabled = useCanChat();
  return useQuery({
    queryKey: chatKeys.me(),
    queryFn: () => apiClient.get<{ canCreateSpace: boolean; userId: string }>('/chat/me'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

const PAGE = 50;

export function useChatMessages(channelId: string | null) {
  return useInfiniteQuery({
    queryKey: chatKeys.messages(channelId ?? 'none'),
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (pageParam) q.set('before', String(pageParam));
      const res = await apiClient.get<MessagePage>(`/chat/channels/${channelId}/messages?${q}`);
      return { messages: res.messages ?? [], nextBefore: res.nextBefore ?? null };
    },
    initialPageParam: 0 as number,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!channelId,
    staleTime: Infinity, // the live stream keeps it current; reconnects catch up explicitly
  });
}

type Pages = InfiniteData<MessagePage, number>;

/** A broadcast copy has no `starred`: keep what the cache knew. */
const keepStar = (incoming: ChatMessage, old?: ChatMessage): ChatMessage =>
  incoming.starred === undefined && old?.starred !== undefined ? { ...incoming, starred: old.starred } : incoming;

/** Insert or replace a message in the cached pages (newest page is pages[0]). */
export function upsertMessage(data: Pages | undefined, msg: ChatMessage): Pages | undefined {
  if (!data) return data;
  let found = false;
  const pages = data.pages.map((p) => {
    const i = p.messages.findIndex(
      (m) => m.id === msg.id || (!!msg.clientId && m.clientId === msg.clientId && (m.pending || m.failed)),
    );
    if (i === -1) return p;
    found = true;
    const next = p.messages.slice();
    next[i] = keepStar(msg, p.messages[i]);
    return { ...p, messages: next };
  });
  if (found) return { ...data, pages };
  // A reply lives in its thread, never in the timeline (see applyThreadUpdate).
  if (msg.threadRoot) return data;
  const [first, ...rest] = pages;
  const merged = [...(first?.messages ?? []), msg].sort((a, b) => orderOf(a) - orderOf(b));
  return { ...data, pages: [{ ...(first ?? { nextBefore: null }), messages: merged }, ...rest] };
}

/**
 * A thread moved: replace its root wherever it is cached and bring it to the
 * newest page, so the conversation shows it at the bottom — the same order the
 * server's timeline gives. A root that is not loaded (older than every cached
 * page) is added too: it has just become the newest thing in the channel.
 */
export function applyThreadUpdate(data: Pages | undefined, root: ChatMessage): Pages | undefined {
  if (!data) return data;
  const moved = keepStar(root, data.pages.flatMap((p) => p.messages).find((m) => m.id === root.id));
  const pages = data.pages.map((p) => ({ ...p, messages: p.messages.filter((m) => m.id !== root.id) }));
  const [first, ...rest] = pages;
  const merged = [...(first?.messages ?? []), moved].sort((a, b) => orderOf(a) - orderOf(b));
  return { ...data, pages: [{ ...(first ?? { nextBefore: null }), messages: merged }, ...rest] };
}

export interface ThreadData {
  root: ChatMessage;
  replies: ChatMessage[];
  nextAfter: number | null;
}

/** Insert or replace a reply in a cached thread, in seq order. */
export function upsertReply(data: ThreadData | undefined, msg: ChatMessage): ThreadData | undefined {
  if (!data) return data;
  const i = data.replies.findIndex(
    (m) => m.id === msg.id || (!!msg.clientId && m.clientId === msg.clientId && (m.pending || m.failed)),
  );
  const replies = i === -1 ? [...data.replies, msg] : data.replies.map((m, j) => (j === i ? keepStar(msg, m) : m));
  replies.sort((a, b) => (a.pending ? Infinity : a.seq) - (b.pending ? Infinity : b.seq));
  return { ...data, replies };
}

/** One thread. The live stream keeps it current while it is open. */
export function useThread(rootId: string | null) {
  return useQuery({
    queryKey: chatKeys.thread(rootId ?? 'none'),
    queryFn: () => apiClient.get<ThreadData>(`/chat/messages/${rootId}/thread`),
    enabled: !!rootId,
    staleTime: Infinity,
  });
}

export interface SendVars {
  text: string;
  clientId: string;
  mentions?: string[];
  mentionTeams?: string[];
  mentionAll?: boolean;
  orderIds?: string[];
  files?: File[];
  /** Reply in this thread. */
  threadRoot?: string;
  /** Quote this message (same conversation only — the API refuses others). */
  quoteId?: string;
}

/** Files already in storage for one message (by its clientId), so a retry sends the same keys. */
const uploadedFor = new Map<string, { files: File[]; keys: string[] }>();

/**
 * Send a message. Files go straight from the browser to private storage first
 * (uploadDirect), then the message is ordinary JSON carrying their keys: the
 * website's /api proxy refuses any request body over ~4.5 MB, which two phone
 * videos used to hit ("Request Entity Too Large").
 */
export function useSendMessage(channelId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: SendVars): Promise<{ message: ChatMessage; thread?: ChatMessage | null }> => {
      const url = `/chat/channels/${channelId}/messages`;
      const { files, ...json } = vars;
      if (!files?.length) return apiClient.post<{ message: ChatMessage; thread?: ChatMessage | null }>(url, json);
      const prev = uploadedFor.get(vars.clientId);
      const same = !!prev && prev.files.length === files.length && prev.files.every((f, i) => f === files[i]);
      const uploads = same && prev ? prev.keys : await uploadDirect(`/chat/channels/${channelId}/uploads`, files);
      uploadedFor.set(vars.clientId, { files, keys: uploads });
      const res = await apiClient.post<{ message: ChatMessage; thread?: ChatMessage | null }>(url, { ...json, uploads });
      uploadedFor.delete(vars.clientId);
      return res;
    },
    onSuccess: (res) => {
      if (!channelId) return;
      if (res.message.threadRoot) {
        qc.setQueryData<ThreadData>(chatKeys.thread(res.message.threadRoot), (d) => upsertReply(d, res.message));
        if (res.thread) qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) => applyThreadUpdate(d, res.thread!));
      } else {
        qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) => upsertMessage(d, res.message));
      }
      // A shared file belongs in the Files tab straight away.
      if (res.message.attachments.length) qc.invalidateQueries({ queryKey: chatKeys.files(channelId) });
    },
  });
}

/**
 * Put a changed message (and, when it was a thread's newest reply, its thread
 * root) back into every cache that holds it — IN PLACE.
 *
 * Not applyThreadUpdate: that moves a thread to the bottom of the conversation,
 * which is right when someone replies and wrong when someone fixes a typo. The
 * server leaves the thread's position alone on an edit or delete, and so does this.
 */
export function applyMessageChange(
  qc: ReturnType<typeof useQueryClient>,
  channelId: string,
  msg: ChatMessage,
  thread?: ChatMessage | null,
) {
  const replace = (list: ChatMessage[], m: ChatMessage) => list.map((x) => (x.id === m.id ? keepStar(m, x) : x));
  const inPages = (m: ChatMessage) =>
    qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) =>
      d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: replace(p.messages, m) })) } : d,
    );
  // A message is cached as a thread's root (when that thread is open) or as a reply in one.
  const inThreads = (m: ChatMessage) =>
    qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
      d ? { ...d, root: d.root.id === m.id ? keepStar(m, d.root) : d.root, replies: replace(d.replies, m) } : d,
    );

  if (!msg.threadRoot) inPages(msg);
  inThreads(msg);
  if (thread) {
    inPages(thread);
    inThreads(thread);
  }
}

/** Edit your own message's text, within the window the server allows. */
export function useEditMessage(channelId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      apiClient.patch<{ message: ChatMessage; thread?: ChatMessage | null }>(`/chat/messages/${id}`, { text }),
    onSuccess: (res) => {
      if (channelId) applyMessageChange(qc, channelId, res.message, res.thread);
    },
  });
}

/**
 * Delete your own message, within the window the server allows.
 *
 * Refetches rather than patching the cache: what a deleted message looks like
 * depends on who is reading (an admin still sees its words, nobody else does),
 * and only the server knows that. A delete is rare enough that a refetch costs
 * nothing anyone will notice.
 */
export function useDeleteMessage(channelId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: boolean; messageId: string; thread?: ChatMessage | null }>(`/chat/messages/${id}`),
    onSuccess: () => {
      if (!channelId) return;
      qc.invalidateQueries({ queryKey: chatKeys.messages(channelId) });
      qc.invalidateQueries({ queryKey: [...chatKeys.all, 'thread'] });
      qc.invalidateQueries({ queryKey: chatKeys.files(channelId) });
    },
  });
}

// ── reactions ────────────────────────────────────────────────────────────────

/**
 * `reactions` with `userId`'s `emoji` put on (`on`) or taken off — the same
 * rule the server applies, so the tap shows at once and the server's answer
 * normally changes nothing. Pure, for the optimistic update and its tests.
 */
export function withReaction(reactions: ChatReaction[] = [], emoji: string, userId: string, on: boolean): ChatReaction[] {
  const existing = reactions.find((r) => r.emoji === emoji);
  if (on) {
    if (existing?.userIds.includes(userId)) return reactions;
    if (!existing) return [...reactions, { emoji, count: 1, userIds: [userId] }];
    return reactions.map((r) => (r === existing ? { ...r, count: r.count + 1, userIds: [...r.userIds, userId] } : r));
  }
  if (!existing?.userIds.includes(userId)) return reactions;
  return reactions
    .map((r) => (r === existing ? { ...r, count: r.count - 1, userIds: r.userIds.filter((id) => id !== userId) } : r))
    .filter((r) => r.count > 0);
}

/** Put a message's reactions into every cache that holds it (timeline and threads). */
export function applyReactions(
  qc: ReturnType<typeof useQueryClient>,
  channelId: string,
  messageId: string,
  reactions: ChatReaction[],
) {
  const set = (m: ChatMessage) => (m.id === messageId ? { ...m, reactions } : m);
  qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
  qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
    d ? { ...d, root: set(d.root), replies: d.replies.map(set) } : d,
  );
}

/**
 * Put your emoji on a message, or take it off. Shown at once (a reaction is
 * cheap and undoable, unlike anything to do with money), then replaced by what
 * the server stored. On failure the caches are refetched rather than rolled
 * back by hand: someone else's reaction may have arrived in the meantime.
 */
export function useReactToMessage(channelId: string | null, meId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ message, emoji, on }: { message: ChatMessage; emoji: string; on: boolean }) =>
      apiClient.post<{ messageId: string; reactions: ChatReaction[] }>(`/chat/messages/${message.id}/reactions`, { emoji, on }),
    onMutate: ({ message, emoji, on }) => {
      if (channelId) applyReactions(qc, channelId, message.id, withReaction(message.reactions, emoji, meId, on));
    },
    onSuccess: (res) => {
      if (channelId) applyReactions(qc, channelId, res.messageId, res.reactions);
    },
    onError: () => {
      if (!channelId) return;
      qc.invalidateQueries({ queryKey: chatKeys.messages(channelId) });
      qc.invalidateQueries({ queryKey: [...chatKeys.all, 'thread'] });
    },
  });
}

// ── polls ────────────────────────────────────────────────────────────────────

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 12;
export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 100;

/**
 * `poll` with `userId`'s whole choice set to `optionIds` — the rule the server
 * applies, so a tap shows at once and the server's answer normally changes
 * nothing. Pure, for the optimistic update and its tests.
 */
export function withVote(poll: ChatPoll, userId: string, optionIds: string[]): ChatPoll {
  const chosen = new Set(optionIds);
  const options = poll.options.map((o) => {
    const others = o.userIds.filter((id) => id !== userId);
    const userIds = chosen.has(o.id) ? [...others, userId] : others;
    return { ...o, userIds, count: userIds.length };
  });
  const voterCount = new Set(options.flatMap((o) => o.userIds)).size;
  return { ...poll, options, voterCount };
}

/** What `userId` has chosen on a poll. */
export const myVotes = (poll: ChatPoll, userId: string): string[] =>
  poll.options.filter((o) => o.userIds.includes(userId)).map((o) => o.id);

/**
 * My choice after tapping `optionId`: a single-answer poll moves my vote (or
 * takes it back when I tap my own answer); a multi-answer poll toggles it.
 */
export function nextVotes(poll: ChatPoll, userId: string, optionId: string): string[] {
  const mine = myVotes(poll, userId);
  if (mine.includes(optionId)) return mine.filter((id) => id !== optionId);
  return poll.multiple ? [...mine, optionId] : [optionId];
}

/** Put a poll's tally into every cache that holds the message (timeline and threads). */
export function applyPoll(qc: ReturnType<typeof useQueryClient>, channelId: string, messageId: string, poll: ChatPoll) {
  const set = (m: ChatMessage) => (m.id === messageId ? { ...m, poll } : m);
  qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
  qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
    d ? { ...d, root: set(d.root), replies: d.replies.map(set) } : d,
  );
}

/**
 * Vote on a poll: the request says what my choice should BE, so a double tap
 * or a retry lands in the same state. Shown at once (like a reaction — no
 * money involved), then replaced by the server's tally; on failure the caches
 * are refetched rather than rolled back by hand.
 */
export function useVotePoll(channelId: string | null, meId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ message, optionIds }: { message: ChatMessage; optionIds: string[] }) =>
      apiClient.put<{ messageId: string; poll: ChatPoll }>(`/chat/messages/${message.id}/vote`, { optionIds }),
    onMutate: ({ message, optionIds }) => {
      if (channelId && message.poll) applyPoll(qc, channelId, message.id, withVote(message.poll, meId, optionIds));
    },
    onSuccess: (res) => {
      if (channelId) applyPoll(qc, channelId, res.messageId, res.poll);
    },
    onError: () => {
      if (!channelId) return;
      qc.invalidateQueries({ queryKey: chatKeys.messages(channelId) });
      qc.invalidateQueries({ queryKey: [...chatKeys.all, 'thread'] });
    },
  });
}

export interface CreatePollVars {
  question: string;
  options: string[];
  multiple: boolean;
  clientId: string;
}

/** Send a poll. Same clientId on a retry = the same poll (the server makes it one). */
export function useCreatePoll(channelId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: CreatePollVars) =>
      apiClient.post<{ message: ChatMessage }>(`/chat/channels/${channelId}/polls`, vars),
    onSuccess: (res) => {
      if (channelId) qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) => upsertMessage(d, res.message));
    },
  });
}

/** Everything shared in one channel, newest first. */
export function useChannelFiles(channelId: string | null, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: chatKeys.files(channelId ?? 'none'),
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '30' });
      if (pageParam) q.set('before', String(pageParam));
      return apiClient.get<{ files: ChatFile[]; nextBefore: string | null }>(
        `/chat/channels/${channelId}/files?${q}`,
      );
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!channelId && enabled,
    staleTime: 30_000,
  });
}

/** Recent paid orders, for attaching one to a message. */
export function useRecentOrders(enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.recentOrders(),
    queryFn: async () => (await apiClient.get<{ orders: RecentOrder[] }>('/chat/orders/recent')).orders ?? [],
    enabled,
    staleTime: 60_000,
  });
}

/**
 * Mark one tab of a channel read up to `seq`. Chat and Order updates are read
 * separately. A tab is read up to its newest message, so its badge clears at
 * once; the next channel poll brings the server's exact counts.
 */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, seq, part }: { channelId: string; seq: number; part: ReadPart }) =>
      apiClient.post(`/chat/channels/${channelId}/read`, { seq, part }, { background: true }),
    onMutate: ({ channelId, seq, part }) => {
      qc.setQueryData<ChatChannel[]>(chatKeys.channels(), (list) =>
        list?.map((c) => {
          if (c.id !== channelId) return c;
          const next = part === 'updates'
            ? { ...c, lastReadUpdatesSeq: Math.max(seq, readUpdatesSeqOf(c)), unreadUpdates: 0 }
            : { ...c, lastReadSeq: Math.max(seq, c.lastReadSeq), unreadChat: 0 };
          const unread = unreadChatOf(next) + unreadUpdatesOf(next);
          // The mention count is per channel, not per tab: exact on the next poll.
          return { ...next, unread, unreadMentions: unread === 0 ? 0 : Math.min(c.unreadMentions ?? 0, unread) };
        }),
      );
    },
  });
}

/**
 * "Mark as unread" from a message, for me. Not optimistic about the counts
 * (the server knows what lies past that message); the read position it sends
 * back goes into the cache at once, and the channel list refetches the numbers.
 */
export function useMarkUnread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) =>
      apiClient.post<{ channelId: string; part: ReadPart; lastReadSeq: number; lastReadUpdatesSeq: number }>(
        `/chat/messages/${messageId}/unread`,
        {},
      ),
    onSuccess: (res) => {
      qc.setQueryData<ChatChannel[]>(chatKeys.channels(), (list) =>
        list?.map((c) => (c.id === res.channelId
          ? { ...c, lastReadSeq: res.lastReadSeq, lastReadUpdatesSeq: res.lastReadUpdatesSeq }
          : c)),
      );
      qc.invalidateQueries({ queryKey: chatKeys.channels() });
    },
  });
}

// ── stars ────────────────────────────────────────────────────────────────────

/** Set `starred` on a message wherever it is cached: timeline, threads, search. */
function applyStar(qc: ReturnType<typeof useQueryClient>, messageId: string, starred: boolean) {
  const set = <T extends ChatMessage>(m: T): T => (m.id === messageId ? { ...m, starred } : m);
  qc.setQueriesData<Pages>({ queryKey: [...chatKeys.all, 'messages'] }, (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
  qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
    d ? { ...d, root: set(d.root), replies: d.replies.map(set) } : d,
  );
  qc.setQueriesData<InfiniteData<SearchPage, string>>({ queryKey: [...chatKeys.all, 'search'] }, (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
}

/**
 * Star a message for me, or take the star off. Private and undoable, so it
 * shows at once; the Starred list refetches afterwards.
 */
export function useStarMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      apiClient.put<{ messageId: string; starred: boolean }>(`/chat/messages/${id}/star`, { on }),
    onMutate: ({ id, on }) => applyStar(qc, id, on),
    onError: (_e, { id, on }) => applyStar(qc, id, !on),
    onSettled: () => qc.invalidateQueries({ queryKey: chatKeys.starred() }),
  });
}

/** My starred messages, newest star first. */
export function useStarred(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: chatKeys.starred(),
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '25' });
      if (pageParam) q.set('before', pageParam);
      const res = await apiClient.get<SearchPage>(`/chat/starred?${q}`);
      return { messages: res.messages ?? [], nextBefore: res.nextBefore ?? null };
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

/**
 * Messages that @mention me, my team or @all, newest first, across every
 * conversation I can read. A new message that mentions me arrives over the
 * live stream, which invalidates this list (TeamChat).
 */
export function useMentions(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: chatKeys.mentions(),
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '25' });
      if (pageParam) q.set('before', pageParam);
      const res = await apiClient.get<SearchPage>(`/chat/mentions?${q}`);
      return { messages: res.messages ?? [], nextBefore: res.nextBefore ?? null };
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled,
    staleTime: 30_000,
  });
}

/**
 * Tell the conversation I am typing — at most once every few seconds, however
 * fast the keys go. Fire-and-forget: a lost signal only means no "typing…"
 * line, so errors are swallowed.
 */
export function useTypingSignal(channelId: string, threadRoot: string | null) {
  const last = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - last.current < TYPING_SEND_EVERY_MS) return;
    last.current = now;
    apiClient.post(`/chat/channels/${channelId}/typing`, threadRoot ? { threadRoot } : {}, { background: true }).catch(() => {});
  }, [channelId, threadRoot]);
}

/** One row of the Threads list. `unread`: replies I have not seen (opening the thread clears it). */
export interface MyThread {
  root: ChatMessage;
  channel: string;
  channelName: string;
  channelKind: 'space' | 'dm';
  lastActivityAt: string;
  unread: number;
}

/**
 * Threads I started or replied to, newest activity first. Always refetched
 * when shown (staleTime 0): opening a thread marks it read on the server, and
 * the list should say so the next time it opens.
 */
export function useMyThreads(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: chatKeys.myThreads(),
    queryFn: async ({ pageParam }) => {
      const q = new URLSearchParams({ limit: '25' });
      if (pageParam) q.set('before', pageParam);
      const res = await apiClient.get<{ threads?: MyThread[]; nextBefore?: string | null }>(`/chat/threads?${q}`);
      return { threads: res.threads ?? [], nextBefore: res.nextBefore ?? null };
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled,
    staleTime: 0,
  });
}

/**
 * Forward a message into a conversation I am in. The copy is a normal new
 * message there; the target's timeline (if loaded) and the channel list refresh.
 */
export function useForwardMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, channelId, clientId }: { id: string; channelId: string; clientId: string }) =>
      apiClient.post<{ message: ChatMessage }>(`/chat/messages/${id}/forward`, { channelId, clientId }),
    onSuccess: (res, { channelId }) => {
      qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) => upsertMessage(d, res.message));
      qc.invalidateQueries({ queryKey: chatKeys.channels() });
    },
  });
}

// ── pins ─────────────────────────────────────────────────────────────────────

/** A conversation's pinned messages, newest pin first (at most 20). */
export interface SeenBy { seen: ChatPerson[]; notSeen: ChatPerson[] }

/**
 * Who has read this message and who not yet ("Seen by"). Refreshed live in a
 * direct message (the stream's "seen" event); elsewhere when it is reopened.
 */
export function useSeenBy(channelId: string | null, messageId: string | null) {
  return useQuery({
    queryKey: chatKeys.seen(channelId ?? 'none', messageId ?? 'none'),
    queryFn: async () => {
      const r = await apiClient.get<SeenBy>(`/chat/messages/${messageId}/seen`);
      return { seen: r.seen ?? [], notSeen: r.notSeen ?? [] };
    },
    enabled: !!channelId && !!messageId,
    staleTime: 30_000,
  });
}

export function usePins(channelId: string | null) {
  return useQuery({
    queryKey: chatKeys.pins(channelId ?? 'none'),
    queryFn: async () => (await apiClient.get<{ messages: ChatMessage[] }>(`/chat/channels/${channelId}/pins`)).messages ?? [],
    enabled: !!channelId,
    staleTime: 60_000, // the live stream invalidates it on any pin change
  });
}

/** Set a message's `pinned` wherever the timeline or a thread holds it. */
export function applyPinned(
  qc: ReturnType<typeof useQueryClient>,
  channelId: string,
  messageId: string,
  pinned: ChatMessage['pinned'],
) {
  const set = (m: ChatMessage) => (m.id === messageId ? { ...m, pinned } : m);
  qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
  qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
    d ? { ...d, root: set(d.root), replies: d.replies.map(set) } : d,
  );
  qc.invalidateQueries({ queryKey: chatKeys.pins(channelId) });
}

/** Set a message's link card wherever it is cached (it arrives after the message itself). */
export function applyPreview(
  qc: ReturnType<typeof useQueryClient>,
  channelId: string,
  messageId: string,
  preview: ChatMessage['preview'],
) {
  const set = (m: ChatMessage) => (m.id === messageId ? { ...m, preview } : m);
  qc.setQueryData<Pages>(chatKeys.messages(channelId), (d) =>
    d ? { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(set) })) } : d,
  );
  qc.setQueriesData<ThreadData>({ queryKey: [...chatKeys.all, 'thread'] }, (d) =>
    d ? { ...d, root: set(d.root), replies: d.replies.map(set) } : d,
  );
}

/** Pin or unpin a message for everyone in the conversation. Not optimistic: the server says who pinned it. */
export function usePinMessage(channelId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) =>
      apiClient.put<{ messageId: string; pinned: ChatMessage['pinned'] }>(`/chat/messages/${id}/pin`, { on }),
    onSuccess: (res) => { if (channelId) applyPinned(qc, channelId, res.messageId, res.pinned); },
  });
}

/** Set my notification setting for one conversation. Shown at once; the server's answer confirms it. */
export function useSetNotify() {
  const qc = useQueryClient();
  const put = (channelId: string, notify: NotifyLevel) =>
    qc.setQueryData<ChatChannel[]>(chatKeys.channels(), (list) => list?.map((c) => (c.id === channelId ? { ...c, notify } : c)));
  return useMutation({
    mutationFn: ({ channelId, notify }: { channelId: string; notify: NotifyLevel }) =>
      apiClient.put<{ channelId: string; notify: NotifyLevel }>(`/chat/channels/${channelId}/notify`, { notify }),
    onMutate: ({ channelId, notify }) => put(channelId, notify),
    // The mention count only exists for "@mentions only" — fetch the real numbers.
    onSettled: () => qc.invalidateQueries({ queryKey: chatKeys.channels() }),
  });
}

/** Save (or with null, remove) a conversation's standing Meet link. */
export function useSetMeet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, url }: { channelId: string; url: string | null }) =>
      apiClient.put<{ channelId: string; meetUrl: string | null }>(`/chat/channels/${channelId}/meet`, { url }),
    onSuccess: (res) => {
      qc.setQueryData<ChatChannel[]>(chatKeys.channels(), (list) =>
        list?.map((c) => (c.id === res.channelId ? { ...c, meetUrl: res.meetUrl } : c)));
    },
  });
}

export function useCreateSpace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; description?: string; memberIds?: string[]; whoJoins?: JoinRule }) =>
      apiClient.post<{ channel: { id: string } }>('/chat/channels', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.channels() }),
  });
}

/** Rename or describe a custom group. */
/** Who may find a group and get in: only people added, anyone who asks and is let in, or anyone. */
export type JoinRule = 'invite' | 'ask' | 'open';

export function useUpdateGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, ...fields }: { channelId: string; name?: string; description?: string; whoPosts?: GroupRule; whoEdits?: GroupRule; whoJoins?: JoinRule }) =>
      apiClient.patch<{ channel: { id: string; name: string; description: string } }>(`/chat/channels/${channelId}`, fields),
    // The server tidies the name ("Team Leads" → "team-leads"), so show what it saved.
    onSuccess: ({ channel }) => {
      qc.setQueryData<ChatChannel[]>(chatKeys.channels(), (list) =>
        list?.map((c) => (c.id === channel.id ? { ...c, name: channel.name, description: channel.description } : c)));
      return Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.channels() }),
        qc.invalidateQueries({ queryKey: chatKeys.members(channel.id) }),
      ]);
    },
  });
}

/** Open (or reuse) a conversation: one person is a DM, several a group conversation (up to 7 others). */
export function useOpenDm() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (who: string | string[]) => {
      const ids = Array.isArray(who) ? who : [who];
      return apiClient.post<{ channel: { id: string } }>('/chat/dm', ids.length === 1 ? { userId: ids[0] } : { userIds: ids });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.channels() }),
  });
}

// ── search ───────────────────────────────────────────────────────────────────
/** A search hit: a message plus the channel it was found in. */
export interface ChatSearchHit extends ChatMessage {
  channel: string;
  channelName: string;
  channelKind: 'space' | 'dm';
}

interface SearchPage {
  messages: ChatSearchHit[];
  nextBefore: string | null;
}

/**
 * Search message text across every channel the signed-in person may see.
 *
 * `enabled` on a two-character minimum rather than debouncing in the caller:
 * a one-letter query matches most of the history, and the server refuses it
 * anyway, so the request is simply not worth making. Pages are keyset on
 * createdAt — chat history only grows, and `skip` over it both slows down and
 * duplicates rows when someone posts mid-scroll.
 */
/** Narrow a search: one person's messages, a span of days (yyyy-mm-dd, both included), only those with a file. */
export interface SearchFilters { from?: string; since?: string; until?: string; files?: boolean }

export function useChatSearch(term: string, channelId?: string | null, filters: SearchFilters = {}) {
  const q = term.trim();
  const narrow = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => [k, String(v)] as [string, string]);
  return useInfiniteQuery({
    queryKey: [...chatKeys.search(q, channelId), Object.fromEntries(narrow)],
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ q, limit: '25' });
      if (channelId) params.set('channelId', channelId);
      narrow.forEach(([k, v]) => params.set(k, v));
      if (pageParam) params.set('before', String(pageParam));
      const res = await apiClient.get<SearchPage>(`/chat/search?${params}`);
      return { messages: res.messages ?? [], nextBefore: res.nextBefore ?? null };
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
}
