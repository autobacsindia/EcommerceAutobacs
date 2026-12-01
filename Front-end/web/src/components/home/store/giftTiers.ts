import type { StoreProduct } from './storeData';

/**
 * Budget bands for the festive "Gift for your car" section, in rupees.
 * A product priced exactly at a limit belongs to the band ABOVE it, so
 * "Under ₹5,000" never shows a ₹5,000 product.
 */
export const GIFT_BAND_LIMITS = [5000, 15000] as const;

export interface GiftTier {
  /** 0 = under the first limit, 1 = between, 2 = at or above the second. */
  band: 0 | 1 | 2;
  products: StoreProduct[];
}

/** Fewer than this many products and a band is left out rather than shown half-empty. */
const MIN_PER_TIER = 2;
/** Fewer than this many bands and the whole section is left out. */
const MIN_TIERS = 2;

export function giftBand(price: number): 0 | 1 | 2 {
  if (price < GIFT_BAND_LIMITS[0]) return 0;
  if (price < GIFT_BAND_LIMITS[1]) return 1;
  return 2;
}

// Same sum as storeData's discountPct, kept here: FestiveHome (a client component)
// imports this file, and storeData is server-only.
const discountPct = (p: StoreProduct) =>
  p.originalPrice && p.originalPrice > p.price ? (1 - p.price / p.originalPrice) * 100 : 0;
const hasPrice = (p: StoreProduct) => typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0;

/**
 * Sorts products from the home page's existing shelves into budget bands.
 *
 * Pure display grouping: it reads the catalogue's own `price` (already fetched
 * for the shelves) and never computes or changes one. Pools are taken in the
 * order given, so earlier pools (deals) win a place over later ones, and a
 * product that sits in two pools appears once.
 *
 * `topUp` fills a band the pools left short (the live Christmas home page showed
 * 3 under ₹15,000 and a hole in the 2×2 grid, 2026-12-01): the pools are only
 * products not already on screen, and the hero, deals row and Premium Picks had
 * taken the rest. Top-ups are in stock, best discount first, and may repeat a
 * product shown elsewhere on the page — a repeat reads better than a gap.
 *
 * Each band then shows an EVEN count (4, else 2): the grid is 2 or 4 across at
 * every width, so an odd count always leaves an empty slot.
 *
 * Returns [] when there is not enough to fill at least two bands — an empty or
 * one-band "gift guide" looks broken, so the section simply does not render.
 */
export function buildGiftTiers(pools: StoreProduct[][], perTier = 4, topUp: StoreProduct[] = []): GiftTier[] {
  const seen = new Set<string>();
  const bands: StoreProduct[][] = [[], [], []];
  const place = (p: StoreProduct) => {
    if (seen.has(p.id) || !hasPrice(p)) return;
    const b = bands[giftBand(p.price)];
    if (b.length >= perTier) return;
    seen.add(p.id);
    b.push(p);
  };
  for (const pool of pools) for (const p of pool) place(p);
  if (bands.some((b) => b.length < perTier)) {
    const extra = topUp
      .filter((p) => p.stock !== 'out')
      .map((p, i) => ({ p, i, off: discountPct(p) }))
      .sort((a, b) => b.off - a.off || a.i - b.i)
      .map((x) => x.p);
    for (const p of extra) place(p);
  }
  const tiers = bands
    .map((products, band) => ({ band: band as 0 | 1 | 2, products: products.slice(0, products.length - (products.length % 2)) }))
    .filter((t) => t.products.length >= MIN_PER_TIER);
  return tiers.length >= MIN_TIERS ? tiers : [];
}
