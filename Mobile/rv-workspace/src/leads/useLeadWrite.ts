/**
 * One lead write (take / release / record follow-up / reschedule). Never
 * optimistic: the screen changes only after the server answered, then the lead
 * and the lists are re-read. A 409 means someone else got there first (or the
 * lead closed / changed) — its message is shown and the lead re-read, so the
 * person sees where it stands now.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage } from '../api';
import { SALES_ACTIVITY_KEY } from '../work/keys';

export function useLeadWrite<A>(detailKey: readonly unknown[], listKey: readonly unknown[], fn: (arg: A) => Promise<{ warning?: string }>) {
  const qc = useQueryClient();
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: detailKey }), qc.invalidateQueries({ queryKey: listKey })]);
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: fn,
    onMutate: () => setMessage(null),
    onSuccess: async (r) => {
      setMessage(r?.warning ? { text: r.warning, bad: false } : null);
      // Taken leads and follow-ups move today's target.
      void qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY });
      await refresh();
    },
    onError: async (err) => {
      setMessage({ text: errorMessage(err), bad: true });
      if (err instanceof ApiError && err.status === 409) await refresh();
    },
  });
  return { ...m, message, clearMessage: () => setMessage(null) };
}
