'use client';

/**
 * New WhatsApp messages show in the panel at once, not at the next poll.
 *
 * The server sends a `whatsapp` event with the chat's phone number on the
 * panel's one live stream (Back-end services/rexa/liveChats.js) whenever a chat
 * changes: a customer message, the AI's reply, a teammate's reply, a delivery
 * failure, a hand-over. This refetches that chat (if open) and the chat list
 * through the normal REST endpoints. Polling stays as a slower backup
 * (LIVE_FALLBACK_POLL_MS) in case the stream is down.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useChatStream, type ChatStreamEvent } from '@/hooks/useChatStream';
import { staffKeys } from '@/hooks/queries/keys';

export const WHATSAPP_EVENT = 'whatsapp';
/** Collapse a burst (message + AI reply + status) into one refetch. */
export const LIVE_DEBOUNCE_MS = 300;
/** Backup poll while the live stream is doing the work. */
export const LIVE_FALLBACK_POLL_MS = 60_000;

/** `alsoRefresh`: more query keys to refresh on every live WhatsApp change (the sales inbox). */
export function useLiveWhatsApp(alsoRefresh: ReadonlyArray<readonly unknown[]> = []) {
  const qc = useQueryClient();
  const phones = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connects = useRef(0);
  const alsoRefreshRef = useRef(alsoRefresh);
  useEffect(() => { alsoRefreshRef.current = alsoRefresh; });

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const flush = useCallback(() => {
    timer.current = null;
    const changed = [...phones.current];
    phones.current.clear();
    void qc.invalidateQueries({ queryKey: staffKeys.whatsappChatLists() });
    void qc.invalidateQueries({ queryKey: staffKeys.whatsappChatSummary() });
    for (const key of alsoRefreshRef.current) void qc.invalidateQueries({ queryKey: key });
    for (const phone of changed) void qc.invalidateQueries({ queryKey: staffKeys.whatsappChat(phone) });
  }, [qc]);

  useChatStream({
    enabled: true,
    onMessage: (event: ChatStreamEvent) => {
      if (event.type !== WHATSAPP_EVENT || typeof event.phone !== 'string' || !event.phone) return;
      phones.current.add(event.phone);
      if (!timer.current) timer.current = setTimeout(flush, LIVE_DEBOUNCE_MS);
    },
    // A reconnect means events may have been missed: refresh everything once.
    onConnect: () => {
      connects.current += 1;
      if (connects.current > 1) void qc.invalidateQueries({ queryKey: staffKeys.whatsappChats() });
    },
  });
}

export default useLiveWhatsApp;
