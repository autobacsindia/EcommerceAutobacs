/**
 * The customer-facing order ID, "AB-1A2B3C4D".
 *
 * MIRROR of Back-end/server/utils/invoiceFormat.js `customerOrderRef` and
 * Front-end/web/src/lib/orderRef.ts: every email, WhatsApp message, the website's
 * order and track pages, and this app show the same ID, so a customer can quote
 * one ID anywhere (pilot order #C969B00F review).
 */
export function customerOrderRef(id: string | null | undefined): string {
  const s = String(id ?? '');
  return /^[a-f0-9]{24}$/i.test(s) ? `AB-${s.slice(-8).toUpperCase()}` : '';
}
