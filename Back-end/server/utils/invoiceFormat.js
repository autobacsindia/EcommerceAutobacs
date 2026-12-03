/**
 * Pure formatting for the invoice number series — shared by the PDF generator
 * (services/invoiceService.js) and the confirmation email (utils/emailTemplates.js)
 * so both render the same identifier. No DB / heavy deps here.
 *
 * The underlying number is the sequential `order.invoiceNo` (assigned from the
 * "invoice" Counter). These env vars only dress up its presentation:
 *   COMPANY_INVOICE_PREFIX  e.g. "INV-"
 *   COMPANY_INVOICE_PAD     zero-pad width, e.g. 6 → "000059"
 * Defaults (blank/0) yield a plain integer ("59"), matching the reference invoice.
 */
const INVOICE_PREFIX = process.env.COMPANY_INVOICE_PREFIX || '';
const INVOICE_PAD = Number(process.env.COMPANY_INVOICE_PAD || 0);

/** Legacy fallback for orders that never had a sequential number assigned. */
const legacyRef = (order) => `AB-${order._id.toString().slice(-8).toUpperCase()}`;

/** Human-facing invoice number for display (sequential, with optional prefix/pad). */
export const formatInvoiceNumber = (order) => {
  if (order.invoiceNo == null) return legacyRef(order);
  const n = INVOICE_PAD > 0 ? String(order.invoiceNo).padStart(INVOICE_PAD, '0') : String(order.invoiceNo);
  return `${INVOICE_PREFIX}${n}`;
};

/** Attachment / download filename, e.g. "invoice-59.pdf" (matches the reference). */
export const invoiceFileName = (order) =>
  `invoice-${order.invoiceNo != null ? order.invoiceNo : order._id.toString().slice(-8).toUpperCase()}.pdf`;

/**
 * The customer-facing order ID, "AB-1A2B3C4D" — the one every customer email,
 * WhatsApp message and the order / track pages show, so a customer can quote one
 * ID everywhere (pilot order #C969B00F: "the customer couldn't find the order ID").
 * Accepts an order document, a populated ref, or a bare id. '' when there is none.
 */
export const customerOrderRef = (orderOrId) => {
  const id = orderOrId && typeof orderOrId === 'object' && '_id' in orderOrId ? orderOrId._id : orderOrId;
  const s = id == null ? '' : String(id);
  return /^[a-f0-9]{24}$/i.test(s) ? `AB-${s.slice(-8).toUpperCase()}` : '';
};

/** Order reference shown on the invoice: WooCommerce number for migrated orders, else the _id suffix. */
export const orderNumber = (order) =>
  order.wpId ? `#${order.wpId}` : `#${order._id.toString().slice(-8).toUpperCase()}`;
