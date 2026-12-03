/**
 * The customer-facing order ID, "AB-1A2B3C4D".
 *
 * MIRROR of Back-end/server/utils/invoiceFormat.js `customerOrderRef`: every
 * customer email, WhatsApp message and the order / track pages show this same
 * ID, so a customer can quote one ID anywhere (pilot order #C969B00F review:
 * "the customer couldn't find the order ID").
 */
export function customerOrderRef(id: string | null | undefined): string {
  const s = String(id ?? '');
  return /^[a-f0-9]{24}$/i.test(s) ? `AB-${s.slice(-8).toUpperCase()}` : '';
}
