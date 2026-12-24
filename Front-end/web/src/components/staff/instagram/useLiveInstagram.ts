'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useChatStream, type ChatStreamEvent } from '@/hooks/useChatStream';
import { staffKeys } from '@/hooks/queries/keys';
import { LIVE_DEBOUNCE_MS } from '@/components/staff/whatsapp/useLiveWhatsApp';

/** Back-end services/rexa/liveChats.js INSTAGRAM_EVENT. */
export const INSTAGRAM_EVENT = 'instagram_chat';

/** An Instagram chat changed: re-read that chat, and the sales inbox list and badges. */
export function useLiveInstagram() {
  const qc = useQueryClient();
  const ids = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connects = useRef(0);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const flush = useCallback(() => {
    timer.current = null;
    const changed = [...ids.current];
    ids.current.clear();
    void qc.invalidateQueries({ queryKey: staffKeys.salesInbox() });
    for (const id of changed) void qc.invalidateQueries({ queryKey: staffKeys.instagramChat(id) });
  }, [qc]);

  useChatStream({
    enabled: true,
    onMessage: (event: ChatStreamEvent) => {
      if (event.type !== INSTAGRAM_EVENT || typeof event.id !== 'string' || !event.id) return;
      ids.current.add(event.id);
      if (!timer.current) timer.current = setTimeout(flush, LIVE_DEBOUNCE_MS);
    },
    // A reconnect means events may have been missed.
    onConnect: () => {
      connects.current += 1;
      if (connects.current > 1) void qc.invalidateQueries({ queryKey: staffKeys.instagramChats() });
    },
  });
}
