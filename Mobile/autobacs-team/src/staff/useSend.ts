/**
 * One press = one request. A second tap that lands before the screen has redrawn is
 * dropped here, not only by the greyed-out button. Nothing is ever sent again by itself.
 */
import { useRef } from 'react';
import { useMutation } from '@tanstack/react-query';

export function useSend<V = void, R = unknown>(
  send: (input: V) => Promise<R>,
  on: { success?: (result: R, input: V) => void; error?: (err: unknown) => void } = {},
) {
  const sending = useRef(false);
  const m = useMutation<R, Error, V>({
    meta: { haptic: true },
    mutationFn: send,
    onSuccess: on.success,
    onError: on.error,
    onSettled: () => { sending.current = false; },
  });
  return {
    busy: m.isPending,
    error: m.error,
    reset: m.reset,
    send: (input: V) => {
      if (sending.current) return;
      sending.current = true;
      m.mutate(input);
    },
  };
}
