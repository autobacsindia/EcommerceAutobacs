const INTERACTIONS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;

/** Runs `fn` once: on the first interaction or when the browser is idle, whichever is first. */
export function whenIdleOrInteract(fn: () => void, timeoutMs = 3500): () => void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    cleanup();
    fn();
  };
  const hasIdle = typeof window.requestIdleCallback === 'function';
  const idleId = hasIdle ? window.requestIdleCallback(run, { timeout: timeoutMs }) : undefined;
  const timer = hasIdle ? undefined : setTimeout(run, 1500);
  INTERACTIONS.forEach((e) => window.addEventListener(e, run, { once: true, passive: true }));
  function cleanup() {
    if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
    if (timer) clearTimeout(timer);
    INTERACTIONS.forEach((e) => window.removeEventListener(e, run));
  }
  return () => { done = true; cleanup(); };
}
