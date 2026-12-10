/**
 * Godowns and serial numbers — the pure parts the screens (and the demo API)
 * share. The server works everything out again; these only display and check.
 */
import type { Godown, GodownStock, Listing } from '../api/types';

export const MAIN = 'main';

/** Units of this product (or variant) at one godown, from the listing's rows. */
export const heldAt = (l: Pick<Listing, 'godownStock'>, variantId: string | null, godownId: string) =>
  (l.godownStock || []).find((g) => g.godownId === godownId && (g.variantId ?? null) === (variantId ?? null))?.qty ?? 0;

/** The godowns a new move can use: open ones, main first. */
export const openGodowns = (all: Godown[] | undefined) => (all || []).filter((g) => g.active);

export const godownLabel = (all: Godown[] | undefined, id: string | null | undefined) =>
  (all || []).find((g) => g.id === (id || MAIN))?.name ?? (id && id !== MAIN ? 'Other godown' : 'Main godown');

/**
 * One line per godown that holds this product, for the stock card:
 * "Kochi · 16 inch  4". Godowns are in the supplier's order, main first.
 */
export function stockLines(l: Pick<Listing, 'godownStock' | 'variants'>, godowns: Godown[] | undefined) {
  const order = new Map((godowns || []).map((g, i) => [g.id, i]));
  const vname = new Map(l.variants.map((v) => [v.id, v.name]));
  return [...(l.godownStock || [])]
    .sort((a, b) => (order.get(a.godownId) ?? 99) - (order.get(b.godownId) ?? 99))
    .map((g) => ({ ...g, label: [godownLabel(godowns, g.godownId), g.variantId ? vname.get(g.variantId) : ''].filter(Boolean).join(' · ') }));
}

/** Rows including the main godown, from the other godowns' rows (the demo API's store). */
export function withMain(l: Pick<Listing, 'variants' | 'stock'>, others: GodownStock[]): GodownStock[] {
  const units = l.variants.length ? l.variants.map((v) => ({ id: v.id as string | null, qty: v.qty })) : [{ id: null, qty: l.stock.qty }];
  const out: GodownStock[] = [];
  for (const u of units) {
    const mine = others.filter((o) => (o.variantId ?? null) === u.id && o.qty > 0);
    const main = u.qty - mine.reduce((n, o) => n + o.qty, 0);
    if (main > 0) out.push({ godownId: MAIN, variantId: u.id, qty: main });
    out.push(...mine);
  }
  return out;
}

// ── serial numbers ──────────────────────────────────────────────────────────
export const SERIAL_MAX = 40;
export const SERIALS_PER_MOVE = 500;

/** The matching key, as the server keeps it: capitals, no spaces. */
export const serialKey = (s: string) => s.replace(/\s+/g, '').toUpperCase();

/**
 * Add a typed/scanned serial to the list being built. Returns the new list, or
 * an error sentence (and the list unchanged).
 */
export function addSerial(list: string[], raw: string): { list: string[]; error: string } {
  const serial = raw.trim();
  if (!serial) return { list, error: '' };
  if (serial.length > SERIAL_MAX || !/^[\x21-\x7E](?:[\x20-\x7E]*[\x21-\x7E])?$/.test(serial)) {
    return { list, error: `"${serial.slice(0, SERIAL_MAX)}" is not a serial number (letters, digits and symbols, up to ${SERIAL_MAX}).` };
  }
  const key = serialKey(serial);
  if (list.some((s) => serialKey(s) === key)) return { list, error: `${serial} is already in the list.` };
  if (list.length >= SERIALS_PER_MOVE) return { list, error: `Up to ${SERIALS_PER_MOVE} at a time.` };
  return { list: [...list, serial], error: '' };
}

/** Paste a column of serials (one per line, or separated by commas). */
export function addSerials(list: string[], text: string): { list: string[]; errors: string[] } {
  let out = list;
  const errors: string[] = [];
  for (const piece of text.split(/[\n,;\t]+/)) {
    const r = addSerial(out, piece);
    out = r.list;
    if (r.error) errors.push(r.error);
  }
  return { list: out, errors };
}

/** "Warranty till 10 Dec 2027" / "No warranty recorded" for a sold unit. */
export function warrantyText(until: string | null, months: number | null, today = new Date().toISOString().slice(0, 10)) {
  if (!months) return 'No warranty on this product';
  if (!until) return `${months}-month warranty from the sale`;
  const d = new Date(`${until}T00:00:00Z`);
  const label = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return until >= today ? `Under warranty till ${label}` : `Warranty ended ${label}`;
}

export const SERIAL_STATUS_TEXT: Record<string, string> = {
  in_stock: 'In stock', sold: 'Sold', damaged: 'Damaged', missing: 'Missing (not found in a count)',
};
