/**
 * Reorder list: the supplier's OWN tracked products that are out of stock or at /
 * below the low-stock level they set — worked out from their product records (the
 * same `stock` the Products tab shows). It never touches what the website shows.
 *
 * "Order" = enough to get back to twice the low-stock level. A product with no
 * level (on the list only because it ran out) gets no suggestion: we do not guess
 * a number the supplier never gave. Pure, so `node --test` covers it.
 */
import type { Listing } from '../api/types';

/** Most products one list / one shared message carries. */
export const REORDER_MAX = 200;

export type ReorderItem = {
  id: string; title: string; brand: string; sku: string; partNumber: string;
  qty: number; lowAt: number; state: 'out' | 'low'; suggestedQty: number | null;
  variants: { name: string; sku: string; qty: number }[];
};

export function suggestedQty(qty: number, lowAt: number): number | null {
  if (!(lowAt > 0)) return null;
  return Math.max(1, lowAt * 2 - Math.max(0, qty));
}

/** A product belongs on the list when it is counted, not withdrawn, and out or low. */
export function toReorderItem(l: Listing): ReorderItem | null {
  const s = l.stock;
  if (!s?.tracked || l.status === 'withdrawn' || (s.state !== 'out' && s.state !== 'low')) return null;
  const qty = Math.max(0, s.qty || 0);
  return {
    id: l.id, title: l.title, brand: l.brand || '', sku: l.sku || '', partNumber: l.partNumber || '',
    qty, lowAt: s.lowAt || 0, state: qty <= 0 ? 'out' : 'low', suggestedQty: suggestedQty(qty, s.lowAt || 0),
    variants: (l.variants || []).map((v) => ({ name: v.name, sku: v.sku || '', qty: v.qty || 0 })),
  };
}

/** Out of stock first, then fewest left, then by name. Drops repeats (a product seen on two pages). */
export function buildReorder(listings: Listing[]): ReorderItem[] {
  const seen = new Set<string>();
  const items: ReorderItem[] = [];
  for (const l of listings) {
    const it = toReorderItem(l);
    if (it && !seen.has(it.id)) { seen.add(it.id); items.push(it); }
  }
  return items.sort((a, b) => (a.state === b.state ? a.qty - b.qty || a.title.localeCompare(b.title) : a.state === 'out' ? -1 : 1));
}

/** The sizes / colours of a product that themselves need ordering. */
export const lowVariants = (it: ReorderItem) => it.variants.filter((v) => v.qty <= 0 || (it.lowAt > 0 && v.qty <= it.lowAt));

const dayText = (date: Date) => date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Plain text for WhatsApp / SMS / email. `items` are already in list order. */
export function shareText(items: ReorderItem[], { company = '', more = false, date = new Date() }: { company?: string; more?: boolean; date?: Date } = {}): string {
  const day = dayText(date);
  if (!items.length) return `Reorder list${company ? ` — ${company}` : ''} (${day})\nNothing to reorder: every tracked product is above its low-stock level.`;
  const lines = [`*Reorder list*${company ? ` — ${company}` : ''} (${day})`, ''];
  items.forEach((it, i) => {
    const code = [it.brand, it.partNumber || it.sku].filter(Boolean).join(' ');
    const now = it.state === 'out' ? 'OUT of stock' : `${it.qty} left (low at ${it.lowAt})`;
    const order = it.suggestedQty ? ` → order ${it.suggestedQty}` : '';
    lines.push(`${i + 1}. ${it.title}${code ? ` (${code})` : ''}: ${now}${order}`);
    for (const v of lowVariants(it)) lines.push(`   - ${v.name}${v.sku ? ` (${v.sku})` : ''}: ${v.qty <= 0 ? 'none' : `${v.qty} left`}`);
  });
  if (more) lines.push('', `Showing the first ${items.length}. Open the app for the rest.`);
  lines.push('', `${items.length} product${items.length === 1 ? '' : 's'} · from Autobacs Partner`);
  return lines.join('\n');
}

type Page = { items: Listing[]; nextCursor: string | null };
type Fetch = (p: { stock: 'out' | 'low'; cursor: string | null; limit: number }) => Promise<Page>;

/**
 * Reads the out-of-stock pages, then the low ones, and stops at REORDER_MAX
 * products — so the work is bounded however big the catalogue is.
 */
export async function loadReorder(fetchPage: Fetch, max = REORDER_MAX, pageSize = 50): Promise<{ items: ReorderItem[]; more: boolean }> {
  const rows: Listing[] = [];
  let more = false;
  for (const stock of ['out', 'low'] as const) {
    let cursor: string | null = null;
    // A page that returns nothing new ends the loop, so a bad cursor can never spin.
    for (let guard = 0; guard < Math.ceil(max / pageSize) + 1; guard += 1) {
      if (rows.length >= max) { more = true; break; }
      const page: Page = await fetchPage({ stock, cursor, limit: pageSize });
      rows.push(...page.items);
      cursor = page.nextCursor;
      if (!cursor || !page.items.length) break;
    }
    if (cursor && rows.length >= max) more = true;
  }
  const items = buildReorder(rows);
  return { items: items.slice(0, max), more: more || items.length > max };
}
