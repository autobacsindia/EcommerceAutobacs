'use client';

import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useChatStream, type ChatStreamEvent } from '@/hooks/useChatStream';
import { featureKeys } from '@/hooks/queries/keys';

/**
 * Staff panel only: when the Developer head flips a switch, the server sends a
 * `features` event on the panel's live stream — refetch at once instead of waiting
 * for the 60-second poll. Also refetch after a reconnect (events sent meanwhile are lost).
 */
export default function FeatureLiveSync() {
  // Outside a QueryClientProvider (isolated renders) there is nothing to refresh.
  const qc = useContext(QueryClientContext);
  useChatStream({
    enabled: !!qc,
    onMessage: (event: ChatStreamEvent) => {
      if (event.type === 'features') void qc?.invalidateQueries({ queryKey: featureKeys.all });
    },
    onConnect: () => { void qc?.invalidateQueries({ queryKey: featureKeys.all }); },
  });
  return null;
}
