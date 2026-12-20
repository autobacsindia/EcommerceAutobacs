/**
 * Checkout choices that must match the website's checkout (2026-12-19).
 * Pure functions, so `npm test` checks them.
 *
 * - Order updates: WhatsApp and email, both ticked by default, at least one
 *   must stay on (Front-end/web/src/app/checkout/page.tsx). The server sends
 *   WhatsApp updates only for an order saved with `whatsappOptIn: true`, so an
 *   app order that left the field out got no WhatsApp updates at all.
 * - Terms: unticked by default, never remembered — consent is for THIS order.
 * - Saved address → the checkout form.
 * - Razorpay's UPI buttons → the UPI app on the phone.
 */

/** Same pattern and sentences as the website. */
const UPDATES_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const NO_UPDATES_CHANNEL = 'Choose WhatsApp or email (or both) for your order updates.';
export const BAD_UPDATES_EMAIL = 'Enter a valid email address for your order updates.';

export interface UpdatesChoice {
  whatsapp: boolean;
  email: boolean;
  /** Where email updates go; prefilled with the account email. */
  emailAddress: string;
}

export function updatesProblem(c: UpdatesChoice): string | null {
  if (!c.whatsapp && !c.email) return NO_UPDATES_CHANNEL;
  if (c.email && !UPDATES_EMAIL_RE.test(c.emailAddress.trim())) return BAD_UPDATES_EMAIL;
  return null;
}

/** The fields POST /orders expects, exactly as the website sends them. */
export function updatesOrderFields(c: UpdatesChoice): {
  whatsappOptIn: boolean;
  emailUpdatesOptIn: boolean;
  updatesEmail?: string;
} {
  return {
    whatsappOptIn: c.whatsapp,
    emailUpdatesOptIn: c.email,
    ...(c.email ? { updatesEmail: c.emailAddress.trim() } : {}),
  };
}

export interface CheckoutAddress {
  fullName: string;
  phone: string;
  houseNumber: string;
  addressLine1: string;
  landmark: string;
  city: string;
  state: string;
  postalCode: string;
}

/** A saved address, as the checkout form. Missing optional fields become ''. */
export function addressFromSaved(a: {
  fullName?: string; phone?: string; houseNumber?: string; addressLine1?: string;
  landmark?: string; city?: string; state?: string; postalCode?: string;
}): CheckoutAddress {
  return {
    fullName: a.fullName ?? '',
    phone: a.phone ?? '',
    houseNumber: a.houseNumber ?? '',
    addressLine1: a.addressLine1 ?? '',
    landmark: a.landmark ?? '',
    city: a.city ?? '',
    state: a.state ?? '',
    postalCode: a.postalCode ?? '',
  };
}

/** The default saved address, else the first; null when there are none. */
export function pickStartAddress<T extends { isDefault?: boolean }>(list: readonly T[]): T | null {
  return list.find((a) => a.isDefault) ?? list[0] ?? null;
}

/** Same delivery place (ignores case and spacing): used to avoid saving a duplicate. */
export function sameAddress(a: CheckoutAddress, b: CheckoutAddress): boolean {
  const k = (x: CheckoutAddress) =>
    [x.houseNumber, x.addressLine1, x.city, x.postalCode].map((v) => v.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
  return k(a) === k(b);
}

/**
 * What the Razorpay WebView should do with a link it is about to open.
 * Web pages stay in the WebView; a UPI app link (upi://, tez://, phonepe://…)
 * must be handed to the phone, or tapping "Google Pay" does nothing.
 * Android's `intent://…#Intent;scheme=upi;…;end` becomes `upi://…`.
 */
export function paymentLinkAction(url: string): { kind: 'stay' } | { kind: 'open'; url: string } {
  const lower = url.toLowerCase();
  if (/^(https?|about|data|blob|javascript):/.test(lower)) return { kind: 'stay' };
  if (lower.startsWith('intent://')) {
    const hash = url.indexOf('#Intent;');
    const scheme = /;scheme=([^;]+);/i.exec(url)?.[1];
    if (hash > 0 && scheme) return { kind: 'open', url: `${scheme}://${url.slice('intent://'.length, hash)}` };
    return { kind: 'open', url };
  }
  return { kind: 'open', url };
}
