/**
 * Scan-and-go stock sessions: "Receive stock" (goods came in) and "Stock count"
 * (walk the shelves and record what is there). Plain logic only, so it can be
 * tested without a phone: which product a scanned code is, what move to send,
 * and the running tally shown under the scanner.
 *
 * Every save is an ordinary stock move through the server (one key per save, so a
 * retry after a lost reply is not counted twice). Nothing here is optimistic.
 */
import type { Listing, StockMoveInput } from '../api/types';

export type SessionMode = 'receive' | 'count';

export const MODE: Record<SessionMode, { title: string; qtyLabel: string; save: string; hint: string }> = {
  receive: {
    title: 'Receive stock',
    qtyLabel: 'How many came in',
    save: 'Add to stock',
    hint: 'Scan each product as it comes in. The number is added to what you have.',
  },
  count: {
    title: 'Stock count',
    qtyLabel: 'How many you have now',
    save: 'Save count',
    hint: 'Scan each product on the shelf and enter how many are there. It replaces the old number.',
  },
};

export const parseMode = (v: unknown): SessionMode => (v === 'count' ? 'count' : 'receive');

/** A product the code points at, and the variant when the code is a variant's own. */
export type Hit = { listing: Listing; variantId: string | null };

const same = (a: string, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/**
 * Exact barcode / SKU matches among search results (the search also matches parts
 * of names, so only exact codes count). A variant's own code picks that variant.
 */
export function matchCode(items: Listing[], code: string): Hit[] {
  const c = code.trim();
  if (!c) return [];
  const hits: Hit[] = [];
  for (const l of items) {
    const v = l.variants.find((x) => same(x.barcode, c) || same(x.sku, c));
    if (v) hits.push({ listing: l, variantId: v.id });
    else if (same(l.barcode, c) || same(l.sku, c)) hits.push({ listing: l, variantId: null });
  }
  return hits;
}

/** What the shelf holds now for this product / variant (0 when never counted). */
export function currentQty(listing: Listing, variantId: string | null): number {
  if (variantId) return listing.variants.find((v) => v.id === variantId)?.qty ?? 0;
  return listing.stock.qty;
}

/** Whole number from the box; null when not a valid amount for this mode. */
export function parseQty(mode: SessionMode, text: string): number | null {
  if (!/^\d{1,7}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return mode === 'receive' && n < 1 ? null : n;
}

/**
 * What the shelf holds at the godown this session books into. With more than
 * one godown a count replaces only THAT godown's number (the server counts per
 * godown), so the screen must show that godown's number, not the total.
 */
export function sessionQty(listing: Listing, variantId: string | null, godown: string, multiGodown: boolean): number {
  if (!multiGodown) return currentQty(listing, variantId);
  return (listing.godownStock || []).find((g) => g.godownId === godown && (g.variantId ?? null) === (variantId ?? null))?.qty ?? 0;
}

/** `godown`: 'main' (the default, left out of the request) or a godown id. */
export function moveFor(mode: SessionMode, qty: number, variantId: string | null, key: string, godown = 'main', take?: string): StockMoveInput {
  return {
    type: mode === 'receive' ? 'in' : 'count',
    qty,
    key,
    ...(variantId ? { variantId } : {}),
    ...(godown && godown !== 'main' ? { godown } : {}),
    ...(mode === 'receive' ? { reason: 'received' as const } : {}),
    ...(mode === 'count' && take ? { take } : {}),
  };
}

/** Receiving units by serial: scanned / typed ones, or `qty` new codes made by the server. */
export function serialMoveFor(mode: SessionMode, serials: string[] | null, qty: number, variantId: string | null, key: string, godown = 'main', take?: string): StockMoveInput {
  const base = moveFor(mode, serials ? serials.length : qty, variantId, key, godown, take);
  if (!serials) return { ...base, makeCodes: true };
  const { qty: _qty, ...rest } = base;
  return { ...rest, serials };
}

/** One saved line in the session tally. */
export type SessionLine = { key: string; listingId?: string; variantId?: string | null; title: string; variantName: string; delta: number; qtyAfter: number; /** The stock change's id and how many serials it carried (unit labels). */ moveId?: string; units?: number; /** A count: the number on the shelf. */ counted?: number };

/** The latest count of this product / variant in the session, if any (lines are newest first). */
export function earlierCount(lines: SessionLine[], listingId: string, variantId: string | null): { counted: number } | null {
  const l = lines.find((x) => x.listingId === listingId && (x.variantId ?? null) === variantId && x.counted !== undefined);
  return l ? { counted: l.counted! } : null;
}

/** Received items as label requests: one label per unit that came in. Units with serials get their own QR instead. */
export const receivedLabelItems = (lines: SessionLine[]) => {
  const out = new Map<string, { listingId: string; variantId: string | null; copies: number }>();
  for (const l of lines) {
    if (!l.listingId || l.delta <= 0 || l.units) continue;
    const k = `${l.listingId}:${l.variantId ?? ''}`;
    const prev = out.get(k);
    out.set(k, { listingId: l.listingId, variantId: l.variantId ?? null, copies: (prev?.copies ?? 0) + l.delta });
  }
  return [...out.values()];
};

export function summarize(lines: SessionLine[]): { products: number; added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.delta > 0) added += l.delta;
    else removed -= l.delta;
  }
  return { products: lines.length, added, removed };
}

/** "+5" / "−2" / "no change", for the tally rows. */
export function deltaLabel(delta: number): string {
  if (delta === 0) return 'no change';
  return delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
}
