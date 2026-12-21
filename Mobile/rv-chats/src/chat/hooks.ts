/**
 * Data hooks for the chat screens: people, chats, a chat's timeline (with
 * "load older"), a thread, sending, reading, reacting.
 *
 * Sending is shown at once (a chat message is not money — the house rule allows
 * it) as `pending: 'sending'`, then replaced by the server's copy matched on
 * `clientId`. The same clientId is reused on "Tap to try again", and the server
 * treats a repeated clientId as the same message — so a retry after a lost
 * reply can never post it twice.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useLiveState } from '../live/LiveContext';
import { playSound } from '../settings/sounds';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { api, errorMessage } from '../api';
import { isMuted, MUTE_CHOICES, muteUntil } from '../lib/mute';
import { showMenu } from '../ui/menu';
import type { Channel, Message, NotifyLevel, Person, Poll, SendInput } from '../api/types';
import type { ReadPart } from '../api/chat';
import { readLocally } from '../lib/readState';
import { newClientId } from '../lib/ids';
import { mergeRefetch, rememberHidden, setPoll, upsert, upsertReply } from '../lib/timeline';
import { withVote } from '../lib/poll';
import { withReaction } from '../lib/reactions';
import { keys, type Timeline } from '../state/keys';
import type { Outgoing } from './Composer';
import { quoteOf } from '../lib/quote';
import { refusalReason } from '../lib/sending';

/** Stable empty lists, so `?? NONE` does not change identity every render. */
export const NO_PEOPLE: Person[] = [];
export const NO_MESSAGES: Message[] = [];

export const usePeople = () => useQuery({ queryKey: keys.people, queryFn: () => api.people(), staleTime: 5 * 60_000 });

export const useChannels = () => useQuery({ queryKey: keys.channels, queryFn: () => api.channels(), staleTime: 15_000 });

/** My calls, newest first, in cursor pages — shared by the Calls tab and its missed-call badge. */
export const useCallHistory = () =>
  useInfiniteQuery({
    queryKey: keys.calls,
    queryFn: ({ pageParam }) => api.callHistory(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    staleTime: 30_000,
  });

export function useChannel(id: string): Channel | undefined {
  return useChannels().data?.find((c) => c.id === id);
}

export function useTimeline(channelId: string) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: keys.timeline(channelId),
    queryFn: async (): Promise<Timeline> => {
      const page = await api.messages(channelId);
      // Keep older pages already on screen, and anything still sending (or failed).
      return mergeRefetch(qc.getQueryData<Timeline>(keys.timeline(channelId)), page);
    },
  });
  // The older page being fetched right now (one at a time); others wait on it.
  const loadingOlder = useRef<Promise<void> | null>(null);
  const loadOlder = useCallback((): Promise<void> => {
    if (loadingOlder.current) return loadingOlder.current;
    const t = qc.getQueryData<Timeline>(keys.timeline(channelId));
    if (!t?.nextBefore) return Promise.resolve();
    const before = t.nextBefore;
    const run = (async () => {
      try {
        const page = await api.messages(channelId, before);
        qc.setQueryData<Timeline>(keys.timeline(channelId), (cur) =>
          cur ? { messages: page.messages.reduce(upsert, cur.messages), nextBefore: page.nextBefore } : cur,
        );
      } finally {
        loadingOlder.current = null;
      }
    })();
    loadingOlder.current = run;
    return run;
  }, [qc, channelId]);
  /**
   * Load older pages until the message with this seq is in the cache (tap a
   * quote whose original is far up). Bounded: at most MAX_JUMP_PAGES pages,
   * so a very old quote cannot pull the whole history onto a cheap phone.
   */
  const loadOlderUntil = useCallback(
    async (seq: number) => {
      for (let i = 0; i < MAX_JUMP_PAGES; i += 1) {
        const t = qc.getQueryData<Timeline>(keys.timeline(channelId));
        if (!t?.nextBefore) return;
        const oldest = t.messages.reduce((n, m) => (m.pending ? n : Math.min(n, m.seq)), Number.MAX_SAFE_INTEGER);
        if (oldest <= seq) return;
        // A page already on its way counts as a step (it used to give up here and say "too far back").
        await loadOlder();
      }
    },
    [qc, channelId, loadOlder],
  );
  return { ...q, loadOlder, loadOlderUntil };
}

/** Tap-a-quote jumps load at most this many older pages (40 messages each). */
export const MAX_JUMP_PAGES = 10;

export const useThread = (rootId: string) => useQuery({ queryKey: keys.thread(rootId), queryFn: () => api.thread(rootId) });

/**
 * What each unsent message needs to be sent again, by clientId. Kept for the
 * life of the app (not per screen), so "Tap to try again" still works after
 * leaving the chat and coming back.
 */
const inputs = new Map<string, SendInput>();

/** Local files of messages still sending or waiting for "Tap to try again" (Clear cache keeps them). */
export const unsentFileUris = (): string[] => [...inputs.values()].flatMap((i) => (i.files ?? []).map((f) => f.uri));

/** Shown at once, replaced by the server's copy; failures stay with "Tap to try again". */
export function useSend(channelId: string, me: Person | null, threadRoot: string | null = null) {
  const qc = useQueryClient();

  const put = useCallback(
    (m: Message) => {
      if (threadRoot) {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(threadRoot), (t) => (t ? { ...t, replies: upsertReply(t.replies, m) } : t));
      } else {
        qc.setQueryData<Timeline>(keys.timeline(channelId), (t) => (t ? { ...t, messages: upsert(t.messages, m) } : t));
      }
    },
    [qc, channelId, threadRoot],
  );

  const deliver = useCallback(
    async (draft: Message, input: SendInput) => {
      put({ ...draft, pending: 'sending' });
      try {
        const { message, thread } = await api.send(channelId, input);
        put(message);
        playSound('sent');
        if (thread) qc.setQueryData<Timeline>(keys.timeline(channelId), (t) => (t ? { ...t, messages: upsert(t.messages, thread) } : t));
        void qc.invalidateQueries({ queryKey: keys.channels });
        inputs.delete(input.clientId);
      } catch (err) {
        put({ ...draft, pending: 'failed', failReason: refusalReason(err) ?? undefined });
      }
    },
    [put, qc, channelId],
  );

  const send = useCallback(
    (out: Outgoing) => {
      const clientId = newClientId();
      const input: SendInput = { text: out.text, clientId, mentions: out.mentions, threadRoot, quoteId: out.quote?.id ?? null, files: out.files };
      inputs.set(clientId, input);
      const draft: Message = {
        id: `local-${clientId}`, channelId, seq: 0, kind: 'user', text: out.text, deleted: false, sender: me, clientId,
        // The photo itself shows while it is being sent, from this phone's own copy.
        attachments: out.files.map((f) => ({ url: f.uri, kind: f.mime.startsWith('image/') ? 'image' : 'file', name: f.name, mime: f.mime, size: f.size ?? 0 })),
        mentions: out.mentions, mentionTeams: [], mentionAll: false, quote: out.quote ? quoteOf(out.quote) : null, forwarded: null, reactions: [], pinned: null,
        createdAt: new Date().toISOString(), edited: false, editableUntil: null, threadRoot, activitySeq: null, replyCount: 0, lastReply: null,
      };
      void deliver(draft, input);
    },
    [channelId, me, threadRoot, deliver],
  );

  const retry = useCallback(
    (m: Message) => {
      const input = m.clientId ? inputs.get(m.clientId) : undefined;
      if (input) void deliver(m, input);
    },
    [deliver],
  );

  /** Take a message that could not be sent off the screen for good. */
  const discard = useCallback(
    (m: Message) => {
      if (!m.pending) return;
      if (m.clientId) inputs.delete(m.clientId);
      const without = (list: Message[]) => list.filter((x) => x.id !== m.id);
      if (threadRoot) {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(threadRoot), (t) => (t ? { ...t, replies: without(t.replies) } : t));
      } else {
        qc.setQueryData<Timeline>(keys.timeline(channelId), (t) => (t ? { ...t, messages: without(t.messages) } : t));
      }
    },
    [qc, channelId, threadRoot],
  );

  // Back online (the live feed reconnected): resend what failed, like WhatsApp.
  // Safe to repeat — the server treats the same clientId as the same message.
  const live = useLiveState();
  useEffect(() => {
    if (live !== 'live') return;
    const list = threadRoot
      ? qc.getQueryData<{ root: Message; replies: Message[] }>(keys.thread(threadRoot))?.replies
      : qc.getQueryData<Timeline>(keys.timeline(channelId))?.messages;
    // Not the ones the server refused: the same answer would come back every time.
    for (const m of list ?? []) if (m.pending === 'failed' && !m.failReason) retry(m);
  }, [live, qc, channelId, threadRoot, retry]);

  return { send, retry, discard };
}

/**
 * Marks the chat read up to the newest message on screen — once per new
 * message, not per render — and clears its badge in the list straight away.
 */
export function useMarkRead(channelId: string, newestSeq: number | null, looking = true, part: ReadPart = 'chat') {
  const qc = useQueryClient();
  const sent = useRef(0);
  useEffect(() => {
    // Only while the person can actually see the chat (not under a thread, a call or another screen).
    if (!looking || !newestSeq || newestSeq <= sent.current) return;
    sent.current = newestSeq;
    qc.setQueryData<Channel[]>(keys.channels, (list) => list?.map((c) => (c.id === channelId ? readLocally(c, newestSeq, part) : c)));
    api.markRead(channelId, newestSeq, part).catch(() => {
      sent.current = 0; // try again on the next message or visit
    });
  }, [qc, channelId, newestSeq, looking, part]);
}


/**
 * React: drawn at once (a reaction is not money), then the live stream brings
 * everyone's list. Refused (offline, 20 different emoji already): say so and
 * re-read, rather than leave a reaction on screen that nobody else sees.
 */
export function useReact(meId: string) {
  const qc = useQueryClient();
  return useCallback(
    (m: Message, emoji: string, on: boolean) => {
      const flip = (x: Message) => (x.id === m.id ? { ...x, reactions: withReaction(x.reactions, meId, emoji, on) } : x);
      qc.setQueryData<Timeline>(keys.timeline(m.channelId), (t) => (t ? { ...t, messages: t.messages.map(flip) } : t));
      const root = m.threadRoot ?? m.id;
      qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(root), (t) => (t ? { root: flip(t.root), replies: t.replies.map(flip) } : t));
      api.react(m.id, emoji, on).catch((e) => {
        Alert.alert(on ? 'Reaction not added' : 'Reaction not removed', errorMessage(e));
        void qc.invalidateQueries({ queryKey: keys.timeline(m.channelId) });
        void qc.invalidateQueries({ queryKey: keys.thread(root) });
      });
    },
    [qc, meId],
  );
}

/** Change one chat's notifications. A preference, not money: shown at once, put back if refused. */
export function useSetNotify() {
  const qc = useQueryClient();
  return useCallback(
    (c: Pick<Channel, 'id' | 'notify'>, notify: NotifyLevel) => {
      const put = (n: NotifyLevel) => qc.setQueryData<Channel[]>(keys.channels, (l) => l?.map((x) => (x.id === c.id ? { ...x, notify: n, mutedUntil: null } : x)));
      put(notify);
      api.setNotify(c.id, notify).catch((e) => {
        put(c.notify);
        Alert.alert('Not changed', errorMessage(e));
      });
    },
    [qc],
  );
}

/**
 * "Mute notifications": asks for how long, or un-mutes. Shown at once, put back
 * if refused. After un-muting the list is re-read, because an earlier choice
 * ("@ only") applies again and only the server knows it.
 */
export function useMute() {
  const qc = useQueryClient();
  const setNotify = useSetNotify();
  return useCallback(
    (c: Pick<Channel, 'id' | 'notify' | 'mutedUntil'>) => {
      const put = (x: Partial<Channel>) => qc.setQueryData<Channel[]>(keys.channels, (l) => l?.map((y) => (y.id === c.id ? { ...y, ...x } : y)));
      const until = (at: string | null) => {
        put(at ? { notify: 'off', mutedUntil: at } : { notify: 'all', mutedUntil: null });
        api.mute(c.id, at)
          .then(() => (at ? undefined : qc.invalidateQueries({ queryKey: keys.channels })))
          .catch((e) => {
            put({ notify: c.notify, mutedUntil: c.mutedUntil ?? null });
            Alert.alert(at ? 'Not muted' : 'Not unmuted', errorMessage(e));
          });
      };
      if (isMuted(c)) {
        if (c.mutedUntil) until(null);
        else setNotify(c, 'all');
        return;
      }
      showMenu(MUTE_CHOICES.map((m) => ({
        label: m.hours === null ? 'Mute always' : `Mute for ${m.label}`,
        run: () => (m.hours === null ? setNotify(c, 'off') : until(muteUntil(m.hours))),
      })));
    },
    [qc, setNotify],
  );
}

/** "Delete for me": gone from this phone's lists once the server has it (nothing comes back on the live stream). */
export function useHide() {
  const qc = useQueryClient();
  return useCallback(
    async (list: Message[]) => {
      const results = await Promise.allSettled(list.map((m) => api.hide(m.id)));
      const gone = new Set(list.filter((_, i) => results[i].status === 'fulfilled').map((m) => m.id));
      rememberHidden(gone);
      const keep = (m: Message) => !gone.has(m.id);
      for (const channelId of new Set(list.map((m) => m.channelId))) {
        qc.setQueryData<Timeline>(keys.timeline(channelId), (t) => (t ? { ...t, messages: t.messages.filter(keep) } : t));
        void qc.invalidateQueries({ queryKey: keys.pins(channelId) });
        void qc.invalidateQueries({ queryKey: keys.files(channelId) });
      }
      for (const root of new Set(list.flatMap((m) => (m.threadRoot ? [m.threadRoot] : [])))) {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(root), (t) => (t ? { ...t, replies: t.replies.filter(keep) } : t));
      }
      for (const key of [keys.channels, keys.starred, keys.mentions]) void qc.invalidateQueries({ queryKey: key });
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) Alert.alert(gone.size ? `${list.length - gone.size} not deleted` : 'Not deleted', errorMessage(failed.reason));
    },
    [qc],
  );
}

/** Put a poll's tally into every cache that holds the message (its chat, its thread). */
function putPoll(qc: ReturnType<typeof useQueryClient>, m: Message, poll: Poll) {
  qc.setQueryData<Timeline>(keys.timeline(m.channelId), (t) => (t ? { ...t, messages: setPoll(t.messages, m.id, poll) } : t));
  if (m.threadRoot) {
    const root = m.threadRoot;
    qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(root), (t) => (t ? { ...t, replies: setPoll(t.replies, m.id, poll) } : t));
  }
  qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(m.id), (t) => (t ? { ...t, root: { ...t.root, poll } } : t));
}

/**
 * Vote on a poll: shown at once (a vote is not money), then replaced by the
 * server's tally. The request says what my whole choice should BE, so a
 * double tap or a retry lands in the same state. On failure the chat is
 * re-read rather than rolled back by hand — someone else may have voted.
 */
export function useVote(meId: string) {
  const qc = useQueryClient();
  // Quick taps send several votes; only the newest reply may set the tally
  // (an older reply arriving last used to put back the earlier choice).
  const latest = useRef(new Map<string, number>());
  return useCallback(
    (m: Message, optionIds: string[]) => {
      if (!m.poll) return;
      const n = (latest.current.get(m.id) ?? 0) + 1;
      latest.current.set(m.id, n);
      putPoll(qc, m, withVote(m.poll, meId, optionIds));
      api.vote(m.id, optionIds)
        .then((res) => {
          if (latest.current.get(m.id) === n) putPoll(qc, m, res.poll);
        })
        .catch(() => {
          void qc.invalidateQueries({ queryKey: keys.timeline(m.channelId) });
          if (m.threadRoot) void qc.invalidateQueries({ queryKey: keys.thread(m.threadRoot) });
        });
    },
    [qc, meId],
  );
}

/** Send a poll. The caller keeps one clientId per poll, so "Send" after a lost reply is the same poll. */
export function useCreatePoll(channelId: string) {
  const qc = useQueryClient();
  return useCallback(
    async (input: { question: string; options: string[]; multiple: boolean; clientId: string }) => {
      const { message } = await api.createPoll(channelId, input);
      qc.setQueryData<Timeline>(keys.timeline(channelId), (t) => (t ? { ...t, messages: upsert(t.messages, message) } : t));
      void qc.invalidateQueries({ queryKey: keys.channels });
      return message;
    },
    [qc, channelId],
  );
}
