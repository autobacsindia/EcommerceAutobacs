/**
 * Live chat while the app is open: one stream (GET /chat/stream) feeding the
 * React Query caches, so a message typed on the RV web panel appears here in
 * about a second, and the other way round.
 *
 * - Only while the app is in the foreground. In the background the stream is
 *   closed and phone notifications take over (server: chatPhonePush.js) —
 *   except during a call, whose setup messages only travel on this stream.
 * - `call.*` events go to the call controller (live/callEvents.ts).
 * - After every (re)connect the chats list, every open chat, and the mentions,
 *   starred, threads and pinned lists are re-read,
 *   so nothing said while the phone was away or offline is missed.
 * - A 401 means the access token expired: one call through the normal client
 *   refreshes it (or signs out), then the stream reopens.
 * - Reconnects back off 1 → 30 s with jitter; a 503 ("chat is busy") waits 30 s.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, API_URL, http } from '../api';
import type { Channel, ChatEvent, Message, Person } from '../api/types';
import { mentionsMe } from '../lib/mentions';
import { applySeen, applyToThread, applyToTimeline, bumpChannel } from '../lib/timeline';
import { getOpenView, keys, type Timeline } from '../state/keys';
import { afterDrop, backoffMs, openStream, type StreamHandle } from './sse';
import { callKeepAlive, emitCallEvent, emitStreamConnect, emitStreamDrop, isCallEvent, onKeepAliveChange } from './callEvents';
import { clearTyping, noteTyping } from './typing';

export type LiveState = 'connecting' | 'live' | 'offline';

/** Apply one event to every cache it touches. Exported for tests. */
export function applyEvent(qc: QueryClient, ev: ChatEvent, meId: string): void {
  switch (ev.type) {
    case 'message': {
      const m = ev.message;
      const myTeam = qc.getQueryData<Person[]>(keys.people)?.find((p) => p.id === meId)?.team ?? null;
      if (m.sender) clearTyping(m.channelId, m.sender.id);
      qc.setQueryData<Timeline>(keys.timeline(ev.channelId), (t) => (t ? { ...t, messages: applyToTimeline(t.messages, ev) } : t));
      if (m.threadRoot) {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(m.threadRoot), (t) =>
          t ? { root: ev.thread ?? t.root, replies: applyToThread(m.threadRoot!, t.replies, ev) } : t,
        );
      }
      qc.setQueryData<Channel[]>(keys.channels, (list) => (list ? bumpChannel(list, m, meId, getOpenView(), myTeam) : list));
      // Someone @mentioned me (or my team, or everyone): the Mentions tab is out of date.
      if (m.sender?.id !== meId && mentionsMe(m, meId, myTeam)) void qc.invalidateQueries({ queryKey: keys.mentions });
      return;
    }
    case 'message_edited':
    case 'message_deleted':
    case 'message_poll':
    case 'message_reactions': {
      qc.setQueryData<Timeline>(keys.timeline(ev.channelId), (t) => (t ? { ...t, messages: applyToTimeline(t.messages, ev) } : t));
      // A poll that is a thread's root is in that thread's cache too.
      if (ev.type === 'message_poll') {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(ev.messageId), (t) =>
          t ? { ...t, root: { ...t.root, poll: ev.poll } } : t,
        );
      }
      const root = ev.type === 'message_reactions' || ev.type === 'message_poll' ? ev.threadRoot : ev.type === 'message_edited' ? ev.message.threadRoot : ev.thread?.id ?? null;
      if (root) {
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(root), (t) =>
          t ? { root: ev.type !== 'message_reactions' && ev.type !== 'message_poll' && ev.thread ? ev.thread : t.root, replies: applyToThread(root, t.replies, ev) } : t,
        );
      }
      // A changed or deleted message may be in the Mentions list; a deleted one also leaves the pins.
      if (ev.type === 'message_edited' || ev.type === 'message_deleted') void qc.invalidateQueries({ queryKey: keys.mentions });
      if (ev.type === 'message_deleted') {
        void qc.invalidateQueries({ queryKey: keys.channels });
        void qc.invalidateQueries({ queryKey: keys.pins(ev.channelId) });
      }
      // The live copy goes to everyone, so it has no earlier versions: the company admin, who may see them, reads again (as on the web).
      if (ev.type === 'message_edited' && qc.getQueryData<Person[]>(keys.people)?.find((p) => p.id === meId)?.role === 'admin') {
        void qc.invalidateQueries({ queryKey: keys.timeline(ev.channelId) });
        if (ev.message.threadRoot) void qc.invalidateQueries({ queryKey: keys.thread(ev.message.threadRoot) });
      }
      return;
    }
    case 'message_preview':
      qc.setQueryData<Timeline>(keys.timeline(ev.channelId), (t) => (t ? { ...t, messages: applyToTimeline(t.messages, ev) } : t));
      if (ev.threadRoot) {
        const root = ev.threadRoot;
        qc.setQueryData<{ root: Message; replies: Message[] }>(keys.thread(root), (t) => (t ? { ...t, replies: applyToThread(root, t.replies, ev) } : t));
      }
      return;
    case 'message_pinned':
      void qc.invalidateQueries({ queryKey: keys.pins(ev.channelId) });
      void qc.invalidateQueries({ queryKey: keys.timeline(ev.channelId) });
      return;
    case 'typing':
      if (ev.userId !== meId) noteTyping(ev.channelId, ev.threadRoot ?? null, ev.userId, ev.name);
      return;
    case 'channel':
      // A chat was created, renamed, archived or had members change.
      void qc.invalidateQueries({ queryKey: keys.channels });
      void qc.invalidateQueries({ queryKey: keys.members(ev.channelId) });
      void qc.invalidateQueries({ queryKey: keys.groupSettings(ev.channelId) });
      return;
    case 'status':
      void qc.invalidateQueries({ queryKey: keys.people });
      return;
    case 'seen': {
      // The ✓✓ on my messages. A group needs everyone's position: refetch the list.
      const list = qc.getQueryData<Channel[]>(keys.channels);
      if (!list) return;
      const next = applySeen(list, ev, meId);
      if (next === null) void qc.invalidateQueries({ queryKey: keys.channels });
      else if (next !== list) qc.setQueryData<Channel[]>(keys.channels, next);
      return;
    }
    default:
  }
}

/** Read again what may have changed while the feed was down (only what is on screen is fetched now). */
export function catchUp(qc: QueryClient): void {
  for (const queryKey of [keys.channels, ['timeline'], ['thread'], ['pins'], keys.mentions, keys.starred, keys.threads]) {
    void qc.invalidateQueries({ queryKey });
  }
}

export function useChatLive(meId: string | null): LiveState {
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>('connecting');

  useEffect(() => {
    if (!meId) return undefined;
    const me = meId;
    let handle: StreamHandle | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let active = AppState.currentState === 'active' || callKeepAlive();
    let stopped = false;

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(connect, ms);
    };

    async function connect() {
      timer = null;
      if (stopped || !active) return;
      setState('connecting');
      let headers: Record<string, string>;
      try {
        headers = await http.authHeader();
      } catch {
        schedule(backoffMs(attempt++));
        return;
      }
      if (stopped || !active) return;
      let opened = false;
      handle = openStream(
        `${API_URL}/chat/stream`,
        headers,
        (raw) => {
          const ev = raw as ChatEvent;
          if (ev?.type === 'connected') {
            opened = true;
            attempt = 0;
            setState('live');
            catchUp(qc);
            emitStreamConnect();
            return;
          }
          if (isCallEvent(raw)) {
            emitCallEvent(raw);
            return;
          }
          if (ev?.type) applyEvent(qc, ev, me);
        },
        (status) => {
          handle = null;
          emitStreamDrop();
          if (stopped || !active) return;
          setState(afterDrop(status, attempt));
          if (status === 401) {
            // Refresh through the normal client (it signs out if that fails), then retry.
            api.me().then(() => schedule(0), () => schedule(backoffMs(attempt++)));
            return;
          }
          if (status === 200 && opened) {
            schedule(0); // recycled or closed by a server deploy: straight back
            return;
          }
          schedule(status === 503 ? 30_000 : backoffMs(attempt++));
        },
      );
    }

    // Foreground, or a call is ringing / going on (its setup travels on this stream).
    const wanted = () => AppState.currentState === 'active' || callKeepAlive();
    const sync = () => {
      const next = wanted();
      if (next === active) return;
      active = next;
      if (active) {
        attempt = 0;
        schedule(0);
      } else {
        if (timer) clearTimeout(timer);
        handle?.close();
        handle = null;
        emitStreamDrop();
      }
    };
    const sub = AppState.addEventListener('change', sync);
    const offKeepAlive = onKeepAliveChange(sync);
    if (active) void connect();

    return () => {
      stopped = true;
      sub.remove();
      offKeepAlive();
      if (timer) clearTimeout(timer);
      handle?.close();
      emitStreamDrop();
    };
  }, [meId, qc]);

  return state;
}
