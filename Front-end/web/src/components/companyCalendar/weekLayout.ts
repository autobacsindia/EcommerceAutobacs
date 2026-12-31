/** Where events sit in one row of days: an event over several days is one bar across them. Pure. */
import { allDayOn, type FeedItem } from './types';

/** `before` / `after`: it started earlier or goes on past this row. */
export type Segment = { item: FeedItem; col: number; span: number; lane: number; before: boolean; after: boolean };

export function layoutRow(items: FeedItem[], days: string[]): { segments: Segment[]; lanes: number } {
  const [first, last] = [days[0], days[days.length - 1]];
  const here = items.filter((i) => i.day <= last && i.endDay >= first);
  // Longer things first, so they stay on top as one line; then by time.
  here.sort((a, b) => Number(allDayOn(b)) - Number(allDayOn(a))
    || (allDayOn(a) ? a.day.localeCompare(b.day) || b.endDay.localeCompare(a.endDay) : 0)
    || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
  const taken: boolean[][] = [];
  const segments = here.map((item): Segment => {
    const col = item.day <= first ? 0 : days.indexOf(item.day);
    const end = item.endDay >= last ? days.length - 1 : days.indexOf(item.endDay);
    let lane = 0;
    while (taken[lane]?.slice(col, end + 1).some(Boolean)) lane += 1;
    taken[lane] ??= days.map(() => false);
    taken[lane].fill(true, col, end + 1);
    return { item, col, span: end - col + 1, lane, before: item.day < first, after: item.endDay > last };
  });
  return { segments, lanes: taken.length };
}

/** What fits in `room` lines. When not all does, the last line is for "+N more". */
export function fitRow(row: { segments: Segment[]; lanes: number }, room: number, columns: number): { shown: Segment[]; more: number[] } {
  const keep = row.lanes <= room ? row.lanes : Math.max(room - 1, 0);
  const more = Array.from({ length: columns }, () => 0);
  for (const s of row.segments) if (s.lane >= keep) for (let c = s.col; c < s.col + s.span; c += 1) more[c] += 1;
  return { shown: row.segments.filter((s) => s.lane < keep), more };
}
