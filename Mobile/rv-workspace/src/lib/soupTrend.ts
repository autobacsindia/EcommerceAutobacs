import type { SoupTrend } from '../api/soup';

/** The server sends one row per day and kind of work; the board shows days. */
export function trendByDay(rows: SoupTrend['rows']): { day: string; late: number; stillOpen: number }[] {
  const days = new Map<string, { day: string; late: number; stillOpen: number }>();
  for (const r of rows) {
    const d = days.get(r.day) ?? { day: r.day, late: 0, stillOpen: 0 };
    days.set(r.day, { ...d, late: d.late + r.late, stillOpen: d.stillOpen + r.stillOpen });
  }
  return [...days.values()];
}
