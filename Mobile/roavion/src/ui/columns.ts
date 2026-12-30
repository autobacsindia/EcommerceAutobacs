/**
 * How many tiles fit side by side. Pure, so `npm test` covers it.
 *
 * Grids used to have a fixed number of columns, so on a tablet or an open
 * folding phone three department pictures filled the whole screen.
 */

export interface Columns {
  cols: number;
  /** Width of one tile, whole points, so a row never adds up to more than the screen. */
  tile: number;
}

/** At least `min` columns (the phone layout), more when tiles would grow past about `ideal` wide. */
export function columnsFor(screen: number, o: { min: number; ideal: number; gap: number; pad: number }): Columns {
  const room = Math.max(0, screen - o.pad * 2);
  const cols = Math.max(o.min, Math.floor((room + o.gap) / (o.ideal + o.gap)));
  return { cols, tile: Math.max(0, Math.floor((room - o.gap * (cols - 1)) / cols)) };
}
