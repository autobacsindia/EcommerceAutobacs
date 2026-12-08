import { isValidPinCode } from '@/lib/utils';
import type { CheckoutQuote } from '@/hooks/useCheckoutQuote';

/**
 * May a "you saved ₹X" popup speak yet? (owner, 2026-12-08: PIN code first, offer after.)
 *
 * True only when the customer has entered a valid PIN code AND the quote in hand is the
 * server's answer for that PIN. While delivery fees are on, the quote says which PIN it
 * was priced for; a quote still priced for no PIN, or for the previous one, is not it.
 * While fees are off the quote does not depend on the PIN, so a valid PIN is enough.
 *
 * Display gate only — it never changes a price.
 */
export function quoteIsForPin(quote: Pick<CheckoutQuote, 'deliveryFees'> | null | undefined, pin: string | null | undefined): boolean {
  if (!quote || !isValidPinCode(pin)) return false;
  const fees = quote.deliveryFees;
  if (!fees) return true;
  if (fees.needsPin) return false;
  return fees.pin == null || String(fees.pin).trim() === String(pin).trim();
}
