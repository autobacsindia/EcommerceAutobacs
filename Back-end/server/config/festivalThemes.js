/**
 * Festival themes the storefront knows how to draw.
 *
 * The backend only stores WHICH theme is switched on and WHEN; the colours, icons
 * and copy live in the frontend's single theme config (src/lib/festival/themes.ts).
 * This allowlist keeps the two in step: a key the storefront has no artwork for
 * is rejected at save time instead of silently rendering nothing.
 *
 * Adding Christmas/Onam/Holi = add the key here AND its entry in themes.ts.
 * Only one theme is on at a time (the admin picks which).
 */
export const FESTIVAL_THEME_KEYS = Object.freeze(['diwali', 'blackfriday', 'christmas', 'newyear']);

/**
 * The Black Friday event. It is the festival theme switched to this key (or to
 * another SALE_EVENT_THEME_KEYS entry, e.g. Christmas) — there
 * is no second switch — so "Black Friday is on" can never disagree with what the
 * storefront is showing. Read it through festivalThemeService.isBlackFridayActive()
 * (server) or `events.blackFriday` on GET /festival-theme/active (storefront).
 */
export const BLACK_FRIDAY_THEME_KEY = 'blackfriday';

/**
 * Themes that run the ₹0-delivery-fee SALE EVENT (the Black Friday offer). Christmas
 * 2026 keeps Black Friday's offers exactly (owner, 2026-12-01): same switch, same
 * FestivalOffer settings, same server-side fee waiver — only the look and the name
 * change. New Year 2027 carries the same offer on to 10 January (owner, 2026-12-31).
 * A theme outside this list can never switch the fee waiver on.
 */
export const SALE_EVENT_THEME_KEYS = Object.freeze([BLACK_FRIDAY_THEME_KEY, 'christmas', 'newyear']);

/** Customer-facing event names, keyed by the code snapshotted on the order. */
const SALE_EVENT_NAMES = Object.freeze({ blackfriday: 'Black Friday', christmas: 'Christmas', newyear: 'New Year' });

/**
 * "Black Friday" / "Christmas" for an order's fee-offer code. Orders placed before
 * Christmas carry 'blackfriday' and keep saying Black Friday; an unknown code falls
 * back to a neutral name rather than a wrong one.
 */
export function saleEventName(code) {
  return SALE_EVENT_NAMES[code] || 'Festive';
}

export const DEFAULT_FESTIVAL_THEME_KEY = 'diwali';
