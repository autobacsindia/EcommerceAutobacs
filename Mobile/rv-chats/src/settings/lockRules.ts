/**
 * When the app lock asks again. Pure — tests/appLock.test.ts.
 *
 * Like WhatsApp's "Automatically lock after 1 minute": a quick look at another
 * app does not lock, a longer absence does. Never during a call (the call
 * screen must stay reachable), and only when App lock is on.
 */
export const LOCK_AFTER_MS = 60_000;

export function shouldLock(opts: { enabled: boolean; inCall: boolean; leftAt: number | null; now: number }): boolean {
  if (!opts.enabled || opts.inCall) return false;
  if (opts.leftAt == null) return false;
  return opts.now - opts.leftAt >= LOCK_AFTER_MS;
}
