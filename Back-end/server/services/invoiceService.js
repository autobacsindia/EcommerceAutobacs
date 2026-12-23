/**
 * ORDER SUMMARY + PAYMENT RECEIPT PDFs (formerly the "invoice").
 *
 * Owner decision, Dec 2026: the website does NOT issue invoices. The legal seller is
 * Roavion Automotive Pvt. Ltd.; Accounts raise the GST invoice manually (Zoho) after
 * dispatch. What the website sends and lets customers download is:
 *   • an ORDER SUMMARY for an order (confirmation email + "Download order summary"),
 *   • a PAYMENT RECEIPT for a paid extra charge.
 * Neither carries an invoice number, a GSTIN or a tax row. Both say plainly that they
 * are not a tax invoice and that the GST invoice follows after dispatch.
 *
 * The old invoice-number path (assignInvoiceNumber, the "invoice" counter, the
 * invoiceNo/invoiceUrl fields on Order) is no longer called for new documents and is
 * kept only so old orders still read. It is safe to delete once Accounts' invoice
 * upload replaces it. The file keeps its name so git history stays readable.
 */
/**
 * Invoice Service
 *
 * Generates a PDF invoice/receipt from an already-paid Order and emails it to the
 * customer. Runs off the BullMQ notifications queue (job `send-order-invoice`),
 * never in the request path — PDF generation is CPU work and email is slow.
 *
 * Money: every amount on the Order is already stored in rupees by
 * services/pricingService.js (the single source of truth). This service does NOT
 * re-price — it only formats what the Order already carries.
 *
 * Storage is optional: the PDF is always attached to the email. When
 * INVOICE_STORE_CLOUDINARY=true it is also uploaded to Cloudinary (resource_type
 * 'raw') so it can be re-downloaded later; failure to upload never blocks the email.
 */

import PDFDocument from 'pdfkit';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { putPrivateAsset } from './storage/privateUploads.js';
import orderRepository from '../repositories/orderRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import emailHandler from './emailHandler.js';
import { companyInfo } from '../config/company.js';
import { statesMatch } from '../config/gstStates.js';
import counterRepository from '../repositories/counterRepository.js';
import { variantDisplayName } from '../utils/orderLines.js';
import { formatInvoiceNumber, invoiceFileName, orderNumber as invoiceOrderNumber, customerOrderRef } from '../utils/invoiceFormat.js';
import { formatLongDateIST } from '../utils/datetime.js';
import paymentRepository from '../repositories/paymentRepository.js';
import { describeEmiPlan } from '../utils/paymentMethodDetails.js';
import { discountLabel } from '../utils/quoteDiscount.js';
import { deliveryFeeBreakdown } from '../utils/deliveryFeeBreakdown.js';
import { saleEventName } from '../config/festivalThemes.js';
import { streetLines } from '../utils/deliveryAddress.js';
import { orderUpdatesEmailTo, emailUpdatesOptedOut } from '../utils/orderUpdatesEmail.js';

/**
 * The order's delivery estimate for the email, or null. Loaded lazily: the estimator
 * pulls in the catalogue and delivery-fee services, which an email path should not
 * load at import time. Never throws — an estimate must not block an email.
 */
const emailDeliveryEstimate = (order) => import('./deliveryEstimateService.js')
  .then((m) => m.orderDeliveryEstimate(order))
  .catch((err) => {
    console.warn(`[DeliveryEstimate] order ${order?._id}: ${err?.message}`);
    return null;
  });

/** "Ships from / Ships to" for the email, or null (switched off). Never blocks the email. */
const emailShipsFrom = (order) => import('./shipsFromView.js')
  .then((m) => m.shipsFromForCustomer(order))
  .catch((err) => {
    console.warn(`[ShipsFrom] order ${order?._id}: ${err?.message}`);
    return null;
  });

/** Payment enum → invoice-facing label. */
const PAYMENT_METHOD_LABELS = {
  credit_card: 'Credit Card',
  debit_card: 'Debit Card',
  upi: 'UPI',
  net_banking: 'Net Banking',
  wallet: 'Wallet',
  cod: 'Cash on Delivery',
};

/**
 * Resolve what to print on the "Payment Method" line.
 *
 * This used to be the hardcoded string "Credit Card/Debit Card/NetBanking/UPI" on every
 * invoice — an accurate-by-vagueness placeholder that told the customer nothing and, on
 * an EMI order, actively obscured the arrangement they are being billed interest on.
 *
 * Falls back to that original string when there is no payment row to read (legacy and
 * offline orders), so no existing invoice regresses.
 *
 * @param {Object} order - Order document; `payment` may be an id or a populated doc
 * @returns {Promise<{label: string, emiNote?: string}>}
 */
const resolvePaymentLine = async (order) => {
  const GENERIC = 'Credit Card/Debit Card/NetBanking/UPI';
  if (!order?.payment) return { label: GENERIC, generic: true };

  let payment = order.payment;
  if (typeof payment !== 'object' || !payment.paymentMethod) {
    // Best-effort: an unreadable payment row must never fail an invoice render.
    try {
      payment = await paymentRepository.findById(payment._id || payment);
    } catch {
      return { label: GENERIC, generic: true };
    }
  }
  if (!payment?.paymentMethod) return { label: GENERIC, generic: true };

  const emiLabel = describeEmiPlan(payment);
  if (emiLabel) {
    return {
      label: emiLabel,
      emiNote:
        'Interest and any cancellation charges on this EMI plan are levied by your bank ' +
        'and are not part of this amount.',
    };
  }

  const label = PAYMENT_METHOD_LABELS[payment.paymentMethod]
    || payment.methodDetails?.rawMethod
    || GENERIC;
  if (label === GENERIC) return { label, generic: true };

  // Card network/last4 when we have them — turns "Credit Card" into something the
  // customer can match against their statement.
  const { cardNetwork, cardLast4 } = payment.methodDetails || {};
  if (cardLast4 && (payment.paymentMethod === 'credit_card' || payment.paymentMethod === 'debit_card')) {
    return { label: `${label} · ${cardNetwork ? `${cardNetwork} ` : ''}••••${cardLast4}` };
  }
  return { label };
};

/**
 * The notice printed on EVERY order summary and payment receipt.
 *
 * It replaces the old "Not a GST tax invoice" legend: the document no longer looks
 * like an invoice at all (no invoice number, no GSTIN, no tax row), and the notice
 * tells the customer where the real one comes from. Exported so tests assert the
 * exact wording and the email reuses it verbatim.
 */
export const SUMMARY_NOTICE_TITLE = 'This is an order summary, not a tax invoice.';
export const RECEIPT_NOTICE_TITLE = 'This is a payment receipt, not a tax invoice.';
export const GST_INVOICE_NOTE = 'Prices include GST. Your GST invoice will be emailed after dispatch.';

/** "Order summary" or "Payment receipt" — the document's own name, in every place it is shown. */
export const documentTitle = (order) => (order?.extraChargeReceipt ? 'PAYMENT RECEIPT' : 'ORDER SUMMARY');

/** Attachment / download filename: "order-summary-AB-1A2B3C4D.pdf" (or "payment-receipt-…"). */
export const summaryFileName = (order) => {
  const ref = order?.receiptRef || customerOrderRef(order) || 'order';
  return `${order?.extraChargeReceipt ? 'payment-receipt' : 'order-summary'}-${ref}.pdf`;
};

/**
 * Who the receipt is addressed to, and where it was delivered.
 *
 * Pure, and exported, because the PDF itself is close to untestable: pdfkit
 * subsets its embedded font, so asserting on extracted PDF text is unreliable.
 * Keeping the decision here means the interesting part — WHICH name, WHICH
 * address, whether a GSTIN line appears at all — is asserted directly, and the
 * PDF test only has to prove it still renders.
 *
 * An enterprise order bills the registered entity at the address tied to its
 * GSTIN and may ship somewhere else entirely (routinely a different state in
 * B2B), so `shipTo` is populated only when the two genuinely differ. Individual
 * orders and the ~1,500 legacy orders with no `buyer` key fall through to
 * exactly the previous behaviour.
 *
 * @param {object} order
 * @param {object|null} user
 * @returns {{name: string, lines: string[], shipTo: string[]|null}}
 */
export const buildBillToLines = (order, user) => {
  const addr = order?.shippingAddress || {};
  const buyer = order?.buyer || {};
  const isEnterprise = buyer.type === 'enterprise';
  const billing = isEnterprise ? (buyer.billingAddress || {}) : addr;
  const recipientEmail = user?.email || order?.guestEmail;

  const name = (isEnterprise && buyer.legalName) || addr.fullName || user?.name || 'Customer';

  const lines = [
    // houseNumber/landmark only exist on a delivery address; an enterprise
    // bill-to has none, so streetLines gives its two old lines unchanged.
    ...streetLines(billing),
    [billing.city, billing.postalCode].filter(Boolean).join(' ') || null,
    billing.state,
    // Directly under the registered name, so it reads as an attribute of the
    // entity being billed rather than of the seller (whose GSTIN is in the
    // header block above).
    isEnterprise && buyer.gstin ? `GSTIN: ${buyer.gstin}` : null,
    recipientEmail,
    billing.phone || addr.phone,
    addr.alternatePhone ? `Alt. phone: ${addr.alternatePhone}` : null,
  ].filter(Boolean);

  /*
    The STATE has to be part of this comparison, not just the street lines.

    A buyer who ticks "billing same as delivery" sends the delivery street, city
    and PIN — but the server overwrites the state from their GSTIN. So a Kerala
    delivery address on a Maharashtra registration was printed as
    "Kochi 682011 / Maharashtra": an address that exists nowhere, with no
    delivered-to block to explain it, because the three fields being compared all
    matched.

    `statesMatch` is lenient about free text ("MH" is Maharashtra) and reports a
    difference whenever it cannot tell — which only ever ADDS the delivery block,
    never removes information.
  */
  const shipDiffers = isEnterprise && (
    // "Same as delivery" sends the house number folded into the bill-to's
    // first line ("Flat 4B, MG Road") — a bill-to has no house-number field.
    (billing.addressLine1 !== addr.addressLine1
      && billing.addressLine1 !== [addr.houseNumber, addr.addressLine1].filter(Boolean).join(', '))
    || billing.city !== addr.city
    || billing.postalCode !== addr.postalCode
    || !statesMatch(addr.state, billing.state)
  );

  return {
    name,
    lines,
    shipTo: shipDiffers
      ? [
        addr.fullName,
        ...streetLines(addr),
        [addr.city, addr.postalCode].filter(Boolean).join(' ') || null,
        addr.state,
      ].filter(Boolean)
      : null,
  };
};

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Bundled Unicode font (ships in the Docker image via `COPY . .`) ────────────
// pdfkit's built-in Helvetica is WinAnsi-only and lacks the ₹ (U+20B9) glyph, so
// invoices need an embedded TrueType font. DejaVu Sans is redistributable and
// pdfkit subsets it on embed (only the used glyphs land in the PDF). If the files
// are ever missing we degrade to Helvetica + an "Rs." prefix rather than crash.
const FONT_DIR = join(__dirname, '..', 'assets', 'fonts');
let unicodeFonts = null;
try {
  unicodeFonts = {
    regular: readFileSync(join(FONT_DIR, 'DejaVuSans.ttf')),
    bold: readFileSync(join(FONT_DIR, 'DejaVuSans-Bold.ttf')),
  };
} catch (err) {
  console.warn(`[Invoice] Unicode fonts unavailable, falling back to Helvetica/Rs.: ${err.message}`);
}
const HAS_UNICODE = Boolean(unicodeFonts);
const FONT = HAS_UNICODE ? 'body' : 'Helvetica';
const FONT_BOLD = HAS_UNICODE ? 'bold' : 'Helvetica-Bold';
const CURRENCY = HAS_UNICODE ? '₹' : 'Rs.';

/**
 * The PDF fonts, shared with the sales quotation (services/quotationService.js)
 * so both documents render ₹ and Indian names the same way. Read-only.
 */
export const pdfFonts = Object.freeze({ HAS_UNICODE, FONT, FONT_BOLD, CURRENCY, unicodeFonts });

// Invoice-number display + filename formatting live in utils/invoiceFormat.js so
// the confirmation email renders the exact same identifier. Re-exported here for
// existing importers (controllers, tests).
export const invoiceNumber = formatInvoiceNumber;
export { invoiceFileName };

/**
 * Assign the next sequential invoice number to an order if it does not yet have
 * one, mutating `order.invoiceNo` in place (the caller persists it). Idempotent:
 * an order that already carries a number keeps it, so re-issues/retries never
 * burn a new number. Atomic via the "invoice" Counter.
 * @param {Object} order - Mongoose Order document
 * @returns {Promise<number>} the order's invoice number
 */
export const assignInvoiceNumber = async (order) => {
  if (order.invoiceNo != null) return order.invoiceNo;
  order.invoiceNo = await counterRepository.next('invoice');
  return order.invoiceNo;
};

/** Order reference shown on the invoice — lives in utils/invoiceFormat.js (pure). */
export const orderNumber = invoiceOrderNumber;

/** Rupee formatting for the PDF (₹ when the Unicode font is embedded, else "Rs."). */
const rs = (n) =>
  `${CURRENCY} ${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/**
 * Long human date for the invoice, e.g. "2 July 2026", in IST.
 *
 * This is a tax document: the date must be the Indian calendar day the order was
 * placed, not the UTC day the Railway container happens to be in. Formerly
 * `toLocaleDateString('en-US')` on the host zone, which put every order placed
 * between 00:00 and 05:30 IST on the *previous* day's invoice.
 */
const fmtDate = (d) => formatLongDateIST(d);

// ── Company logo (bundled with the server; same artwork as the storefront navbar) ──
// Read from disk like the fonts above: no network fetch per process, nothing to
// time out, and no stale URL in an environment variable can resurrect an old
// logo (the Onam-season artwork lingered on invoices that way). When the brand
// logo changes, replace assets/brand/autobacs-logo-v2-white.png with the navbar's file
// (Front-end/web/public/images/autobacs-logo-v2-white.png). It is white-on-transparent,
// which is why the header draws it on a dark chip.
const LOGO_PATH = join(__dirname, '..', 'assets', 'brand', 'autobacs-logo-v2-white.png');
let cachedLogo;

/** "Roavion Automotive Private Limited · GSTIN: 32…" — the seller's legal line (old invoice; unused). */
export const sellerLegalLine = (info) =>
  [info.legalName, info.gstin ? `GSTIN: ${info.gstin}` : null].filter(Boolean).join(' · ');

/** "Sold by Roavion Automotive Private Limited" — who the customer bought from. No GSTIN: this is not an invoice. */
export const soldByLine = (info) => (info?.legalName ? `Sold by ${info.legalName}` : '');

export const loadLogo = async () => {
  if (cachedLogo !== undefined) return cachedLogo;
  try {
    const buf = readFileSync(LOGO_PATH);
    const isPng = buf.subarray(0, 4).toString('hex') === '89504e47';
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    if (!isPng && !isJpeg) throw new Error('unsupported image format');
    cachedLogo = buf;
  } catch (err) {
    console.warn(`[Invoice] Logo unavailable, rendering text header: ${err.message}`);
    cachedLogo = null;
  }
  return cachedLogo;
};

/**
 * Build the invoice PDF for an order. Mirrors the reference invoice:
 * logo + seller block header, bill-to / meta columns, a dark items table, and a
 * totals summary. Shipping is "₹0.00 (no delivery fee)" when the order carries no delivery fees
 * and no shipping charge (nothing is ever collected at the door — owner, 2026-12-11),
 * otherwise the real amount.
 * @param {Object} order - Mongoose Order document (or plain object)
 * @param {Object} [user] - User document for name/email fallback
 * @returns {Promise<Buffer>} PDF file bytes
 */
export const generateInvoicePdf = async (order, user = null) => {
  const logo = await loadLogo();
  // Resolved here, outside the synchronous pdfkit render below (which cannot await).
  const paymentLine = await resolvePaymentLine(order);

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 50 });
      if (HAS_UNICODE) {
        doc.registerFont('body', unicodeFonts.regular);
        doc.registerFont('bold', unicodeFonts.bold);
      }
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const LEFT = 50;
      const RIGHT = 545; // A4 width (595.28) minus the 50pt right margin
      const addr = order.shippingAddress || {};
      const created = order.createdAt ? new Date(order.createdAt) : new Date();
      // Orders priced with itemised delivery fees carry their own snapshot: they were
      // charged at checkout (or waived by the offer). Otherwise no fee and no shipping
      // charge means no delivery fee — display only, the total is untouched.
      const fees = order.deliveryFees || null;
      const noShippingCharge = !fees && !(Number(order.shippingCost) > 0);

      // ── Header: logo (left) + seller identity (right) ────────────────────────
      const headerTop = 45;
      // The Autobacs logo is white-on-transparent (built for the dark
      // navbar), so it would be invisible on the white page. Render it the way
      // the brand intends — on a dark rounded chip — which also keeps it legible
      // regardless of the asset's internal colours. Height drives the header band.
      let logoBottom = headerTop + 66;
      if (logo) {
        try {
          const FIT_W = 210;
          const FIT_H = 84;
          const PAD_X = 18;
          const PAD_Y = 14;
          const img = doc.openImage(logo);
          const scale = Math.min(FIT_W / img.width, FIT_H / img.height);
          const drawnW = img.width * scale;
          const drawnH = img.height * scale;
          const chipW = drawnW + PAD_X * 2;
          const chipH = drawnH + PAD_Y * 2;
          doc.save();
          doc.roundedRect(LEFT, headerTop, chipW, chipH, 10).fill('#111');
          doc.restore();
          doc.image(logo, LEFT + PAD_X, headerTop + PAD_Y, { fit: [drawnW, drawnH] });
          logoBottom = headerTop + chipH;
        } catch (err) {
          console.warn(`[Invoice] Logo embed failed: ${err.message}`);
        }
      }

      const sellerX = 320;
      const sellerW = RIGHT - sellerX;
      doc.font(FONT_BOLD).fontSize(11).fillColor('#111')
        .text('Autobacs India', sellerX, headerTop, { width: sellerW });
      doc.font(FONT).fontSize(9).fillColor('#444');
      [
        companyInfo.address,
        [companyInfo.city, companyInfo.pincode].filter(Boolean).join(' '),
        [companyInfo.state, addr.country || 'India'].filter(Boolean).join(', '),
        companyInfo.phone,
        companyInfo.email,
      ].filter(Boolean).forEach((line) => doc.text(line, sellerX, doc.y, { width: sellerW }));
      // The legal seller (the heading above is the brand). No GSTIN: not an invoice.
      const soldBy = soldByLine(companyInfo);
      if (soldBy) doc.font(FONT).fontSize(8).fillColor('#666').text(soldBy, sellerX, doc.y + 2, { width: sellerW });

      // ── Document title ───────────────────────────────────────────────────────
      let y = Math.max(doc.y, logoBottom) + 24;
      doc.font(FONT_BOLD).fontSize(24).fillColor('#111').text(documentTitle(order), LEFT, y);
      y = doc.y + 16;

      // ── Bill-to (left) + invoice meta (right) ────────────────────────────────
      // WHO is billed and where it shipped is decided by buildBillToLines above
      // (pure + tested); this only draws the result.
      const billTo = buildBillToLines(order, user);
      const billTop = y;
      doc.font(FONT_BOLD).fontSize(10).fillColor('#111')
        .text(billTo.name, LEFT, billTop, { width: 250 });
      doc.font(FONT).fontSize(9).fillColor('#444');
      billTo.lines.forEach((line) => doc.text(line, LEFT, doc.y, { width: 250 }));

      if (billTo.shipTo) {
        doc.moveDown(0.4);
        doc.font(FONT_BOLD).fontSize(8).fillColor('#555')
          .text('DELIVERED TO', LEFT, doc.y, { width: 250 });
        doc.font(FONT).fontSize(9).fillColor('#444');
        billTo.shipTo.forEach((line) => doc.text(line, LEFT, doc.y, { width: 250 }));
      }
      const billBottom = doc.y;

      const metaLabelX = 330;
      const metaValueX = 425;
      const metaValueW = RIGHT - metaValueX;
      let my = billTop;
      const metaRow = (label, value) => {
        const rowTop = my;
        doc.font(FONT_BOLD).fontSize(9).fillColor('#555')
          .text(label, metaLabelX, rowTop, { width: metaValueX - metaLabelX - 6 });
        doc.font(FONT).fillColor('#222')
          .text(value, metaValueX, rowTop, { width: metaValueW });
        my = Math.max(my, doc.y) + 4;
      };
      // No invoice number or invoice date: the website does not issue invoices.
      metaRow('Order ID:', customerOrderRef(order) || orderNumber(order));
      if (order.extraChargeReceipt && order.receiptRef) metaRow('Receipt No:', order.receiptRef);
      if (order.extraChargeReceipt && order.paidAt) metaRow('Paid On:', fmtDate(order.paidAt));
      metaRow('Order Date:', fmtDate(created));
      metaRow('Payment Method:', paymentLine.label);
      // EMI only: the interest sits outside this invoice entirely (it is billed by the
      // customer's bank), so say so on the document rather than leaving them to infer it.
      if (paymentLine.emiNote) metaRow('', paymentLine.emiNote);

      y = Math.max(billBottom, my) + 24;

      // ── Items table (dark header bar) ────────────────────────────────────────
      const col = { product: LEFT + 10, qty: 350, price: 450 };
      const priceW = RIGHT - 10 - col.price; // 10pt inset off the right margin
      doc.rect(LEFT, y, RIGHT - LEFT, 24).fill('#111');
      doc.font(FONT_BOLD).fontSize(10).fillColor('#fff');
      doc.text('Product', col.product, y + 7);
      doc.text('Quantity', col.qty, y + 7);
      doc.text('Price', col.price, y + 7, { width: priceW, align: 'right' });
      y += 24;

      (order.items || []).forEach((it) => {
        const qty = it.quantity || 0;
        // `lineTotal`: a line whose price changed after the order (utils/extraCharge.js orderAtCurrentPrice).
        const lineTotal = it.lineTotal ?? qty * (it.price || 0);
        // The variant belongs ON the invoice line, not omitted from it: for a variable
        // product `it.name` is the PARENT product's name, which routinely enumerates
        // every option it was sold in, so the line alone does not say what was bought.
        // This is the customer's only copy of the record (INVOICE_STORE_CLOUDINARY is
        // off) and it is what a return or a warranty claim is argued from.
        // Snapshot only — never resolved from the live product.
        const name = variantDisplayName(it.name, it.variantLabel);
        const rowTop = y + 6;
        doc.font(FONT).fontSize(9).fillColor('#333');
        doc.text(name, col.product, rowTop, { width: col.qty - col.product - 10 });
        const rowHeight = doc.heightOfString(name, { width: col.qty - col.product - 10 });
        doc.text(String(qty), col.qty, rowTop);
        doc.text(rs(lineTotal), col.price, rowTop, { width: priceW, align: 'right' });
        y = rowTop + Math.max(rowHeight, 12) + 6;
        doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor('#e5e5e5').lineWidth(1).stroke();
        if (y > 690) {
          doc.addPage();
          y = 50;
        }
      });

      // ── Totals summary (right-aligned rows) ──────────────────────────────────
      const sumLabelX = 300;
      const sumLabelW = 145;
      const sumValueX = 450;
      const sumValueW = RIGHT - 10 - sumValueX; // align values to the table's price inset
      y += 6;
      const sumRow = (label, value, opts = {}) => {
        const rowTop = y;
        const size = opts.big ? 11 : 9;
        doc.font(FONT_BOLD).fontSize(size).fillColor('#111')
          .text(label, sumLabelX, rowTop, { width: sumLabelW, align: 'right' });
        doc.font(opts.big ? FONT_BOLD : FONT).fontSize(size).fillColor(opts.muted ? '#666' : '#111')
          .text(value, sumValueX, rowTop, { width: sumValueW, align: 'right' });
        y = Math.max(rowTop + size + 6, doc.y + 4);
      };

      sumRow('Subtotal:', rs(order.subtotal));
      if (order.couponDiscount)
        sumRow(`Coupon${order.couponCode ? ` (${order.couponCode})` : ''}:`, `- ${rs(order.couponDiscount)}`);
      if (order.karmaDiscount) sumRow('Karma points:', `- ${rs(order.karmaDiscount)}`);
      // A GTM quotation's percentage discount — percent and amount only.
      if (order.salesDiscount?.amount) sumRow(`${discountLabel(order.salesDiscount.percent)}:`, `- ${rs(order.salesDiscount.amount)}`);
      // No tax row: a GST amount on this page would read as a tax invoice. The
      // notice at the foot says prices include GST and the invoice follows.
      const feeView = fees && !order.extraChargeReceipt ? deliveryFeeBreakdown(order) : null;
      if (feeView?.waived) {
        // Black Friday: no fee was charged, so none is a line of this invoice's total.
        // They are listed (struck through, ₹0) in the savings box under the total —
        // for information only, never as a taxable supply.
        sumRow('Delivery fees:', rs(0));
      } else if (feeView) {
        // Each fee as charged at checkout, from the order's snapshot.
        for (const line of feeView.lines) sumRow(`${line.label}:`, rs(line.amount));
        if (feeView.couponSaving > 0) sumRow('Free delivery (coupon):', `- ${rs(feeView.couponSaving)}`);
      } else if (!order.extraChargeReceipt) sumRow(
        'Shipping:',
        noShippingCharge ? `${rs(0)} (no delivery fee)` : rs(order.shippingCost),
        { muted: noShippingCharge }
      );
      doc.moveTo(sumLabelX, y).lineTo(RIGHT, y).strokeColor('#111').lineWidth(1).stroke();
      y += 6;
      sumRow(
        'Total:',
        rs(order.totalAmount),
        { big: true }
      );
      // A Razorpay bank offer at checkout lowers what the customer PAID, not the
      // invoice value: the sale (and its GST) is the total above. Shown below it.
      if (order.gatewayOffer?.discount > 0) {
        sumRow('Razorpay offer:', `- ${rs(order.gatewayOffer.discount)}`, { muted: true });
        sumRow('Amount paid:', rs(order.gatewayOffer.amountPaid));
      }

      // ── What was payable, and what the Black Friday offer made ₹0 ────────────
      if (feeView) {
        y += 4;
        const p = feeView.payable;
        doc.font(FONT).fontSize(8.5).fillColor('#333').text(
          `Payable: products ${rs(p.products)}`
            + ` + delivery fees ${rs(p.fees)} = ${rs(p.total)}`,
          LEFT, y, { width: RIGHT - LEFT, align: 'right' }
        );
        y = doc.y + 6;
      }
      if (feeView?.waived && feeView.lines.length) {
        y += 6;
        const pad = 10;
        const rowH = 14;
        const boxH = pad * 2 + 16 + 12 + feeView.lines.length * rowH + 6 + feeView.savingsLines.length * 15;
        if (y + boxH > doc.page.height - 130) { doc.addPage(); y = 50; }
        const top = y;
        const inner = RIGHT - LEFT - pad * 2;
        const zeroX = RIGHT - pad - 150;   // "₹0.00 (Black Friday offer)" column
        const wasX = zeroX - 100;          // struck-through full price column
        doc.save();
        doc.roundedRect(LEFT, top, RIGHT - LEFT, boxH, 4).fillAndStroke('#fff7ed', '#f59e0b');
        doc.restore();
        let by = top + pad;
        doc.font(FONT_BOLD).fontSize(10).fillColor('#92400e')
          .text(`${saleEventName(order.deliveryFees?.offer?.code)} offer — delivery fees waived`, LEFT + pad, by, { width: inner, lineBreak: false });
        by += 16;
        doc.font(FONT).fontSize(7.5).fillColor('#78350f')
          .text('These fees were not charged and are not part of the total (shown for information).',
            LEFT + pad, by, { width: inner, lineBreak: false });
        by += 12;
        for (const line of feeView.lines) {
          doc.font(FONT).fontSize(9).fillColor('#333')
            .text(line.label, LEFT + pad, by, { width: wasX - LEFT - pad - 8, lineBreak: false });
          // Full price struck through, then ₹0 — what the fee would have been, and is.
          doc.fillColor('#888').text(rs(line.amount), wasX, by, { width: 92, align: 'right', strike: true, lineBreak: false });
          doc.font(FONT_BOLD).fillColor('#15803d')
            .text(`${rs(0)} (${saleEventName(order.deliveryFees?.offer?.code)} offer)`, zeroX, by, { width: 150, align: 'right', lineBreak: false });
          by += rowH;
        }
        // Savings breakdown: delivery fees waived · discount · total savings.
        by += 4;
        for (const s of feeView.savingsLines) {
          doc.font(s.total ? FONT_BOLD : FONT).fontSize(s.total ? 10.5 : 9).fillColor('#15803d')
            .text(`${s.label}:`, LEFT + pad, by, { width: zeroX - LEFT - pad + 40, align: 'right', lineBreak: false });
          doc.text(rs(s.amount), zeroX + 40, by, { width: 110, align: 'right', lineBreak: false });
          by += 15;
        }
        y = top + boxH + 6;
      }

      /*
        ── The notice ───────────────────────────────────────────────────────────
        Printed on EVERY order summary and payment receipt: "not a tax invoice"
        plus where the real one comes from (Accounts, after dispatch). A B2B buyer
        must never read this page as something they can claim input tax credit on.
      */
      /*
        ⚠️ POSITIONED IN THE FLOW, NEVER AT A FIXED y.

        This box was originally drawn at a hardcoded y=742 with an OPAQUE fill.
        Measured on a 13-item order with a coupon and karma, the grand-total row
        lands at y=766 — inside the box — so the legend painted over the total and
        the customer's emailed receipt lost the one number that matters. Twelve
        items cleared it and fourteen spilled to a second page, so the damage sat
        in a narrow band of order sizes that a casual test would never hit.

        So: start below whatever the totals actually consumed, and take a new page
        rather than overlap when there is not enough room left.
      */
      const LEGEND_H = 44;
      // A4 is 841.9 tall with a 50pt margin, so the text area ends at 791.9 and
      // the signature line is drawn at 790. Ending the box by 782 leaves it clear
      // without spilling onto a fresh page for an order that would have fitted.
      const PAGE_FLOOR = 782;
      let legendTop = Math.max(doc.y, y) + 18;
      if (legendTop + LEGEND_H > PAGE_FLOOR) {
        doc.addPage();
        legendTop = 60;
      }
      doc.save();
      doc.roundedRect(LEFT, legendTop, RIGHT - LEFT, LEGEND_H, 4)
        .fillAndStroke('#faf8f2', '#e0d6bd');
      doc.restore();
      doc.font(FONT_BOLD).fontSize(8).fillColor('#6b5b2e')
        .text(order.extraChargeReceipt ? RECEIPT_NOTICE_TITLE : SUMMARY_NOTICE_TITLE, LEFT + 10, legendTop + 8, { width: RIGHT - LEFT - 20 });
      doc.font(FONT).fontSize(7.5).fillColor('#6b5b2e')
        .text(GST_INVOICE_NOTE, LEFT + 10, doc.y + 1, { width: RIGHT - LEFT - 20 });

      doc.font(FONT).fontSize(8).fillColor('#999').text(
        `This is a computer-generated ${order.extraChargeReceipt ? 'payment receipt' : 'order summary'} and does not require a signature.`,
        LEFT,
        790,
        { align: 'center', width: RIGHT - LEFT }
      );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
};

/**
 * Best-effort archival copy of the invoice PDF. Gated by
 * INVOICE_STORE_CLOUDINARY=true (currently OFF — the invoice reaches the
 * customer as an email attachment, and this is only a re-download copy).
 *
 * Never throws: an archival copy failing must not stop the invoice email, which
 * is the part the customer actually depends on.
 *
 * On R2 this lands in the PRIVATE bucket, so the returned `url` is ''. An
 * invoice carries the customer's name, address and the amount they paid; it had
 * no business sitting at a permanent unauthenticated URL, which is what the
 * Cloudinary path gives it. Readers resolve a short-lived signed URL from the
 * stored ref instead — see services/storage/privateAssetUrl.js.
 *
 * @returns {Promise<{url: string, publicId: string, provider: string}|null>}
 */
export const uploadInvoicePdf = async (buffer, order) => {
  if (process.env.INVOICE_STORE_CLOUDINARY !== 'true') return null;

  try {
    const stored = await putPrivateAsset({
      buffer,
      folder: process.env.INVOICE_CLOUDINARY_FOLDER || 'invoices',
      // Deterministic: one object per invoice number, so a re-render of the same
      // invoice replaces it rather than accumulating near-duplicates.
      basename: summaryFileName(order),
      contentType: 'application/pdf',
      overwrite: true,
    });
    return { url: stored.url, publicId: stored.publicId, provider: stored.provider };
  } catch (err) {
    console.error(`[Invoice] archival upload failed for ${invoiceNumber(order)}: ${err.message}`);
    return null;
  }
};

/**
 * The PAYMENT RECEIPT for one paid EXTRA charge. A document of its own: the original
 * order summary is never reissued or changed. Numbered from the order itself
 * ("AB-1A2B3C4D-X1"), not from the old invoice series — the website issues no invoices.
 */
export const extraReceiptRef = (extra, order) => {
  const ref = customerOrderRef(order) || customerOrderRef(extra?.order);
  return ref && extra?.sequence != null ? `${ref}-X${extra.sequence}` : ref;
};

export const extraChargeReceiptView = (extra, order) => {
  const base = typeof order.toObject === 'function' ? order.toObject() : order;
  return {
    ...base,
    extraChargeReceipt: true,
    receiptRef: extraReceiptRef(extra, base),
    paidAt: extra.paidAt || undefined,
    items: [{ name: `Extra charge ${extra.sequence}: ${extra.reason}`, quantity: 1, price: extra.amount }],
    subtotal: extra.amount,
    tax: 0, // no tax row on a receipt — see GST_INVOICE_NOTE
    discount: 0,
    couponDiscount: 0,
    couponCode: null,
    karmaDiscount: 0,
    salesDiscount: undefined,
    gatewayOffer: undefined,
    spinReward: null,
    shippingCost: 0,
    totalAmount: extra.amount,
    payment: extra.payment || undefined,
  };
};

/**
 * OLD INVOICE PATH — no longer called. Issued a number from the "invoice" counter.
 * Kept until Accounts' invoice upload lands; safe to delete with assignInvoiceNumber.
 */
// eslint-disable-next-line no-unused-vars
const assignExtraReceiptNo = async (extra) => {
  if (extra.receiptNo != null) return extra;
  const no = await counterRepository.next('invoice');
  const saved = await orderExtraChargeRepository.transition(
    { _id: extra._id, receiptNo: { $exists: false } },
    { $set: { receiptNo: no } },
  );
  return saved || orderExtraChargeRepository.findById(extra._id);
};

/** Renders a paid extra's receipt, for the email and for download. */
export const buildExtraChargeReceipt = async (extraIn) => {
  const extra = extraIn;
  const order = await orderRepository.findById(extra.order, [{ path: 'user', select: 'name email' }]);
  if (!order) throw new Error(`Order ${extra.order} missing for extra charge ${extra._id}`);
  const view = extraChargeReceiptView(extra, order);
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const pdf = await generateInvoicePdf(view, user);
  return { pdf, filename: summaryFileName(view), extra, order, user };
};

/** Called by the notifications worker on `send-extra-charge-receipt`. Sends once. */
export const emailExtraChargeReceipt = async (extraId) => {
  const extra = await orderExtraChargeRepository.findById(extraId);
  if (!extra || extra.status !== 'paid') return { status: 'not-found' };
  if (extra.receiptEmailedAt) return { status: 'skipped' };
  const claimed = await orderExtraChargeRepository.transition(
    { _id: extra._id, receiptEmailedAt: { $exists: false } },
    { $set: { receiptEmailedAt: new Date() } },
  );
  if (!claimed) return { status: 'skipped' };
  try {
    const { pdf, filename, extra: withNumber, order, user } = await buildExtraChargeReceipt(claimed);
    if (emailUpdatesOptedOut(order)) return { status: 'opted-out' }; // the customer chose WhatsApp only
    const to = orderUpdatesEmailTo(order, user);
    if (!to) return { status: 'no-recipient' };
    const result = await emailHandler.sendExtraChargeReceipt({
      to, extra: withNumber, order, user,
      attachments: [{ Name: filename, Content: pdf.toString('base64'), ContentType: 'application/pdf' }],
    });
    if (!result?.success) throw new Error(result?.error || 'unknown error');
    return { status: 'sent' };
  } catch (err) {
    // Release the claim so the queue can retry rather than silently dropping it.
    await orderExtraChargeRepository.transition({ _id: extra._id }, { $unset: { receiptEmailedAt: '' } }).catch(() => {});
    throw err;
  }
};

/**
 * Orchestrator: load the order, render its ORDER SUMMARY and email it with the
 * confirmation, exactly once. Idempotent via order.invoiceEmailedAt (field name kept
 * from the invoice days; it now means "confirmation + summary sent").
 * Called by the notifications worker on `send-order-invoice` (job name kept so
 * queued jobs from before the deploy still run).
 * @param {string} orderId
 * @returns {Promise<{status: 'sent'|'skipped'|'no-recipient'|'not-found'}>}
 */
export const emailOrderSummary = async (orderId) => {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order) return { status: 'not-found' };
  if (order.invoiceEmailedAt) return { status: 'skipped' };

  const user = order.user && typeof order.user === 'object' ? order.user : null;
  if (emailUpdatesOptedOut(order)) return { status: 'opted-out' }; // the customer chose WhatsApp only
  const to = orderUpdatesEmailTo(order, user);
  if (!to) {
    console.warn(`[Invoice] No recipient email for order ${orderId} — skipping invoice email`);
    return { status: 'no-recipient' };
  }

  // Atomically claim the send slot BEFORE doing any work, so two concurrent jobs
  // can't both pass the null-check above and double-send. Loser skips. (BE-2)
  const claimed = await orderRepository.claimInvoiceEmail(orderId);
  if (!claimed) return { status: 'skipped' };
  // Keep the in-memory doc in sync with the DB claim so the success-path save below
  // doesn't overwrite the stamped timestamp with null.
  order.invoiceEmailedAt = new Date();

  try {
    // No invoice number is issued: the website does not issue invoices (Accounts
    // raise the GST invoice after dispatch).
    const pdf = await generateInvoicePdf(order, user);

    const stored = await uploadInvoicePdf(pdf, order);
    if (stored) {
      order.invoiceUrl = stored.url;              // '' on the R2 path — see the model
      order.invoicePublicId = stored.publicId;
      order.invoiceProvider = stored.provider;
    }

    // The real payment method (UPI / card / EMI plan…) for the email, same as the PDF.
    // Left out when unknown (legacy/offline rows) rather than printing a guess.
    const line = await resolvePaymentLine(order);
    const paymentLabel = line.generic ? '' : line.label;
    // "Expected delivery: …" — null (no line) when the PIN or an item can't be timed.
    const deliveryEstimate = await emailDeliveryEstimate(order);
    const result = await emailHandler.sendOrderConfirmation({
      to,
      order,
      user,
      paymentLabel,
      deliveryEstimate,
      shipsFrom: await emailShipsFrom(order),
      attachments: [
        {
          Name: summaryFileName(order),
          Content: pdf.toString('base64'),
          ContentType: 'application/pdf',
        },
      ],
    });

    if (!result?.success) {
      throw new Error(`Order summary email failed for order ${orderId}: ${result?.error || 'unknown error'}`);
    }

    await orderRepository.save(order); // persists invoiceUrl; claim keeps invoiceEmailedAt set
    return { status: 'sent' };
  } catch (err) {
    // Release the claim so BullMQ can retry rather than silently dropping the invoice.
    // Persist any Cloudinary URL we obtained on the way (same object, null timestamp).
    order.invoiceEmailedAt = null;
    await orderRepository.save(order).catch(() => {});
    throw err;
  }
};

/** @deprecated old name — the website sends an order summary, not an invoice. */
export const emailOrderInvoice = emailOrderSummary;
/** The renderer, by what it now produces. */
export const generateOrderSummaryPdf = (order, user) => generateInvoicePdf(order, user);

export default {
  generateInvoicePdf,
  generateOrderSummaryPdf,
  uploadInvoicePdf,
  emailOrderSummary,
  emailOrderInvoice,
  summaryFileName,
  invoiceNumber,
  invoiceFileName,
  orderNumber,
  assignInvoiceNumber,
};
