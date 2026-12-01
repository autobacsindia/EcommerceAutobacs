/**
 * A fetch that gives up after `ms`, while still honouring the caller's own
 * abort signal (a screen that unmounts).
 *
 * The two kinds of abort must stay distinguishable: a caller abort is silent
 * (nobody is looking any more), a timeout is an error the customer sees. So a
 * timeout rejects with a `TimeoutError`, never with an `AbortError`.
 */

export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Request timed out after ${ms}ms`);
    this.name = 'TimeoutError';
  }
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { signal?: AbortSignal | null },
  ms: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController();
  const outer = init.signal ?? undefined;
  let timedOut = false;

  const onOuterAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', onOuterAbort);
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);

  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut && !outer?.aborted) throw new TimeoutError(ms);
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}
