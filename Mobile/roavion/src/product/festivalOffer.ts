/**
 * Festival (Diwali / Black Friday / Christmas) price offer — DISPLAY mirror.
 *
 * ⚠️ Display only. The server charges: cart and checkout totals and the Razorpay
 * amount come from POST /checkout/quote and order creation
 * (Back-end/server/utils/festivalOffer.js). The product API does NOT send the offer
 * price, so the website works it out in the browser with this exact function
 * (Front-end/web/src/lib/festival/festivalOffer.ts) and the app does the same, so the
 * product page shows the price the checkout will charge.
 *
 * All three copies run the SAME case tables (Back-end/server/tests/fixtures/
 * festivalOfferCases.json, festivalVariantSettingCases.json) — see
 * __tests__/festivalOffer.test.mjs — so they cannot drift. The tier ladder itself
 * comes from the server (GET /festival-offer/active), never hard-coded here.
 *
 * Pure: no React, no clock unless passed in.
 */

export interface FestivalOfferTier { minPaise: number; percent: number }

/** GET /festival-offer/active. Null = off or ended. */
export interface PublicFestivalOffer {
  code: string;
  startsAt: string | null;
  endsAt: string | null;
  live: boolean;
  tiers: FestivalOfferTier[];
}

export interface FestivalOfferResult {
  code: string;
  percent: number;
  /** The price before the offer — the current selling price the % was taken from. */
  basePrice: number;
  /** What one unit costs with the offer — whole rupees. */
  finalPrice: number;
  /** basePrice − finalPrice. */
  discount: number;
}

/** A product's override; absent = Automatic (the tier ladder). */
export interface FestivalOfferSetting { mode: 'none' | 'custom'; percent?: number }

/** A per-model override. No entry = the model follows the product's setting. */
export interface FestivalVariantSetting { variantId: string; mode: 'auto' | 'none' | 'custom'; percent?: number }

export interface FestivalSettingSource {
  festivalOfferSetting?: FestivalOfferSetting | null;
  festivalOfferVariantSettings?: FestivalVariantSetting[] | null;
}

export const FESTIVAL_CUSTOM_PERCENT_MIN = 1;
export const FESTIVAL_CUSTOM_PERCENT_MAX = 30;

const toPaise = (rupees: number) => Math.round((Number(rupees) || 0) * 100);
const fromPaise = (paise: number) => Math.round(Number(paise) || 0) / 100;

/** The % a base price (paise) earns: the LAST tier whose minPaise it reaches. */
export function tierPercentForPaise(basePaise: number, tiers: FestivalOfferTier[]): number {
  if (!Number.isFinite(basePaise) || basePaise <= 0) return 0;
  let percent = 0;
  for (const t of [...tiers].sort((a, b) => a.minPaise - b.minPaise)) {
    if (basePaise >= t.minPaise) percent = t.percent;
  }
  return percent;
}

/** Whole numbers in the allowed range only — mirrors the server's isValidCustomPercent. */
export function isValidCustomPercent(percent: unknown): percent is number {
  return Number.isInteger(percent)
    && (percent as number) >= FESTIVAL_CUSTOM_PERCENT_MIN
    && (percent as number) <= FESTIVAL_CUSTOM_PERCENT_MAX;
}

/** A setting that is present but invalid means no offer. */
function offerPercentForSetting(
  basePaise: number,
  setting: FestivalOfferSetting | null | undefined,
  tiers: FestivalOfferTier[],
): number {
  if (setting == null) return tierPercentForPaise(basePaise, tiers);
  return setting.mode === 'custom' && isValidCustomPercent(setting.percent) ? setting.percent : 0;
}

/**
 * An EXTRA % on top of the current selling price, tiered by that selling price,
 * rounded down to whole rupees. The M.R.P. plays no part.
 */
export function applyFestivalOffer(
  { unitPrice, setting = null }: { unitPrice: number; setting?: FestivalOfferSetting | null },
  tiers: FestivalOfferTier[],
  code = 'diwali',
): FestivalOfferResult | null {
  const basePaise = toPaise(unitPrice);
  if (!Number.isFinite(basePaise) || basePaise <= 0) return null;

  const percent = offerPercentForSetting(basePaise, setting, tiers);
  if (percent <= 0) return null;

  const rawPaise = Math.floor((basePaise * (100 - percent)) / 100);
  const finalPaise = Math.floor(rawPaise / 100) * 100;
  if (finalPaise <= 0 || finalPaise >= basePaise) return null;

  return {
    code,
    percent,
    basePrice: fromPaise(basePaise),
    finalPrice: fromPaise(finalPaise),
    discount: fromPaise(basePaise - finalPaise),
  };
}

/**
 * Which setting prices this unit (mirror of the server's resolveFestivalSetting).
 * null = Automatic. An invalid model entry → no offer; an entry for another model
 * never matches.
 */
export function resolveFestivalSetting(
  product: FestivalSettingSource | null | undefined,
  variantId?: string | null,
): FestivalOfferSetting | null {
  const productSetting = product?.festivalOfferSetting ?? null;
  if (variantId == null) return productSetting;
  const entries = Array.isArray(product?.festivalOfferVariantSettings) ? product!.festivalOfferVariantSettings! : [];
  const entry = entries.find((e) => e && String(e.variantId) === String(variantId));
  if (!entry) return productSetting;
  if (entry.mode === 'auto') return null;
  if (entry.mode === 'none') return { mode: 'none' };
  if (entry.mode === 'custom' && isValidCustomPercent(entry.percent)) return { mode: 'custom', percent: entry.percent };
  return { mode: 'none' };
}

export interface FestivalRangeProduct extends FestivalSettingSource {
  price?: number;
  priceMin?: number;
  priceMax?: number;
  variants?: { _id: string; price: number }[] | null;
}

export interface FestivalRange {
  min: number;
  max: number;
  minOffer: FestivalOfferResult | null;
  anyOffer: boolean;
}

/**
 * "From ₹X" of a variable product in offer prices: every model priced with its OWN
 * setting and the real min/max taken (with per-model choices the offer is not
 * monotonic). Without the model list it falls back to the product ladder on
 * priceMin/priceMax — unless models have their own choices, then the normal range.
 */
export function festivalPriceRange(
  product: FestivalRangeProduct,
  tiers: FestivalOfferTier[],
  code = 'diwali',
): FestivalRange {
  const priceMin = product.priceMin ?? product.price ?? 0;
  const priceMax = product.priceMax ?? product.price ?? 0;
  const variants = (product.variants ?? []).filter((v) => v && typeof v.price === 'number' && v.price > 0);
  if (variants.length === 0) {
    if ((product.festivalOfferVariantSettings?.length ?? 0) > 0) {
      return { min: priceMin, max: priceMax, minOffer: null, anyOffer: false };
    }
    const lo = applyFestivalOffer({ unitPrice: priceMin, setting: product.festivalOfferSetting }, tiers, code);
    const hi = applyFestivalOffer({ unitPrice: priceMax, setting: product.festivalOfferSetting }, tiers, code);
    return { min: lo?.finalPrice ?? priceMin, max: hi?.finalPrice ?? priceMax, minOffer: lo, anyOffer: !!(lo || hi) };
  }
  let best: { price: number; offer: FestivalOfferResult | null } | null = null;
  let max = 0;
  let anyOffer = false;
  for (const v of variants) {
    const offer = applyFestivalOffer({ unitPrice: v.price, setting: resolveFestivalSetting(product, v._id) }, tiers, code);
    const price = offer ? offer.finalPrice : v.price;
    if (offer) anyOffer = true;
    if (!best || price < best.price) best = { price, offer };
    if (price > max) max = price;
  }
  return { min: best!.price, max, minOffer: best!.offer, anyOffer };
}

/**
 * "You save" for one unit against the M.R.P.: the sale discount PLUS the offer
 * discount. With no M.R.P. above the pre-offer price, just the offer discount.
 */
export function totalSavingFromMrp(
  offer: Pick<FestivalOfferResult, 'basePrice' | 'discount'>,
  mrp?: number | null,
): number {
  const basePaise = toPaise(offer.basePrice);
  const finalPaise = basePaise - toPaise(offer.discount);
  const mrpPaise = typeof mrp === 'number' ? toPaise(mrp) : 0;
  return fromPaise((mrpPaise > basePaise ? mrpPaise : basePaise) - finalPaise);
}

/** Live at `now`? Start inclusive, end exclusive — the same rule as the backend. */
export function isOfferLive(offer: PublicFestivalOffer | null | undefined, now: number = Date.now()): boolean {
  if (!offer) return false;
  const start = offer.startsAt ? Date.parse(offer.startsAt) : NaN;
  const end = offer.endsAt ? Date.parse(offer.endsAt) : NaN;
  if (!Number.isNaN(start) && start > now) return false;
  if (!Number.isNaN(end) && end <= now) return false;
  return true;
}

/** Milliseconds until the offer next flips (start or end), or null if never. */
export function msUntilOfferBoundary(offer: PublicFestivalOffer | null | undefined, now: number = Date.now()): number | null {
  if (!offer) return null;
  const times = [offer.startsAt, offer.endsAt]
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter((t) => !Number.isNaN(t) && t > now);
  return times.length ? Math.min(...times) - now : null;
}

/**
 * The offer to show this shopper, or null. Business (B2B) accounts get no website
 * offers (owner 2026-11-30) — the server charges them the normal price, so the app
 * must not show them an offer price either.
 */
export function offerForShopper(
  offer: PublicFestivalOffer | null | undefined,
  { business, now = Date.now() }: { business: boolean; now?: number },
): PublicFestivalOffer | null {
  if (business || !offer || !Array.isArray(offer.tiers)) return null;
  return isOfferLive(offer, now) ? offer : null;
}

/** Words for the offer, from the store's festival theme (website lib/festival/themes.ts). */
const OFFER_WORDS: Record<string, { icon: string; name: string; before: string; event: string | null }> = {
  diwali: { icon: '🪔', name: 'Diwali offer', before: 'Before Diwali', event: null },
  blackfriday: { icon: '🏷️', name: 'Black Friday offer', before: 'Before Black Friday', event: 'Black Friday' },
  christmas: { icon: '🎄', name: 'Christmas offer', before: 'Before Christmas', event: 'Christmas' },
};

/**
 * The label beside an offer price. Follows the live festival THEME (its date window);
 * outside one, the website falls back to the Diwali words, and so does the app.
 */
export function offerLabel(themeKey: string | null | undefined, themeLive: boolean): { icon: string; name: string; before: string } {
  const w = (themeLive && themeKey && OFFER_WORDS[themeKey]) || OFFER_WORDS.diwali;
  return { icon: w.icon, name: w.name, before: w.before };
}

/** "Black Friday" / "Christmas" for a sale-event code, else "Festive" (website saleEventName). */
export function saleEventName(code: string | null | undefined): string {
  return (code && OFFER_WORDS[code]?.event) || 'Festive';
}
