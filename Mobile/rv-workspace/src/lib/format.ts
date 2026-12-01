/**
 * Display-only formatting. Amounts are the server's own numbers (rupees); the
 * app never adds, rounds into, or discounts them — it only prints them.
 */

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/** 18400 → "₹18,400"; 1999.5 → "₹1,999.5"; null/NaN → "—". */
export function rupees(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  return `₹${inr.format(n)}`;
}

/** One line for an address, empty parts left out. */
export function addressLine(a: {
  houseNumber?: string; addressLine1?: string; addressLine2?: string; landmark?: string;
  city?: string; state?: string; postalCode?: string;
} | null | undefined): string {
  if (!a) return '';
  return [a.houseNumber, a.addressLine1, a.addressLine2, a.landmark, a.city, a.state, a.postalCode]
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/** A phone number the dialer accepts: digits and a leading +, nothing else. '' when unusable. */
export function dialable(phone: string | null | undefined): string {
  const raw = (phone ?? '').trim();
  if (!raw) return '';
  const plus = raw.startsWith('+') ? '+' : '';
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 6 ? `${plus}${digits}` : '';
}

/** WhatsApp wants international digits only: a 10-digit Indian number gets 91 in front. */
export function whatsappNumber(phone: string | null | undefined): string {
  const d = dialable(phone).replace('+', '');
  if (!d) return '';
  return d.length === 10 ? `91${d}` : d;
}

const STATUS_LABELS: Record<string, string> = {
  awaiting_payment: 'Awaiting payment',
  pending: 'Pending',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
  paid: 'Paid',
  failed: 'Failed',
  expired: 'Expired',
  refunded: 'Refunded',
};

/** "awaiting_payment" → "Awaiting payment"; unknown values are tidied, not hidden. */
export function statusLabel(s: string | null | undefined): string {
  if (!s) return '';
  return STATUS_LABELS[s] ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}
