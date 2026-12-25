/**
 * Sends unsent messages (lib/outbox.ts) and keeps the chat on screen in step.
 *
 * One place for all three ways a message goes out — Send, "Tap to try again",
 * and by itself: when the live feed connects (the app opened, or signal came
 * back) and, while it stays connected, every so often (keepSending) — so the same message is never on its way twice from this phone.
 */
import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '../api';
import type { Message, ThreadPage } from '../api/types';
import { loadDrafts, draftFileUris } from '../lib/drafts';
import { anyFileGone, dropKept, isKept, keepFiles, sweepKept } from '../lib/keptFiles';
import { addUnsent, getUnsent, loadOutbox, removeUnsent, sendsByItself, setRefused, setUnsentFiles, unsentFileUris, unsentIn, unsentMessage, unsentOf, type Unsent } from '../lib/outbox';
import { refusalReason } from '../lib/sending';
import { upsert, upsertReply } from '../lib/timeline';
import type { LiveState } from '../live/useChatLive';
import { playSound } from '../settings/sounds';
import { keys, type Timeline } from '../state/keys';

export const FILE_GONE = 'A file in this message is no longer on this phone. Delete it and attach the file again.';

const onTheWay = new Set<string>();
/** Who is using the app now. Another account's message never reaches this one's screens. */
let active: string | null = null;
export const setActiveSender = (userId: string | null): void => {
  active = userId;
};

function put(qc: QueryClient, u: Unsent, m: Message): void {
  if (active !== u.userId) return;
  const root = u.input.threadRoot;
  if (root) {
    qc.setQueryData<ThreadPage>(keys.thread(root), (t) => (t ? { ...t, replies: upsertReply(t.replies, m) } : t));
  } else {
    qc.setQueryData<Timeline>(keys.timeline(u.channelId), (t) => (t ? { ...t, messages: upsert(t.messages, m) } : t));
  }
}

/** Copy the files somewhere lasting, once a send has failed and they have to wait. */
async function keep(qc: QueryClient, u: Unsent): Promise<void> {
  const files = u.input.files ?? [];
  if (!files.length || files.every((f) => isKept(f.uri))) return;
  const kept = await keepFiles(files);
  // Sent or deleted while copying: the copies are not needed.
  if (kept && !setUnsentFiles(u.input.clientId, kept)) dropKept(kept);
  // The bubble shows the lasting copy too.
  const now = getUnsent(u.input.clientId);
  if (kept && now && !onTheWay.has(u.input.clientId)) put(qc, now, unsentMessage(now, 'failed'));
}

export type Sent = 'sent' | 'refused' | 'later' | 'busy';

/** Try once. 'later' = no connection or a server fault: it goes again when back online. */
export async function deliver(qc: QueryClient, clientId: string): Promise<Sent> {
  const u = getUnsent(clientId);
  if (!u || onTheWay.has(clientId)) return 'busy';
  onTheWay.add(clientId);
  put(qc, u, unsentMessage(u, 'sending'));
  let result: Sent;
  try {
    if (anyFileGone(u.input.files ?? [])) {
      await setRefused(clientId, FILE_GONE);
      result = 'refused';
    } else {
      // `u.userId`: refused on the phone if someone else is signed in by the time it goes out.
      const { message, thread } = await api.send(u.channelId, u.input, u.userId);
      put(qc, u, message);
      if (active === u.userId) {
        playSound('sent');
        if (thread) qc.setQueryData<Timeline>(keys.timeline(u.channelId), (t) => (t ? { ...t, messages: upsert(t.messages, thread) } : t));
        // Being read right now, perhaps from before this message: read it again.
        if (!u.input.threadRoot && !qc.getQueryData(keys.timeline(u.channelId))) void qc.invalidateQueries({ queryKey: keys.timeline(u.channelId) });
        void qc.invalidateQueries({ queryKey: keys.channels });
      }
      await removeUnsent(clientId);
      result = 'sent';
    }
  } catch (err) {
    const reason = refusalReason(err);
    await setRefused(clientId, reason);
    result = reason ? 'refused' : 'later';
  } finally {
    onTheWay.delete(clientId);
  }
  const left = getUnsent(clientId);
  if (result !== 'sent' && left) {
    put(qc, left, unsentMessage(left, 'failed'));
    void keep(qc, left);
  }
  return result;
}

/** Send a new message: kept on the phone first, then sent. */
export function sendNew(qc: QueryClient, u: Unsent): void {
  void addUnsent(u);
  void deliver(qc, u.input.clientId);
}

/** "Tap to try again": also for one the server refused, or an old one. */
export async function sendAgain(qc: QueryClient, clientId: string): Promise<void> {
  await setRefused(clientId, null);
  await deliver(qc, clientId);
}

/**
 * Everything of this account's that may go by itself, oldest first. When one
 * cannot go, the later ones in that chat wait too, so they arrive in order.
 */
export async function sendUnsent(qc: QueryClient, userId: string): Promise<void> {
  await loadOutbox();
  const waiting = new Set<string>();
  for (const { input, channelId } of unsentOf(userId)) {
    if (active !== userId) return;
    const u = getUnsent(input.clientId);
    if (!u || !sendsByItself(u) || waiting.has(channelId)) continue;
    if ((await deliver(qc, input.clientId)) === 'later') waiting.add(channelId);
  }
}

/** Waits between tries while the feed stays connected; the last one repeats. */
export const RESEND_AFTER_MS = [10_000, 20_000, 40_000, 80_000, 160_000, 300_000];

/**
 * Tries what is waiting now, and again while anything still waits. A send can
 * fail on its own (weak signal, a busy server) while the live feed never drops:
 * no reconnect comes, and the message would sit as "Not sent" for good.
 * Returns a stop function.
 */
export function keepSending(qc: QueryClient, userId: string): () => void {
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const next = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      if (!unsentOf(userId).some((u) => sendsByItself(u))) {
        tries = 0;
        next();
        return;
      }
      tries += 1;
      void sendUnsent(qc, userId).finally(next);
    }, RESEND_AFTER_MS[Math.min(tries, RESEND_AFTER_MS.length - 1)]);
  };
  void sendUnsent(qc, userId).finally(next);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

/** Put this account's unsent messages into a list just read from the server (after loadOutbox). */
export function withUnsent(list: Message[], userId: string, channelId: string, threadRoot: string | null): Message[] {
  let out = list;
  for (const u of unsentIn(userId, channelId, threadRoot)) {
    const id = u.input.clientId;
    if (list.some((m) => m.clientId === id && !m.pending)) {
      // It did arrive; only the answer was lost.
      if (!onTheWay.has(id)) void removeUnsent(id);
      continue;
    }
    const m = unsentMessage(u, onTheWay.has(id) ? 'sending' : 'failed');
    out = threadRoot ? upsertReply(out, m) : upsert(out, m);
  }
  return out;
}

/** Mounted once, at the root: says who is signed in and sends what is waiting while the live feed is connected. */
export function useUnsentSender(userId: string | null, live: LiveState): void {
  const qc = useQueryClient();
  useEffect(() => {
    setActiveSender(userId);
    return () => setActiveSender(null);
  }, [userId]);
  useEffect(() => {
    return userId && live === 'live' ? keepSending(qc, userId) : undefined;
  }, [qc, userId, live]);
  // Copies nothing needs any more (the app was killed between sending and tidying up).
  useEffect(() => {
    void Promise.all([loadDrafts(), loadOutbox()]).then(() => sweepKept([...draftFileUris(), ...unsentFileUris()]));
  }, []);
}
