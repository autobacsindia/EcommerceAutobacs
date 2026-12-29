import type { AdminSiteApi, PressItem } from '../api/adminSite';

const MAX_PAGES = 20;
/** Every press card. The server has no "one card" read, and its order is by hand, so a new card can be on any page. */
export async function allPress(api: Pick<AdminSiteApi, 'press'>): Promise<PressItem[]> {
  const rows: PressItem[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const p = await api.press('', page);
    rows.push(...p.rows);
    if (page >= p.pages) return rows;
  }
  // Never a quiet "not found": a missed card could be added twice.
  throw new Error('There are too many press cards to check on the phone. Use RV web.');
}
