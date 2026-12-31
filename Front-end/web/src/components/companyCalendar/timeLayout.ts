/** Where timed items sit in the week and day views. Pure. */
export const HOUR_PX = 48;
const DEFAULT_MIN = 30;
export const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** 0 when one of them is empty. */
export const minutesBetween = (from: string, to: string) => (from && to ? minutes(to) - minutes(from) : 0);
/** Later the same day: never past 11:59 pm. */
export const addMinutes = (time: string, n: number) => toTime(Math.min(minutes(time) + n, 23 * 60 + 59));

type Timed = { time: string | null; endTime: string | null };
const span = (i: Timed) => {
  const start = minutes(i.time!);
  return { start, end: Math.max(i.endTime ? minutes(i.endTime) : start + DEFAULT_MIN, start + DEFAULT_MIN) };
};

/** The hours to draw: 9 am to 7 pm, wider when something falls outside. */
export function hoursFor(items: Timed[]): { from: number; to: number } {
  let [from, to] = [9, 19];
  for (const i of items) {
    const { start, end } = span(i);
    from = Math.min(from, Math.floor(start / 60));
    to = Math.max(to, Math.ceil(end / 60));
  }
  return { from, to: Math.min(to, 24) };
}

/** Items that overlap share the width: each gets a lane, and knows how many lanes its group has. */
export function placeDay<T extends Timed>(items: T[], from: number): { item: T; top: number; height: number; lane: number; lanes: number }[] {
  const sorted = items.map((item) => ({ item, ...span(item) })).sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { item: T; top: number; height: number; lane: number; lanes: number }[] = [];
  let group: typeof out = [];
  let laneEnds: number[] = [];
  const close = () => { for (const p of group) p.lanes = laneEnds.length; group = []; laneEnds = []; };
  for (const { item, start, end } of sorted) {
    if (laneEnds.length && laneEnds.every((e) => e <= start)) close();
    let lane = laneEnds.findIndex((e) => e <= start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = end;
    const placed = { item, top: ((start - from * 60) / 60) * HOUR_PX, height: ((end - start) / 60) * HOUR_PX, lane, lanes: 1 };
    group.push(placed);
    out.push(placed);
  }
  close();
  return out;
}
