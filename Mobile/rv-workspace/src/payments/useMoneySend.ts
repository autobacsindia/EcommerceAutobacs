import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { clientId, errorMessage } from '../api';
import { createMoneySender } from '../lib/moneySend';

/**
 * Every new money form sends through this: one at a time, the same id on a retry
 * (lib/moneySend.ts), never retried on its own. `onRefused` re-reads the record, so
 * a "changed meanwhile" answer shows the new figures.
 */
export function useMoneySend<I, O>({ send, onSaved, onRefused }: {
  send: (input: I, id: string) => Promise<O>;
  onSaved: (out: O, input: I) => unknown;
  onRefused?: (e: unknown) => unknown;
}) {
  const [sender] = useState(() => createMoneySender(clientId));
  const m = useMutation({
    meta: { haptic: true },
    retry: false,
    mutationFn: (input: I) => send(input, sender.id),
    onSuccess: (out, input) => { sender.end(true); return onSaved(out, input); },
    onError: (e) => { sender.end(false); return onRefused?.(e); },
  });
  return {
    submit: (input: I) => { if (sender.start()) m.mutate(input); },
    busy: m.isPending,
    error: m.error ? errorMessage(m.error) : '',
    reset: () => { if (!sender.going) m.reset(); },
  };
}
