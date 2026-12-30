/**
 * Store-wide trust / policy statements shown on product pages.
 *
 * Single source of truth — edit here to update everywhere. ONLY include claims
 * that are true for every product on autobacsindia.com. The catalog (migrated
 * from WooCommerce) has no per-product warranty / return / shipping data, so we
 * never fabricate those promises. Enable a badge below only once it is confirmed
 * accurate for the whole store.
 */

export type TrustIcon = 'CreditCard' | 'Shield' | 'Truck' | 'RotateCcw';

export interface TrustBadge {
  icon: TrustIcon;
  label: string;
}

// Verified, site-wide statements. Add { icon: 'RotateCcw', label: '7-Day Returns' }
// or a warranty badge here once those policies are confirmed for all products.
export const TRUST_BADGES: TrustBadge[] = [
  { icon: 'Shield', label: 'Genuine Products' },
  { icon: 'CreditCard', label: 'Secure Checkout' },
  { icon: 'Truck', label: 'No delivery fee' },
];

/** The shipping statement, true for whichever way delivery is charged right now. */
export function shippingStatement(chargeAtCheckout: boolean, preOrder = false): string {
  if (preOrder) return 'Freight billed with the balance';
  return chargeAtCheckout ? 'Delivery fees shown at checkout' : 'No delivery fee';
}

/** TRUST_BADGES with the shipping badge worded for the current delivery-fee mode. */
export function trustBadges(chargeAtCheckout: boolean, preOrder = false): TrustBadge[] {
  return TRUST_BADGES.map((b) => (b.icon === 'Truck' ? { ...b, label: shippingStatement(chargeAtCheckout, preOrder) } : b));
}
