/**
 * "Once" bookkeeping for the Christmas animations, in sessionStorage (this tab,
 * this visit). Every read/write is wrapped: storage can be blocked (private mode,
 * strict cookie settings) and decoration must never throw into a page.
 *
 * Storage unavailable → claimOnce() returns false: skipping an animation is
 * harmless, replaying it on every page view is not.
 */

/** Santa's truck drives into the home hero once per visit. */
export const TRUCK_ARRIVAL_KEY = 'xmas_truck_arrived';
/** The cart scratch card, once scratched (or skipped), stays revealed this visit. */
export const SCRATCH_REVEALED_KEY = 'xmas_scratch_revealed';

/** Claims `key` for this visit: true exactly once, false afterwards or when storage is blocked. */
export function claimOnce(key: string): boolean {
  if (!key) return false;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}

/** True once `key` has been set this visit. Storage blocked → false (show the thing again). */
export function hasOnce(key: string): boolean {
  try {
    return !!sessionStorage.getItem(key);
  } catch {
    return false;
  }
}

/** Marks `key` as done this visit. Best effort. */
export function markOnce(key: string): void {
  try {
    sessionStorage.setItem(key, '1');
  } catch {
    /* storage blocked — the in-memory state still hides it for this page */
  }
}
