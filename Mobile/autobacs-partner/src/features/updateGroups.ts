/**
 * The Updates tab in sections — Today / This week / Earlier — by the PHONE's
 * local calendar day (what a supplier means by "today"). Pure; tested in
 * tests/updateGroups.test.ts.
 */
export type GroupTitle = 'Today' | 'This week' | 'Earlier';
export type Group<U> = { title: GroupTitle; data: U[] };

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Keeps the server's order (newest first) inside each section; empty sections are left out. */
export function groupUpdates<U extends { at: string }>(items: readonly U[], now: Date = new Date()): Group<U>[] {
  const today = startOfDay(now);
  const weekAgo = today - 6 * DAY;
  const groups: Record<GroupTitle, U[]> = { Today: [], 'This week': [], Earlier: [] };
  for (const u of items) {
    const t = new Date(u.at).getTime();
    if (!Number.isFinite(t) || t < weekAgo) groups.Earlier.push(u);
    else if (t >= today) groups.Today.push(u);
    else groups['This week'].push(u);
  }
  return (['Today', 'This week', 'Earlier'] as const).filter((k) => groups[k].length).map((title) => ({ title, data: groups[title] }));
}

/** "3 new" — or nothing. */
export function newLabel(n: number): string {
  return n > 0 ? `${n > 99 ? '99+' : n} new` : '';
}
