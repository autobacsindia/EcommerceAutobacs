import type { CheckoutQuote } from '@/hooks/useCheckoutQuote';

/**
 * Why the server gives no discount for the coupon that is on the cart, or null.
 *
 * For a coupon that was fine when applied and is not any more (e.g. items were removed
 * and the cart fell below its minimum). The sentence is the server's, shown as-is.
 *
 * - Only a quote that priced THIS code counts: `quote` still describes the previous code
 *   while a new one is being priced (see `quotedCouponCode` in useCheckoutQuote).
 * - 'affiliate_no_discount' is not a refusal: the order goes through and the code still
 *   credits whoever referred the customer.
 */
export function couponRefusal(
  quote: Pick<CheckoutQuote, 'couponError' | 'couponErrorCode'> | null | undefined,
  quotedCouponCode: string | null | undefined,
  cartCouponCode: string | null | undefined,
): string | null {
  if (!cartCouponCode || quotedCouponCode !== cartCouponCode) return null;
  if (!quote?.couponError || quote.couponErrorCode === 'affiliate_no_discount') return null;
  return quote.couponError;
}
