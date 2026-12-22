/**
 * When the app lock asks again. Pure; tests/appLock.test.ts.
 *
 * A quick look at another app does not lock, a longer absence does. The camera
 * and the file picker are other apps too (on Android), and finding an invoice
 * can take minutes: that gets its own, longer time, so a photo is never met by
 * the lock screen on the way back.
 */
export const LOCK_AFTER_MS = 60_000;
export const PICKING_MS = 10 * 60_000;

/** `picking` = our own camera or file picker was open at the moment the app was left. */
export type Left = { at: number; picking: boolean };

export function shouldLock(left: Left | null, now: number): boolean {
  if (!left) return false;
  const away = now - left.at;
  // The phone's clock went backwards: we cannot tell, so ask.
  return away < 0 || away >= (left.picking ? PICKING_MS : LOCK_AFTER_MS);
}

let open = 0;
export const isPicking = () => open > 0;

/** Wrap a camera or file picker call in this. */
export async function whilePicking<T>(fn: () => Promise<T>): Promise<T> {
  open += 1;
  try {
    return await fn();
  } finally {
    open -= 1;
  }
}
