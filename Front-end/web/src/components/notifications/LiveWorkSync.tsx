'use client';

/**
 * Keeps the panel's work lists fresh without a reload.
 *
 * Before this, a new task, a project you were added to, a hot-soup item or an
 * approval reached the header bell (it polls) but the Tasks / Projects / Hot
 * soup / Approvals pages kept showing what they loaded until someone pressed
 * refresh — the app-wide React Query default is no refetch on focus and a
 * 1-minute stale time.
 *
 * Three cheap signals, no new connection and no new polling loop:
 *   1. `work` on the panel's one live stream (services/liveWork.js on the
 *      server): "something new is waiting for you" → refresh the bell and the
 *      work lists within a moment.
 *   2. The bell's own poll (every 20 s) comes back with different counts or
 *      alerts → something changed that had no ping (an approval, a hot-soup
 *      hand-over) → refresh the work lists.
 *   3. Chat `message` events → refresh the channel list behind the chat badge.
 *      Plus: the stream reconnected (pings may have been missed) or the tab
 *      came back after a while → refresh everything once.
 *
 * Only queries on screen refetch (`invalidateQueries` marks the rest stale for
 * next time), and bursts collapse into one refresh.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useChatStream, type ChatStreamEvent } from '@/hooks/useChatStream';
import { useCanChat } from '@/hooks/queries/useTeamChat';
import { approvalKeys, chatKeys, notificationKeys, staffKeys, taskKeys } from '@/hooks/queries/keys';
import { soupKeys } from '@/components/hotSoup/keys';
import { paymentKeys } from '@/components/payments/api';
import { creditKeys } from '@/components/payments/credit';
import { hrKeys } from '@/lib/hr/keys';

/** Pages that list someone's work. Root keys, so every list/detail under them is covered. */
export const WORK_LIST_KEYS: readonly QueryKey[] = [
  taskKeys.all, // tasks, projects, inbox, month view, counts
  soupKeys.all, // hot soup
  approvalKeys.all, // Approvals inbox (supplier changes)
  paymentKeys.all, // payments waiting for approval / to pay
  creditKeys.pending(), // supplier credit waiting for approval
  staffKeys.installerRequests(), // the installer journey: its list…
  staffKeys.orderInstallers(), // …and its card on an open order
  staffKeys.customerCalls(), // customers GTM still has to call
];

/** Collapse a burst (a task given to five people, a chatty channel) into one refresh. */
export const WORK_DEBOUNCE_MS = 400;
export const CHAT_DEBOUNCE_MS = 1_500;
/** Back on the tab after this long → refresh once. */
export const AWAY_MS = 30_000;

export function refreshWorkLists(qc: QueryClient, withBell: boolean) {
  if (withBell) void qc.invalidateQueries({ queryKey: notificationKeys.all });
  for (const queryKey of WORK_LIST_KEYS) void qc.invalidateQueries({ queryKey });
}

/** An HR change was saved (by HR, an admin or an employee): only the HR screens and the Approvals counts show it. */
export function refreshHr(qc: QueryClient) {
  for (const queryKey of [hrKeys.all, approvalKeys.all]) void qc.invalidateQueries({ queryKey });
}

type Summary = { items?: { key: string; count: number }[]; total?: number; alerts?: { id: string }[] };

/** What on the bell, if changed, means a work list is out of date. */
export function bellFingerprint(data: Summary | undefined): string | null {
  if (!data) return null;
  const counts = (data.items ?? []).map((i) => `${i.key}:${i.count}`).sort().join(',');
  const alerts = (data.alerts ?? []).map((a) => a.id).sort().join(',');
  return `${data.total ?? 0}|${counts}|${alerts}`;
}

function useDebounced(fn: () => void, ms: number) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; latest.current(); }, ms);
  }, [ms]);
}

export default function LiveWorkSync() {
  const qc = useQueryClient();
  const canChat = useCanChat();
  const connects = useRef(0);

  const refreshWork = useDebounced(() => refreshWorkLists(qc, true), WORK_DEBOUNCE_MS);
  const refreshHrPages = useDebounced(() => refreshHr(qc), WORK_DEBOUNCE_MS);
  const refreshAll = useCallback(() => { refreshWork(); refreshHrPages(); }, [refreshWork, refreshHrPages]);
  const refreshLists = useDebounced(() => refreshWorkLists(qc, false), WORK_DEBOUNCE_MS);
  const refreshChat = useDebounced(() => { void qc.invalidateQueries({ queryKey: chatKeys.channels() }); }, CHAT_DEBOUNCE_MS);

  // 1 + 3: the live stream.
  useChatStream({
    enabled: canChat,
    onMessage: (event: ChatStreamEvent) => {
      if (event.type === 'work') { if (event.what === 'hr') refreshHrPages(); else refreshWork(); }
      else if (event.type === 'message') refreshChat();
    },
    // The first connect is the page loading (it just fetched); a later one means
    // the stream was down and pings may have been missed.
    onConnect: () => { connects.current += 1; if (connects.current > 1) refreshAll(); },
  });

  // 2: the bell's poll saw something change.
  useEffect(() => {
    let last: string | null = bellFingerprint(qc.getQueryData<Summary>(notificationKeys.summary()));
    return qc.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'success') return;
      const key = e.query.queryKey;
      if (key[0] !== notificationKeys.all[0] || key[1] !== 'summary') return;
      const next = bellFingerprint(e.query.state.data as Summary | undefined);
      if (last !== null && next !== null && next !== last) refreshLists();
      if (next !== null) last = next;
    });
  }, [qc, refreshLists]);

  // Back on the tab after a while (laptop lid, another app).
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) refreshAll();
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refreshAll]);

  return null;
}
