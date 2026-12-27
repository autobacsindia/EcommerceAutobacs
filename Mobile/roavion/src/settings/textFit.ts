/**
 * How big text is on THIS phone. Pure, so `npm test` covers it.
 *
 * Two things made the app's text too big and pushed rows out of line:
 *  1. one size for every screen, so a 360-wide phone got a 430-wide phone's text;
 *  2. Android/iOS "font size" multiplies every label, with no limit, while
 *     pills, tiles and cards keep their size.
 *
 * So sizes are fitted to the screen, and the phone's own setting may grow text
 * by at most OS_TEXT_CAP. A shopper who wants bigger text still has
 * Settings → Text size → Large, which the layout is built for.
 */

/** The most the phone's own font setting may enlarge the app's text. */
export const OS_TEXT_CAP = 1.1;
/** Small print is never shrunk below this (points). */
export const MIN_TEXT = 10.5;

/** Text size for the screen's short side: 320 → 0.88, 360 → 0.92, 393 → 0.95, 410+ → 0.97. */
export function screenTextScale(shortSide: number): number {
  if (!Number.isFinite(shortSide) || shortSide <= 0) return 0.95;
  return Math.min(0.97, Math.max(0.88, 0.92 + (shortSide - 360) * 0.001));
}

/** What to multiply by so that, after the phone multiplies by `osScale`, text grows at most OS_TEXT_CAP. */
export function osTextFactor(osScale: number): number {
  return Number.isFinite(osScale) && osScale > OS_TEXT_CAP ? OS_TEXT_CAP / osScale : 1;
}

/** A design size → the size to give React Native, in half points. */
export function fitText(n: number, o: { screen: number; choice: number; os: number }): number {
  const fitted = Math.max(n * o.screen, Math.min(n, MIN_TEXT)) * o.choice * o.os;
  return Math.round(fitted * 2) / 2;
}
