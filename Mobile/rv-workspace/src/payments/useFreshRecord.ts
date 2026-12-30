import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../api';

/**
 * The record a money form is about: read fresh when the form opens and never kept after
 * it closes (bank details). `onRefused`: the server said no, so read it again. If it did
 * change meanwhile, `round` moves on (use it as the form's key, so it starts again from
 * the new figures) and `note` says why; if not, the form and what was typed stay.
 */
export function useFreshRecord<T>(key: readonly unknown[], read: () => Promise<T>) {
  const [round, setRound] = useState(0);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: [...key, 'form'], queryFn: read, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  return {
    q, round, note,
    onRefused: async (e: unknown) => {
      const before = q.data;
      const next = (await q.refetch()).data;
      // The same content is the same object (React Query keeps it), so this is true only when something changed.
      if (next === undefined || next === before) return;
      setNote(errorMessage(e));
      setRound((n) => n + 1);
    },
  };
}
