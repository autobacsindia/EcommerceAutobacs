/**
 * Swiping sideways between the bottom tabs: the sums. Pure
 * (tests/tabSwipe.test.ts); `'worklet'` so the UI thread can call them.
 *
 * Positions are page numbers: 0 is the first tab showing, 1.5 is halfway
 * between the second and the third. Tabs that are switched off are not in the
 * list at all, so a swipe can never land on one.
 */

/** Letting go after this much of the screen's width changes tab. */
export const SWIPE_SHARE = 0.3;
/** A flick at least this fast (points a second) changes tab however short it was. */
export const FLICK_SPEED = 500;

/** Where the pages are while the finger is down: they follow it 1:1, one page either way at most, never past the ends. */
export function followFinger(from: number, base: number, dx: number, width: number, count: number): number {
  'worklet';
  if (width <= 0) return base;
  const low = Math.max(0, base - 1);
  const high = Math.min(count - 1, base + 1);
  return Math.min(high, Math.max(low, from - dx / width));
}

/** The page to rest on when the finger lifts. A flick back towards the start cancels the swipe. */
export function settleOn(at: number, base: number, speedX: number, count: number): number {
  'worklet';
  const moved = at - base;
  if (moved === 0) return base;
  const way = moved > 0 ? 1 : -1;
  const flick = Math.abs(speedX) >= FLICK_SPEED;
  // The finger going left (negative speed) brings in the page on the right.
  const goes = flick ? (speedX < 0 ? 1 : -1) === way : Math.abs(moved) >= SWIPE_SHARE;
  return goes ? Math.min(count - 1, Math.max(0, base + way)) : base;
}

/** How far across the page sits, in screen widths. Pages further away than one screen wait just out of sight. */
export function pageOffset(page: number, at: number): number {
  'worklet';
  return Math.min(1, Math.max(-1, page - at));
}

/**
 * A tab has opened: the swipes still waiting for theirs, or null when no swipe
 * asked for it (a tap, the back button), so the pages must go there now. Late
 * news of an earlier swipe must not pull the pages back from a newer one.
 */
export function afterOpened(waiting: readonly number[], page: number): number[] | null {
  // The last one: several quick swipes can open as one, and none of them may be left waiting for ever.
  const i = waiting.lastIndexOf(page);
  return i === -1 ? null : waiting.slice(i + 1);
}
