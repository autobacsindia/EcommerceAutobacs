import type { CheckoutQuote, QuoteLine } from '@/hooks/useCheckoutQuote';

/**
 * The SERVER's price for one cart line: the unit price and line total that the
 * quote's subtotal is the sum of.
 *
 * The cart and checkout print these instead of the price a line was stored with when
 * it was added. That stored price goes stale as soon as the catalogue price is edited,
 * which left lines that did not add up to the (correctly re-priced) total.
 *
 * Kept out of hooks/useCheckoutQuote.ts on purpose: many page tests replace that module
 * wholesale with a fake hook, and a helper living there would vanish with it.
 */
export function findQuoteLine(
  quote: Pick<CheckoutQuote, 'lines'> | null | undefined,
  productId: string,
  variantId?: string | null,
): QuoteLine | null {
  return quote?.lines?.find(
    (l) => l.product === productId && (l.variantId ?? null) === (variantId ?? null),
  ) ?? null;
}

/** A catalogue price change on a cart line, as decided by the server (rupees per unit). */
export interface CartPriceChange { from: number; to: number }

/**
 * What to print for a line, most authoritative first:
 *   1. the quote's line (current price incl. any festival offer, and the line total);
 *   2. before the quote lands — or from an API that predates `lines` — the server's
 *      current catalogue price when it has flagged a change, else the stored price.
 * Every figure comes from the server; the only arithmetic left is the pre-quote
 * placeholder total, which the quote replaces as soon as it arrives.
 */
export function resolveLinePrice(
  quote: Pick<CheckoutQuote, 'lines' | 'festivalOfferLines'> | null | undefined,
  item: {
    product: { _id: string; price?: number };
    variantId?: string | null;
    quantity: number;
    price?: number;
    priceChange?: CartPriceChange | null;
  },
): { unitPrice: number; lineTotal: number } {
  const line = findQuoteLine(quote, item.product._id, item.variantId);
  if (line) return { unitPrice: line.unitPrice, lineTotal: line.lineTotal };

  const offer = quote?.festivalOfferLines?.find(
    (l) => l.product === item.product._id && (l.variantId ?? null) === (item.variantId ?? null),
  );
  const unitPrice = offer?.finalPrice ?? item.priceChange?.to ?? item.price ?? item.product.price ?? 0;
  return { unitPrice, lineTotal: unitPrice * item.quantity };
}
