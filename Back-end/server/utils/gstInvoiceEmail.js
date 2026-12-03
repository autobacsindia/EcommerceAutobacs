/**
 * The email that carries the GST invoice Accounts uploaded (services/gstInvoiceService.js).
 * The order ID is in the subject and the body so the customer can match it to their order.
 */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** "2026-12-03" → "3 Dec 2026". */
export const invoiceDateText = (ymd) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
};

export function gstInvoiceEmail({ orderRef, customerName, invoiceNumber, invoiceDate, seller }) {
  const name = String(customerName || '').trim() || 'there';
  const dateText = invoiceDateText(invoiceDate);
  const subject = `GST invoice for your order ${orderRef}`;
  const text = `Hi ${name},

Your GST invoice for order ${orderRef} is attached as a PDF.

Order ID: ${orderRef}
Invoice number: ${invoiceNumber}
Invoice date: ${dateText}
Sold by: ${seller}

You can also download it any time from your order page on our website.

Thank you for shopping with us.
Autobacs India`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222;">
    <p>Hi ${esc(name)},</p>
    <p>Your GST invoice for order <strong>${esc(orderRef)}</strong> is attached as a PDF.</p>
    <table style="border-collapse:collapse;margin:12px 0;font-size:14px;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Order ID</td><td style="padding:4px 0;"><strong>${esc(orderRef)}</strong></td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Invoice number</td><td style="padding:4px 0;">${esc(invoiceNumber)}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Invoice date</td><td style="padding:4px 0;">${esc(dateText)}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Sold by</td><td style="padding:4px 0;">${esc(seller)}</td></tr>
    </table>
    <p>You can also download it any time from your order page on our website.</p>
    <p>Thank you for shopping with us.<br>Autobacs India</p>
  </div>`;
  return { subject, text, html };
}
