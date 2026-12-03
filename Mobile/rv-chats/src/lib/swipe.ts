/** Swipe-to-reply distances. Pure (tests/quote.test.ts); `'worklet'` so the UI thread can call it. */

/** How far (points) the bubble must travel before letting go replies. */
export const REPLY_THRESHOLD = 64;
/** The bubble never travels further than this, however far the finger goes. */
export const MAX_TRAVEL = 96;

/** Finger travel → bubble travel: 1:1 up to the threshold, then heavy resistance; left swipes do nothing. */
export function swipeTravel(dx: number): number {
  'worklet';
  if (dx <= 0) return 0;
  if (dx <= REPLY_THRESHOLD) return dx;
  return Math.min(MAX_TRAVEL, REPLY_THRESHOLD + (dx - REPLY_THRESHOLD) * 0.25);
}
