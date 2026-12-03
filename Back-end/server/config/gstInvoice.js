/**
 * The real GST invoice that Accounts uploads for a dispatched order
 * (services/gstInvoiceService.js).
 */

/** Legal seller printed in the customer email. Autobacs is the platform; Roavion sells. */
export const GST_INVOICE_SELLER = 'Roavion Automotive Pvt. Ltd.';

/** One PDF. A Zoho invoice is ~100 KB; 10 MB leaves room for a scanned copy. */
export const GST_INVOICE_MAX_BYTES = 10 * 1024 * 1024;

/** A PRIVATE prefix: nested under `invoices` in storage/assetScope.js PRIVATE_PREFIXES. */
export const GST_INVOICE_FOLDER = 'invoices/gst';

/** Order statuses that mean "left our hands": the invoice can be uploaded. */
export const DISPATCHED_STATUSES = Object.freeze(['shipped', 'delivered', 'returned']);

/**
 * The "waiting for an invoice" list starts here, so years of orders from before
 * this workflow (2026-12) do not drown the list. Uploading still works on any
 * dispatched order.
 */
export const GST_INVOICE_PENDING_SINCE = new Date('2026-11-01T00:00:00+05:30');

export const GST_INVOICE_PAGE_SIZE = 25;
export const GST_INVOICE_NUMBER_MAX = 40;
export const GST_INVOICE_HISTORY_MAX = 100;

/**
 * Dispatched, no GST invoice uploaded, placed since `since` (never before
 * GST_INVOICE_PENDING_SINCE). Served by the { status, createdAt } index.
 */
export const gstInvoiceWaitingQuery = (since = GST_INVOICE_PENDING_SINCE) => ({
  status: { $in: DISPATCHED_STATUSES },
  createdAt: { $gte: since > GST_INVOICE_PENDING_SINCE ? since : GST_INVOICE_PENDING_SINCE },
  source: { $ne: 'woocommerce' },
  'gstInvoice.uploadedAt': { $exists: false },
});
