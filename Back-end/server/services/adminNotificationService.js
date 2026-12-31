/**
 * Admin notification service.
 *
 * Alerts the store's support inbox when a customer submits a review or a
 * consultation request, pays for an order, or cancels one — so the team can
 * action new UGC / leads / fulfilment work without polling the admin dashboard.
 *
 * Enqueued from the review / consultation routes, razorpayService (payment
 * captured) and orderStatusService (cancellation), then processed by the
 * notification worker (send-admin-*-alert). DB access + rendering live here;
 * the raw send is provider-only in emailHandler.sendEmail — mirrors
 * reviewRequestService / orderStatusEmailService.
 */

import reviewRepository from '../repositories/reviewRepository.js';
import consultationRepository from '../repositories/consultationRepository.js';
import { loadPartnerApplication } from './partnerApplicationService.js';
import jobApplicationRepository from '../repositories/jobApplicationRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import { RETURN_REASON_LABELS } from '../config/returnPolicy.js';
import { cancellationReasonLabel } from '../config/cancellationReasons.js';
import emailHandler from './emailHandler.js';
import companyInfo from '../config/company.js';
import { MAIL_PURPOSE, careersAlertRecipients, isCareersMailbox } from '../utils/careersMailbox.js';
// Same customer-facing reference the invoice PDF prints, so an alert and the
// customer's invoice always name the order identically.
// Order reference for admin alerts. Uses the stable order number (WooCommerce
// number or _id suffix), NOT the invoice number — the invoice number is
// sequential and only assigned once the invoice is issued, so it must not double
// as an order reference here.
import { orderNumber as orderRef } from './invoiceService.js';
import { formatDateIST, formatDateTimeIST } from '../utils/datetime.js';
import { variantDisplayName } from '../utils/orderLines.js';
import { balanceOf, preOrderStage, refundState, refundTotal, vehicleLabel } from '../utils/preOrder.js';

/**
 * Internal alert recipients. Reads ADMIN_NOTIFICATION_EMAILS (comma-separated)
 * first, then the singular ADMIN_NOTIFICATION_EMAIL, then falls back to the
 * support inbox (COMPANY_EMAIL). Trimmed + de-duped; empty entries dropped.
 *
 * To add another internal recipient, just extend the env var — no code change:
 *   ADMIN_NOTIFICATION_EMAILS=support@autobacsindia.com,ops@autobacsindia.com
 */
const adminRecipients = () => {
  const raw =
    process.env.ADMIN_NOTIFICATION_EMAILS ||
    process.env.ADMIN_NOTIFICATION_EMAIL ||
    companyInfo.email;
  // Store alerts never go to the careers mailbox, even if it is on this list
  // (emailHandler refuses it anyway; leaving it out keeps that from reading as a failure).
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].filter((to) => !isCareersMailbox(to));
};

/**
 * Where day-to-day ORDER alerts go: new paid order, customer cancellation, and
 * return requested. Money/approval/review alerts (refund failed, refund ready to
 * pay, return refunded, new review) stay on the admin list.
 *
 *   OPS_NOTIFICATION_EMAILS=ops@autobacsindia.com
 *
 * Unset or blank → the admin list, exactly as before, so nothing moves until the
 * variable is set. Same clean-up as consultationRecipients (trim, lower-case
 * de-dupe, careers mailbox removed); if nothing usable is left, fall back to the
 * admin list so an order alert is never silently dropped.
 */
const opsRecipients = () => {
  const raw = (process.env.OPS_NOTIFICATION_EMAILS || '').trim();
  if (!raw) return adminRecipients();
  const seen = new Set();
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((to) => {
      const key = to.toLowerCase();
      if (!to || seen.has(key) || isCareersMailbox(to)) return false;
      seen.add(key);
      return true;
    });
  return list.length ? list : adminRecipients();
};

/** Default inbox for new consultation requests (sales leads). */
export const DEFAULT_CONSULTATION_RECIPIENT = 'sales@autobacsindia.com';

/**
 * Where "new consultation request" alerts go. Consultations are sales leads,
 * so they go to the sales inbox, not the shared admin list that also gets
 * order / payment / cancellation / review alerts.
 *
 *   CONSULTATION_NOTIFICATION_EMAILS=sales@autobacsindia.com,owner@autobacsindia.com
 *
 * Unset or blank → sales@autobacsindia.com. Same clean-up as adminRecipients
 * (trim, lower-case de-dupe, careers mailbox removed). If nothing usable is left,
 * fall back to the admin list so a lead is never silently dropped.
 */
const consultationRecipients = () => {
  const raw = (process.env.CONSULTATION_NOTIFICATION_EMAILS || '').trim() || DEFAULT_CONSULTATION_RECIPIENT;
  const seen = new Set();
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((to) => {
      const key = to.toLowerCase();
      if (!to || seen.has(key) || isCareersMailbox(to)) return false;
      seen.add(key);
      return true;
    });
  return list.length ? list : adminRecipients();
};

/** Public site base, trailing slash trimmed (for admin/product deep-links). */
const appUrl = () => (process.env.FRONTEND_URL || 'https://autobacsindia.com').replace(/\/$/, '');

const stripHtml = (s = '') => String(s).replace(/<[^>]*>/g, '').trim();
const escapeHtml = (s = '') =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Rupee formatting. Order amounts are already stored in rupees by pricingService
 * (see invoiceService) — this only formats, it never converts.
 */
const inr = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** `Wiper Blade × 2` lines for an order's items, one per line. */
const itemLines = (order) =>
  (order.items || []).map((it) => `${variantDisplayName(it.name, it.variantLabel)} × ${it.quantity || 0}`);

/** Snapshot of the person who placed the order (user doc wins, address is the fallback). */
const orderCustomer = (order) => {
  const user = order.user && typeof order.user === 'object' ? order.user : null;
  const addr = order.shippingAddress || {};
  return {
    name: user?.name || addr.fullName || 'Customer',
    email: user?.email || order.guestEmail || '',
    phone: addr.phone || '',
    // Optional second number a salesperson recorded — shown, never messaged.
    alternatePhone: addr.alternatePhone || '',
  };
};

/** Deep-link into the admin order detail screen. */
const adminOrderLink = (order) => `${appUrl()}/admin/orders/${order._id}`;

/**
 * Minimal branded HTML shell + a key/value table shared by every alert type.
 * `bannerHtml` (optional) renders above the table — used to make an actionable
 * alert (e.g. a refund owed) impossible to miss.
 */
const renderEmail = (heading, intro, rows, ctaLabel, ctaHref, bannerHtml = '') => {
  const cells = rows
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(
      ([k, v]) =>
        `<tr>
           <td style="padding:6px 16px 6px 0;color:#6b7280;font-size:13px;vertical-align:top;white-space:nowrap;">${escapeHtml(k)}</td>
           <td style="padding:6px 0;color:#111827;font-size:14px;">${v}</td>
         </tr>`
    )
    .join('');

  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:24px;">
      <div style="background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:28px;">
        <p style="margin:0 0 4px;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#b08d3f;">${escapeHtml(companyInfo.name)} · Admin alert</p>
        <h1 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#111827;">${escapeHtml(heading)}</h1>
        <p style="margin:0 0 20px;font-size:14px;color:#374151;">${escapeHtml(intro)}</p>
        ${bannerHtml}
        <table style="width:100%;border-collapse:collapse;">${cells}</table>
        <a href="${escapeHtml(ctaHref)}" style="display:inline-block;margin-top:24px;background:#111827;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:6px;">${escapeHtml(ctaLabel)}</a>
      </div>
      <p style="margin:16px 0 0;font-size:11px;color:#9ca3af;text-align:center;">Automated notification — do not reply.</p>
    </div>
  </body></html>`;
};

/**
 * Red, impossible-to-miss banner for an actionable money alert (refund due / refund
 * failed). `title` and `subtitle` must already be HTML-escaped by the caller — this
 * only wraps them in the shared styled block.
 */
const alertBanner = (title, subtitle) =>
  `<div style="margin:0 0 20px;padding:14px 16px;background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;border-radius:6px;">
       <p style="margin:0;font-size:13px;font-weight:700;color:#991b1b;letter-spacing:.04em;">${title}</p>
       <p style="margin:4px 0 0;font-size:12px;color:#7f1d1d;">${subtitle}</p>
     </div>`;

/**
 * Fan the alert out to every admin recipient. Sent when at least one delivery
 * succeeds; skipped-disabled when email is simply off (no Postmark) so BullMQ
 * doesn't retry a config gap forever; throws on a transient/hard failure so the
 * job retries (a retry may re-send to already-delivered admins — acceptable for
 * low-volume internal alerts).
 */
const sendToAdmins = (message, context) => sendToInboxes(adminRecipients(), message, context);

/** Same contract as sendToAdmins, for the day-to-day order alerts (see opsRecipients). */
const sendToOps = (message, context) => sendToInboxes(opsRecipients(), message, context);

/** Same contract as sendToAdmins, for an explicit recipient list and email purpose. */
const sendToInboxes = async (recipients, { subject, text, html, replyTo }, context, purpose) => {
  let anySent = false;
  for (const to of recipients) {
    const result = await emailHandler.sendEmail({ to, subject, text, html, purpose, ...(replyTo && { replyTo }) });
    if (result?.success) anySent = true;
    else if (!result?.fallbackToConsole) {
      throw new Error(`Admin alert email failed (${context} → ${to}): ${result?.error || 'unknown error'}`);
    }
  }
  return { status: anySent ? 'sent' : 'skipped-disabled' };
};

/**
 * Notify the support inbox that a customer submitted a product review
 * (pending approval). Best-effort: safe to retry (idempotency isn't tracked —
 * a rare duplicate admin alert is harmless).
 *
 * @param {string} reviewId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminReviewAlert = async (reviewId) => {
  const review = await reviewRepository
    .findById(reviewId)
    .populate('product', 'name slug')
    .populate('user', 'name email');
  if (!review) return { status: 'not-found' };

  const product = review.product && typeof review.product === 'object' ? review.product : null;
  const reviewer = review.user && typeof review.user === 'object' ? review.user : null;

  const productName = product?.name || 'Unknown product';
  const reviewerName = reviewer?.name || 'A customer';
  const reviewerEmail = reviewer?.email || '';
  const title = stripHtml(review.title);
  const comment = stripHtml(review.comment);
  const productLink = product?.slug ? `${appUrl()}/products/${product.slug}` : '';
  const adminLink = `${appUrl()}/admin/reviews`;

  const subject = `New review (${review.rating}★) on ${productName}`;
  const intro = 'A new review was submitted and is pending approval.';

  const text = [
    intro,
    '',
    `Product : ${productName}`,
    `Rating  : ${review.rating}/5`,
    `By      : ${reviewerName}${reviewerEmail ? ` <${reviewerEmail}>` : ''}`,
    title ? `Title   : ${title}` : null,
    comment ? `Comment : ${comment}` : null,
    review.isVerifiedPurchase ? 'Verified purchase: yes' : null,
    '',
    productLink ? `Product page : ${productLink}` : null,
    `Moderate     : ${adminLink}`,
  ]
    .filter((v) => v !== null)
    .join('\n');

  const html = renderEmail(
    subject,
    intro,
    [
      ['Product', escapeHtml(productName)],
      ['Rating', `${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)} (${review.rating}/5)`],
      ['By', `${escapeHtml(reviewerName)}${reviewerEmail ? ` &lt;${escapeHtml(reviewerEmail)}&gt;` : ''}`],
      ['Verified purchase', review.isVerifiedPurchase ? 'Yes' : 'No'],
      ['Title', escapeHtml(title)],
      ['Comment', escapeHtml(comment).replace(/\n/g, '<br>')],
    ],
    'Moderate reviews',
    adminLink
  );

  return sendToAdmins({ subject, text, html }, `review ${reviewId}`);
};

/**
 * Notify the sales inbox that a customer submitted a consultation request
 * (see consultationRecipients).
 *
 * @param {string} consultationId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminConsultationAlert = async (consultationId) => {
  const c = await consultationRepository.findById(consultationId);
  if (!c) return { status: 'not-found' };

  const adminLink = `${appUrl()}/admin/consultation`;
  const preferredDate = formatDateIST(c.preferredDate, '');
  const upgrades = Array.isArray(c.upgrades) && c.upgrades.length ? c.upgrades.join(', ') : '';
  const waDigits = String(c.whatsapp || '').replace(/[^\d]/g, '');
  const waLink = waDigits ? `https://wa.me/${waDigits}` : '';

  const subject = `New consultation request — ${c.name} (${c.makeModel})`;
  const intro = 'A new consultation request was submitted.';

  const fields = [
    ['Name', c.name],
    ['WhatsApp', c.whatsapp],
    ['City', c.city],
    ['Vehicle', c.makeModel],
    ['Reg. no.', c.vehicleNumber],
    ['Upgrades', upgrades],
    ['Usage', c.usage],
    ['Driving style', c.drivingStyle],
    ['Mode', c.mode],
    ['Preferred date', preferredDate],
    ['Preferred time', c.preferredTime],
    ['Notes', c.notes],
  ];

  const text = [
    intro,
    '',
    ...fields.filter(([, v]) => v != null && String(v).trim() !== '').map(([k, v]) => `${k}: ${v}`),
    '',
    `Manage: ${adminLink}`,
  ].join('\n');

  const htmlRows = fields.map(([k, v]) => {
    if (k === 'WhatsApp' && waLink) {
      return [k, `<a href="${escapeHtml(waLink)}" style="color:#b08d3f;">${escapeHtml(String(v))}</a>`];
    }
    return [k, escapeHtml(String(v ?? '')).replace(/\n/g, '<br>')];
  });

  const html = renderEmail(subject, intro, htmlRows, 'Manage consultations', adminLink);

  return sendToInboxes(consultationRecipients(), { subject, text, html }, `consultation ${consultationId}`);
};

/**
 * Notify the sales inbox (same list as consultations, see consultationRecipients)
 * that a garage / dealer applied on /partnership. The lead is already on the GTM
 * leads sheet; this is the "someone go and call them" nudge.
 * Best-effort, safe to retry — a rare duplicate alert is harmless.
 *
 * @param {{ leadId: string, submissionId?: string }} ids
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminPartnerApplicationAlert = async ({ leadId, submissionId } = {}) => {
  const app = await loadPartnerApplication({ leadId, submissionId });
  if (!app) return { status: 'not-found' };

  const sheetLink = `${appUrl()}/team/leads`;
  const waDigits = String(app.phone || '').replace(/[^\d]/g, '');
  const waLink = waDigits ? `https://wa.me/${waDigits}` : '';
  const place = [app.city, app.state].filter(Boolean).join(', ');

  const subject = `New partner application — ${app.businessName} (${app.businessTypeLabel})${app.city ? `, ${app.city}` : ''}`;
  const intro = 'A garage / dealer applied to partner with us on the website. It is on the GTM leads sheet — please call them.';

  const fields = [
    ['Business', app.businessName],
    ['Type', app.businessTypeLabel],
    ['Contact person', app.name],
    ['Phone', app.phone],
    ['Email', app.email],
    ['City / state', place],
    ['GSTIN', app.gstin || 'Not given'],
    ['Years in business', app.yearsInBusiness],
    ['Interested in', app.interests],
    ['Full application', app.summary],
  ];

  const text = [
    intro,
    '',
    ...fields.filter(([, v]) => v != null && String(v).trim() !== '').map(([k, v]) => `${k}: ${v}`),
    '',
    `Open the leads sheet: ${sheetLink}`,
  ].join('\n');

  const htmlRows = fields
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => {
      if (k === 'Phone' && waLink) {
        return [k, `<a href="${escapeHtml(waLink)}" style="color:#b08d3f;">${escapeHtml(String(v))}</a>`];
      }
      return [k, escapeHtml(String(v)).replace(/\n/g, '<br>')];
    });

  const html = renderEmail(subject, intro, htmlRows, 'Open the leads sheet', sheetLink);

  return sendToInboxes(consultationRecipients(), { subject, text, html, replyTo: app.email || undefined }, `partner application ${leadId}`);
};

/**
 * Notify the support inbox that a new careers application was submitted (files
 * live in Cloudinary; admins open them from the review inbox via signed URLs).
 * Best-effort, safe to retry — a rare duplicate alert is harmless.
 *
 * @param {string} applicationId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminCareersAlert = async (applicationId) => {
  const a = await jobApplicationRepository.findById(applicationId);
  if (!a) return { status: 'not-found' };

  const adminLink = `${appUrl()}/admin/careers/applications`;
  const subject = `New job application — ${a.fullName} (${a.roleTitle})`;
  const intro = 'A new careers application was submitted.';

  const fields = [
    ['Role', a.roleTitle],
    ['Name', a.fullName],
    ['Email', a.email],
    ['Phone', a.phone],
    ['City', a.city],
    ['How found', a.howFound],
    ['What they bring', a.whatYouBring],
  ];

  const text = [
    intro,
    '',
    ...fields.filter(([, v]) => v != null && String(v).trim() !== '').map(([k, v]) => `${k}: ${v}`),
    '',
    `Review (with resume + video answers): ${adminLink}`,
  ].join('\n');

  const htmlRows = fields.map(([k, v]) => [k, escapeHtml(String(v ?? '')).replace(/\n/g, '<br>')]);
  const html = renderEmail(subject, intro, htmlRows, 'Review application', adminLink);

  // Reply-To the applicant: HR hitting "Reply" on this alert in their inbox must
  // reach the candidate, not the website's own sender address.
  const replyTo = a.email;

  // The careers mailbox when one is configured; otherwise the admin inboxes, as before.
  const careers = careersAlertRecipients();
  return careers.length
    ? sendToInboxes(careers, { subject, text, html, replyTo }, `careers application ${applicationId}`, MAIL_PURPOSE.CAREERS)
    : sendToAdmins({ subject, text, html, replyTo }, `careers application ${applicationId}`);
};

/**
 * Notify the support inbox that an order was paid for and is ready to fulfil.
 *
 * Enqueued from razorpayService.processPaymentSuccess *after* the payment
 * transaction commits, and only by the delivery that created the payment — so a
 * duplicate Razorpay webhook never double-alerts. Deliberately NOT fired on order
 * creation: an unpaid order is an abandoned checkout, and already surfaces as a
 * `payment_pending` lead in the CRM.
 *
 * @param {string} orderId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminOrderPlacedAlert = async (orderId) => {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order) return { status: 'not-found' };

  const ref = orderRef(order);
  const customer = orderCustomer(order);
  const addr = order.shippingAddress || {};
  const items = itemLines(order);
  const shipTo = [addr.city, addr.state, addr.postalCode].filter(Boolean).join(', ');
  const adminLink = adminOrderLink(order);

  const subject = `New paid order ${ref} — ${inr(order.totalAmount)}`;
  const intro = 'Payment was captured. This order is ready to fulfil.';

  const text = [
    intro,
    '',
    `Order   : ${ref}`,
    `Total   : ${inr(order.totalAmount)}`,
    `Customer: ${customer.name}${customer.email ? ` <${customer.email}>` : ''}`,
    customer.phone ? `Phone   : ${customer.phone}` : null,
    customer.alternatePhone ? `Alt. ph : ${customer.alternatePhone}` : null,
    shipTo ? `Ship to : ${shipTo}` : null,
    '',
    'Items:',
    ...items.map((l) => `  - ${l}`),
    '',
    `Manage: ${adminLink}`,
  ]
    .filter((v) => v !== null)
    .join('\n');

  const html = renderEmail(
    subject,
    intro,
    [
      ['Order', escapeHtml(ref)],
      ['Total', `<strong>${escapeHtml(inr(order.totalAmount))}</strong>`],
      ['Customer', `${escapeHtml(customer.name)}${customer.email ? ` &lt;${escapeHtml(customer.email)}&gt;` : ''}`],
      ['Phone', escapeHtml(customer.phone)],
      ['Alt. phone', escapeHtml(customer.alternatePhone)],
      ['Ship to', escapeHtml(shipTo)],
      ['Items', items.map((l) => escapeHtml(l)).join('<br>')],
    ],
    'Open order',
    adminLink
  );

  return sendToOps({ subject, text, html }, `order-placed ${orderId}`);
};

/**
 * Notify the support inbox that an order was cancelled by a customer or an admin.
 *
 * Enqueued from orderStatusService on a `cancelled` transition. `system` cancels
 * (expiry/automation) are filtered out at the enqueue site — they're not a support
 * work item — and re-checked here so a stale or hand-queued job can't bypass that
 * rule. Both customer and admin cancels alert: a customer self-cancel may owe a
 * refund; an admin cancel is an audit record other staff should see.
 *
 * When the money was already captured, cancelling auto-writes a pending
 * `refundDetails` record for manual processing; that is surfaced in the subject
 * line and as a banner, because it is a work item rather than an FYI.
 *
 * @param {string} orderId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'|'skipped-not-cancelled'|'skipped-system-cancel'}>}
 */
export const emailAdminOrderCancelledAlert = async (orderId) => {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order) return { status: 'not-found' };
  if (order.status !== 'cancelled') return { status: 'skipped-not-cancelled' };
  // Mirror the enqueue-site filter: alert on human cancels only, never automation.
  if (!['customer', 'admin'].includes(order.cancelledBy)) return { status: 'skipped-system-cancel' };

  const ref = orderRef(order);
  const customer = orderCustomer(order);
  const items = itemLines(order);
  const adminLink = adminOrderLink(order);
  const cancelledAt = order.cancelledAt ? new Date(order.cancelledAt) : new Date();
  const actor = order.cancelledBy === 'admin' ? 'admin' : 'customer';

  // A pending refund record is written on cancel whenever the order was already
  // paid — that, not paymentStatus, is what the team has to action.
  const refund =
    order.refundDetails?.status === 'pending' && order.refundDetails?.amount > 0
      ? order.refundDetails
      : null;

  const subject = refund
    ? `Order cancelled — REFUND DUE ${inr(refund.amount)} — ${ref}`
    : `Order cancelled by ${actor} — ${ref}`;
  const intro = refund
    ? `This order was cancelled by ${actor === 'admin' ? 'an admin' : 'the customer'} after payment was captured. A refund is pending and needs to be processed.`
    : `This order was cancelled by ${actor === 'admin' ? 'an admin' : 'the customer'}. No payment was captured, so nothing to refund.`;

  const text = [
    intro,
    '',
    refund ? `** REFUND DUE: ${inr(refund.amount)} (${refund.refundMethod || 'original_payment'}) **` : null,
    refund ? '' : null,
    `Order      : ${ref}`,
    `Order total: ${inr(order.totalAmount)}`,
    `Customer   : ${customer.name}${customer.email ? ` <${customer.email}>` : ''}`,
    customer.phone ? `Phone      : ${customer.phone}` : null,
    customer.alternatePhone ? `Alt. phone : ${customer.alternatePhone}` : null,
    `Cancelled by: ${actor}`,
    `Cancelled  : ${formatDateTimeIST(cancelledAt)}`,
    order.cancellationReason ? `Reason     : ${cancellationReasonLabel(order.cancellationReason)}` : null,
    '',
    'Items:',
    ...items.map((l) => `  - ${l}`),
    '',
    `Manage: ${adminLink}`,
  ]
    .filter((v) => v !== null)
    .join('\n');

  const banner = refund
    ? alertBanner(
        `REFUND DUE — ${escapeHtml(inr(refund.amount))}`,
        `Method: ${escapeHtml(refund.refundMethod || 'original_payment')} · Status: pending manual processing`
      )
    : '';

  const html = renderEmail(
    subject,
    intro,
    [
      ['Order', escapeHtml(ref)],
      ['Order total', escapeHtml(inr(order.totalAmount))],
      ['Refund due', refund ? `<strong style="color:#b91c1c;">${escapeHtml(inr(refund.amount))}</strong>` : 'None — order was unpaid'],
      ['Customer', `${escapeHtml(customer.name)}${customer.email ? ` &lt;${escapeHtml(customer.email)}&gt;` : ''}`],
      ['Phone', escapeHtml(customer.phone)],
      ['Alt. phone', escapeHtml(customer.alternatePhone)],
      ['Cancelled by', escapeHtml(actor)],
      ['Cancelled', escapeHtml(formatDateTimeIST(cancelledAt))],
      ['Reason', escapeHtml(cancellationReasonLabel(order.cancellationReason))],
      ['Items', items.map((l) => escapeHtml(l)).join('<br>')],
    ],
    refund ? 'Process refund' : 'Open order',
    adminLink,
    banner
  );

  return sendToOps({ subject, text, html }, `order-cancelled ${orderId}`);
};

/**
 * Notify the support inbox that a refund FAILED at the payment gateway.
 *
 * Enqueued from razorpayService.applyRefundWebhook on a `refund.failed` webhook.
 * This is the most actionable alert we send: the money did NOT reach the customer,
 * the order is stuck in a `failed` refund state, and only a human can retry it
 * (re-initiate the refund, or arrange a manual/bank payout). Surfaced with a red
 * banner and a direct link to the order.
 *
 * Best-effort/retry-safe: a replayed refund.failed webhook is de-duped upstream
 * (applyRefundWebhook no-ops once status is already `failed`), so this only fires
 * on the genuine transition. A rare duplicate admin alert is harmless.
 *
 * @param {string} orderId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'|'skipped-not-failed'}>}
 */
export const emailAdminRefundFailedAlert = async (orderId) => {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order) return { status: 'not-found' };
  // Re-check off the persisted order (mirrors emailAdminOrderCancelledAlert): only alert
  // when the refund is genuinely in a failed state. A stale/hand-queued job, or a refund
  // that was retried and has since succeeded, must not raise a false "money owed" alarm.
  if (order.refundDetails?.status !== 'failed') return { status: 'skipped-not-failed' };

  const ref = orderRef(order);
  const customer = orderCustomer(order);
  const adminLink = adminOrderLink(order);
  const refund = order.refundDetails || {};
  const amount = refund.amount || order.totalAmount;
  const method = refund.refundMethod || 'original_payment';
  const reason = refund.failureReason || 'Unknown gateway error';
  const refundId = refund.transactionId || '';

  const subject = `⚠ REFUND FAILED — ${inr(amount)} owed — ${ref}`;
  const intro =
    'A refund could not be completed at the payment gateway. The customer has NOT been refunded — this order needs a manual retry or an alternative payout.';

  const text = [
    intro,
    '',
    `** REFUND FAILED: ${inr(amount)} (${method}) STILL OWED **`,
    '',
    `Order      : ${ref}`,
    `Amount     : ${inr(amount)}`,
    `Method     : ${method}`,
    `Gateway err: ${reason}`,
    refundId ? `Refund id  : ${refundId}` : null,
    `Customer   : ${customer.name}${customer.email ? ` <${customer.email}>` : ''}`,
    customer.phone ? `Phone      : ${customer.phone}` : null,
    customer.alternatePhone ? `Alt. phone : ${customer.alternatePhone}` : null,
    '',
    `Retry refund: ${adminLink}`,
  ]
    .filter((v) => v !== null)
    .join('\n');

  const banner = alertBanner(`REFUND FAILED — ${escapeHtml(inr(amount))} STILL OWED`, escapeHtml(reason));

  const html = renderEmail(
    subject,
    intro,
    [
      ['Order', escapeHtml(ref)],
      ['Amount owed', `<strong style="color:#b91c1c;">${escapeHtml(inr(amount))}</strong>`],
      ['Method', escapeHtml(method)],
      ['Gateway error', escapeHtml(reason)],
      ['Refund id', escapeHtml(refundId)],
      ['Customer', `${escapeHtml(customer.name)}${customer.email ? ` &lt;${escapeHtml(customer.email)}&gt;` : ''}`],
      ['Phone', escapeHtml(customer.phone)],
      ['Alt. phone', escapeHtml(customer.alternatePhone)],
    ],
    'Retry refund',
    adminLink,
    banner
  );

  return sendToAdmins({ subject, text, html }, `refund-failed ${orderId}`);
};

/**
 * Razorpay captured a SECOND payment for an order that was already paid (two tabs, a
 * stale payment link, paying again after a slow confirmation). The first payment stays
 * the order's payment; this extra one must be refunded by hand from the Razorpay
 * dashboard — the system never auto-refunds. Admin inbox (throws → job retries) first,
 * then the accounts heads (best-effort, never throws) so a retry can't re-send to them.
 *
 * @param {{orderId: string, gatewayPaymentId: string}} data
 * @returns {Promise<{status: string}>}
 */
export const emailAdminDuplicatePaymentAlert = async ({ orderId, gatewayPaymentId }) => {
  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name email' }]);
  if (!order) return { status: 'not-found' };
  const extra = (order.duplicateCaptures || []).find((d) => d.gatewayPaymentId === gatewayPaymentId);
  // Only alert off what was actually persisted — a hand-queued or stale job is ignored.
  if (!extra) return { status: 'skipped-not-recorded' };

  const ref = orderRef(order);
  const customer = orderCustomer(order);
  const adminLink = adminOrderLink(order);
  const amount = Number(extra.amount) || 0;

  const afterCancel = extra.reason === 'order_cancelled';
  const headline = afterCancel ? 'PAID AFTER CANCELLATION' : 'PAID TWICE';
  const subject = `⚠ ${headline} — refund ${inr(amount)} — ${ref}`;
  const intro = afterCancel
    ? 'The customer paid for an order that had already been cancelled. The order stays cancelled and nothing will be shipped. Please refund this payment from the Razorpay dashboard — it is NOT refunded automatically.'
    : 'The customer was charged again for an order that was already paid. The first payment is kept on the order. Please refund this extra payment from the Razorpay dashboard — it is NOT refunded automatically.';

  const text = [
    intro,
    '',
    `** EXTRA PAYMENT TO REFUND: ${inr(amount)} **`,
    '',
    `Order        : ${ref}`,
    `Extra payment: ${gatewayPaymentId}`,
    `Amount       : ${inr(amount)}`,
    extra.method ? `Method       : ${extra.method}` : null,
    `Customer     : ${customer.name}${customer.email ? ` <${customer.email}>` : ''}`,
    customer.phone ? `Phone        : ${customer.phone}` : null,
    '',
    `Open order: ${adminLink}`,
  ]
    .filter((v) => v !== null)
    .join('\n');

  const rows = [
    ['Order', escapeHtml(ref)],
    ['Extra payment', escapeHtml(gatewayPaymentId)],
    ['Amount to refund', `<strong style="color:#b91c1c;">${escapeHtml(inr(amount))}</strong>`],
    ['Method', escapeHtml(extra.method || '')],
    ['Customer', `${escapeHtml(customer.name)}${customer.email ? ` &lt;${escapeHtml(customer.email)}&gt;` : ''}`],
    ['Phone', escapeHtml(customer.phone)],
  ];
  const banner = alertBanner(`${headline} — REFUND ${escapeHtml(inr(amount))}`, escapeHtml(gatewayPaymentId));
  const html = renderEmail(subject, intro, rows, 'Open order', adminLink, banner);

  const result = await sendToAdmins({ subject, text, html }, `duplicate-capture ${orderId}`);
  await sendToStaff(await teamStaff('accounts', { headsOnly: true }), { subject, text, html }, `Duplicate capture (order ${orderId})`);
  return result;
};

/**
 * Notify the support inbox that a customer raised a return request — so the team
 * can review it (target: within 3–5 business days) from the admin returns queue.
 * Best-effort, safe to retry.
 *
 * @param {string} returnId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
export const emailAdminReturnAlert = async (returnId) => {
  const rr = await returnRequestRepository
    .findById(returnId)
    .populate('user', 'name email')
    .populate('order', 'orderNumber')
    .populate('items.product', 'name');
  if (!rr) return { status: 'not-found' };

  const ref = rr.order?.orderNumber || String(rr.order);
  const user = rr.user && typeof rr.user === 'object' ? rr.user : null;
  const customerName = user?.name || 'Customer';
  const customerEmail = user?.email || '';
  const adminLink = `${appUrl()}/admin/returns`;
  const items = (rr.items || []).map((it) => {
    const label = RETURN_REASON_LABELS[it.reason] || it.reason;
    return `${it.product?.name || it.name || 'Item'} × ${it.quantity} — ${label}`;
  });

  const subject = `New return request — ${customerName} — Order #${ref}`;
  const intro = 'A customer raised a return request. Please review it (target: 3–5 business days).';

  const text = [
    intro,
    '',
    `Order    : ${ref}`,
    `Customer : ${customerName}${customerEmail ? ` <${customerEmail}>` : ''}`,
    `Est. value: ${inr(rr.refund?.productValue)}`,
    '',
    'Items:',
    ...items.map((l) => `  - ${l}`),
    '',
    `Problem  : ${rr.problemDescription || ''}`,
    '',
    `Review (with video + proof): ${adminLink}`,
  ].join('\n');

  const html = renderEmail(
    subject,
    intro,
    [
      ['Order', escapeHtml(ref)],
      ['Customer', `${escapeHtml(customerName)}${customerEmail ? ` &lt;${escapeHtml(customerEmail)}&gt;` : ''}`],
      ['Est. value', escapeHtml(inr(rr.refund?.productValue))],
      ['Items', items.map((l) => escapeHtml(l)).join('<br>')],
      ['Problem', escapeHtml(rr.problemDescription || '').replace(/\n/g, '<br>')],
    ],
    'Review return',
    adminLink
  );

  return sendToOps({ subject, text, html }, `return ${returnId}`);
};

/**
 * Log to the support inbox that a return refund was initiated (FYI / audit trail).
 *
 * @param {string} returnId
 * @returns {Promise<{status: 'sent'|'skipped-disabled'|'not-found'}>}
 */
/** Best-effort name of whoever initiated a refund, for the finance alert. */
const req0Email = (rr) => {
  const by = rr?.refund?.initiatedBy;
  return by && typeof by === 'object' ? (by.email || by.name || null) : null;
};

export const emailAdminReturnRefundedAlert = async (returnId) => {
  const rr = await returnRequestRepository
    .findById(returnId)
    .populate('user', 'name email')
    .populate('order', 'orderNumber')
    .populate('refund.initiatedBy', 'name email');
  if (!rr) return { status: 'not-found' };

  const ref = rr.order?.orderNumber || String(rr.order);
  const user = rr.user && typeof rr.user === 'object' ? rr.user : null;
  const customerName = user?.name || 'Customer';
  const refund = rr.refund || {};
  const adminLink = `${appUrl()}/admin/returns`;

  // An offline refund never touched Razorpay, so the gateway wording and an empty
  // "Refund id" row are both wrong for it — and finance needs the payout method and the
  // operator's reference, which are the ONLY evidence that money moved.
  const isOffline = refund.method === 'offline';
  const offlineLabels = { cash: 'cash', bank_transfer: 'bank transfer', upi: 'UPI', cheque: 'cheque', other: 'an offline payout' };
  const how = offlineLabels[refund.offlineMethod] || 'an offline payout';

  const subject = `Return refunded${isOffline ? ' (offline)' : ''} — ${inr(refund.finalAmount)} — Order #${ref}`;
  const intro = isOffline
    ? `A return refund was RECORDED as already paid outside the gateway by ${how}. No money was sent through Razorpay — verify the reference below against your own records.`
    : `A return refund was initiated to the customer's original payment method.`;

  const rows = [
    ['Order', ref],
    ['Customer', customerName],
    ['Product value', inr(refund.productValue)],
    ['Shipping deducted', refund.shippingDeduction ? inr(refund.shippingDeduction) : '—'],
    ['Restocking deducted', refund.restockingDeduction ? inr(refund.restockingDeduction) : '—'],
    ['Refunded', inr(refund.finalAmount)],
    ...(isOffline
      ? [
        ['Paid by', how],
        ['Reference', refund.reference || ''],
        ['Recorded by', req0Email(rr) || ''],
      ]
      : [['Refund id', refund.razorpayRefundId || '']]),
    ['Status', refund.status || ''],
  ];

  const text = [
    intro,
    '',
    ...rows.filter(([, v]) => v != null && String(v).trim() !== '').map(([k, v]) => `${k}: ${v}`),
    '',
    `Open: ${adminLink}`,
  ].join('\n');

  const html = renderEmail(
    subject,
    intro,
    rows.map(([k, v]) => [k, escapeHtml(String(v ?? ''))]),
    'Open returns',
    adminLink
  );

  return sendToAdmins({ subject, text, html }, `return-refunded ${returnId}`);
};

export default {
  emailAdminReviewAlert,
  emailAdminConsultationAlert,
  emailAdminPartnerApplicationAlert,
  emailAdminCareersAlert,
  emailAdminOrderPlacedAlert,
  emailAdminOrderCancelledAlert,
  emailAdminRefundFailedAlert,
  emailAdminDuplicatePaymentAlert,
  emailAdminReturnAlert,
  emailAdminReturnRefundedAlert,
};

// ── Team panel alerts (/team) ──────────────────────────────────────────────────
//
// Rule of thumb: each alert goes to the team HEADS who own that step, plus the sales
// person on the order when it is theirs. Members see the same work in their panel's
// queue, so no one is emailed per order just for being on a team.

const teamPanelLink = (path = '/team/orders') => `${appUrl()}${path}`;

/** Active staff of a team; only heads when `headsOnly`. */
const teamStaff = async (team, { headsOnly = false } = {}) => {
  const staff = await userRepository.findActiveStaff(team);
  return headsOnly ? staff.filter((u) => u.staff?.isHead) : staff;
};

/**
 * The sales side of an order: its sales person if they are still active staff;
 * otherwise (a website order, or a seller who has left) the sales heads.
 */
const salesContacts = async (order) => {
  const seller = order.salesUser && typeof order.salesUser === 'object' ? order.salesUser : null;
  if (seller?.role === 'staff' && seller.staff?.active && seller.email) return [seller];
  return teamStaff('sales', { headsOnly: true });
};

/**
 * Who records the customer's answer on an out-of-stock line (teamWorkflowService
 * can.decide): the seller's side, or — a website order has no seller and there is
 * no sales head — the marketing head (owner, 2026-12-05).
 */
const decisionContacts = async (order) => (order.salesUser
  ? salesContacts(order)
  : teamStaff('marketing', { headsOnly: true }));

/** Send one message to each staff recipient (de-duplicated). Never throws. */
const sendToStaff = async (people, { subject, text, html }, context) => {
  const recipients = new Map();
  // A staff login on the careers mailbox still gets no store email (see utils/careersMailbox.js).
  for (const u of people) if (u?.email && !isCareersMailbox(u.email)) recipients.set(String(u.email).toLowerCase(), u);
  if (recipients.size === 0) return { status: 'no-recipients' };
  let anySent = false;
  for (const to of recipients.keys()) {
    try {
      const result = await emailHandler.sendEmail({ to, subject, text, html });
      if (result?.success) anySent = true;
      else if (!result?.fallbackToConsole) {
        console.error(`[Notify] ${context} NOT sent (→ ${to}): ${result?.error || 'unknown error'}`);
      }
    } catch (err) {
      console.error(`[Notify] ${context} failed (→ ${to}): ${err?.message || 'unknown error'}`);
    }
  }
  return { status: anySent ? 'sent' : 'skipped-disabled' };
};

const teamOrder = (orderId) => orderRepository.findById(orderId, [
  { path: 'user', select: 'name email' },
  { path: 'salesUser', select: 'name email role staff' },
]);

const soldBy = (order) => (order.salesUser?.name ? order.salesUser.name : 'Website');

/** Rows shared by every team alert. */
const orderRows = (order, extra = []) => {
  const customer = orderCustomer(order);
  const addr = order.shippingAddress || {};
  const shipTo = [addr.city, addr.state, addr.postalCode].filter(Boolean).join(', ');
  return [
    ['Order', escapeHtml(orderRef(order))],
    ['Customer', `${escapeHtml(customer.name)}${customer.email ? ` &lt;${escapeHtml(customer.email)}&gt;` : ''}`],
    ['Phone', escapeHtml(customer.phone)],
    ['Alt. phone', escapeHtml(customer.alternatePhone)],
    ['Ship to', escapeHtml(shipTo)],
    ['Sold by', escapeHtml(soldBy(order))],
    ...extra,
  ];
};

const textOf = (intro, rows, link) => [
  intro,
  '',
  ...rows.filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => `${k}: ${stripHtml(String(v).replace(/<br>/g, ', '))}`),
  '',
  `Open the team panel: ${link}`,
].join('\n');

const lineName = (order, itemId) => {
  const item = (order.items || []).find((i) => String(i._id) === String(itemId));
  return item ? `${variantDisplayName(item.name, item.variantLabel)} × ${item.quantity || 0}` : 'An item';
};

/**
 * A paid order has entered the team workflow (website or sales panel). Accounts,
 * procurement and operations heads are told; the sales person too for their own.
 * Job name kept as `send-staff-sales-paid-alert` so jobs already queued still run.
 */
export const emailStaffSalesPaidAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };

  const heads = (await Promise.all([
    teamStaff('accounts', { headsOnly: true }),
    teamStaff('procurement', { headsOnly: true }),
    teamStaff('operations', { headsOnly: true }),
  ])).flat();
  const seller = order.salesUser;
  const people = [...heads];
  if (seller?.role === 'staff' && seller.staff?.active) people.push(seller);

  const ref = orderRef(order);
  const kind = order.salesUser ? 'sales order' : 'website order';
  const subject = `Paid: ${kind} ${ref} — ${inr(order.totalAmount)}`;
  const intro = order.salesUser
    ? `The customer has paid. Created by ${seller?.name || 'the sales team'}. Procurement: please check stock.`
    : 'A website order has been paid. Procurement: please check stock.';
  const link = teamPanelLink('/team/orders');
  const rows = orderRows(order, [
    ['Paid', `<strong>${escapeHtml(inr(order.totalAmount))}</strong>`],
    ['Items', itemLines(order).map((l) => escapeHtml(l)).join('<br>')],
  ]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Paid alert (order ${orderId})`);
};

/**
 * "Ship before payment" was turned on (services/payLaterService.js): the order goes
 * to the teams WITHOUT the money. Procurement starts the stock check; accounts knows
 * a shipped-unpaid order is coming; the seller hears it is approved.
 */
export const emailStaffPayLaterApprovedAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  if (!order?.payLater?.approvedAt) return { status: 'not-found' };
  const heads = (await Promise.all([
    teamStaff('accounts', { headsOnly: true }),
    teamStaff('procurement', { headsOnly: true }),
    teamStaff('operations', { headsOnly: true }),
  ])).flat();
  const seller = order.salesUser;
  const people = [...heads];
  if (seller?.role === 'staff' && seller.staff?.active) people.push(seller);

  const ref = orderRef(order);
  const subject = `Ship before payment: ${ref} — ${inr(order.totalAmount)} NOT paid yet`;
  const intro = `${order.payLater.approvedByName || 'The admin'} let this order ship before the customer pays. Procurement: please check stock and ship as usual. `
    + `No payment link is sent by itself: the seller collects the payment after dispatch. Accounts will see it under "Shipped – payment due".`;
  const link = teamPanelLink('/team/pay-later');
  const rows = orderRows(order, [
    ['To collect', `<strong>${escapeHtml(inr(order.totalAmount))}</strong>`],
    ['Approved by', escapeHtml(order.payLater.approvedByName || 'Admin')],
    ['Why', escapeHtml(order.payLater.reason || '')],
    ['Items', itemLines(order).map((l) => escapeHtml(l)).join('<br>')],
  ]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Pay-later approved alert (order ${orderId})`);
};

/** A pre-order's 50% token was verified: Procurement, Operations and Accounts heads. */
export const emailStaffPreOrderConfirmedAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  const p = order?.preOrder;
  if (!p?.confirmedAt) return { status: 'not-found' };
  const people = (await Promise.all([
    teamStaff('procurement', { headsOnly: true }),
    teamStaff('operations', { headsOnly: true }),
    teamStaff('accounts', { headsOnly: true }),
  ])).flat();
  const until = formatDateTimeIST(p.cancelUntil);
  const subject = `Pre-order ${p.bookingId}: do not buy before ${until}`;
  const intro = `A customer paid the ${inr(p.token)} token for a pre-order. They can still cancel for a full refund until ${until}, so please do not buy the product before then. `
    + 'It must not be dispatched until the balance is paid.';
  const link = teamPanelLink('/team');
  const rows = orderRows(order, [
    ['Booking ID', `<strong>${escapeHtml(p.bookingId)}</strong>`],
    ['Items', itemLines(order).map((l) => escapeHtml(l)).join('<br>')],
    ['Vehicle', escapeHtml(vehicleLabel(p.vehicle))],
    ['Modifications', escapeHtml(p.vehicle.modifications)],
    ['Token paid', escapeHtml(inr(p.token))],
    ['Balance still due', `<strong>${escapeHtml(inr(p.lockedPrice - p.token))}</strong> plus freight`],
  ]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Pre-order confirmed alert (order ${orderId})`);
};

/** A pre-order's balance was verified: Procurement and Operations may dispatch it. */
export const emailStaffPreOrderPaidAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  const p = order?.preOrder;
  if (preOrderStage(order) !== 'paid') return { status: 'not-found' }; // closed or refunded meanwhile
  const people = (await Promise.all([
    teamStaff('procurement', { headsOnly: true }),
    teamStaff('operations', { headsOnly: true }),
    teamStaff('accounts', { headsOnly: true }),
  ])).flat();
  const subject = `Pre-order ${p.bookingId}: paid in full, please dispatch`;
  const intro = 'The balance and freight are paid. This pre-order can be dispatched now.';
  const link = teamPanelLink('/team');
  const rows = orderRows(order, [
    ['Booking ID', `<strong>${escapeHtml(p.bookingId)}</strong>`],
    ['Items', itemLines(order).map((l) => escapeHtml(l)).join('<br>')],
    ['Vehicle', escapeHtml(vehicleLabel(p.vehicle))],
    ['Total paid', `<strong>${escapeHtml(inr(order.totalAmount))}</strong> (freight ${escapeHtml(inr(p.freight || 0))})`],
  ]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Pre-order paid alert (order ${orderId})`);
};

/** Balances past their due date. Nothing happens to these bookings until somebody decides. */
export const emailStaffPreOrderOverdueAlert = async (orderIds = []) => {
  const orders = (await Promise.all(orderIds.map((id) => teamOrder(id))))
    .filter((o) => preOrderStage(o) === 'overdue');
  if (!orders.length) return { status: 'nothing-due' };
  const subject = orders.length === 1
    ? `Pre-order ${orders[0].preOrder.bookingId}: balance not paid, please decide`
    : `${orders.length} pre-orders: balance not paid, please decide`;
  const intro = 'The 7 days to pay the balance have passed. Give the customer more time, or close the booking and keep the token. Nothing happens until you choose.';
  const link = teamPanelLink('/team/pre-orders?view=overdue');
  const rows = orders.map((o) => [
    escapeHtml(o.preOrder.bookingId),
    `${escapeHtml(o.shippingAddress?.fullName || '')}: ${escapeHtml(inr(balanceOf(o)))}, due ${escapeHtml(formatDateTimeIST(o.preOrder.balanceDueAt))}`,
  ]);
  const message = { subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open pre-orders', link) };
  const [admins, accounts] = await Promise.all([
    sendToAdmins(message, 'Pre-order overdue alert'),
    sendToStaff(await teamStaff('accounts', { headsOnly: true }), message, 'Pre-order overdue alert'),
  ]);
  return { status: 'sent', admins, accounts, count: orders.length };
};

const CANCELLED_WHY = {
  two_hours: 'the customer cancelled within the 2 hours',
  outer_date: 'the outer delivery date passed and the customer cancelled',
  cannot_fulfil: 'we could not fulfil it',
};

/** Cancelled with a refund, or a refund that failed: accounts sends the money, procurement must not buy. */
export const emailStaffPreOrderCancelledAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  const p = order?.preOrder;
  if (!['due', 'failed'].includes(refundState(p))) return { status: 'nothing-due' };
  const failed = refundState(p) === 'failed';
  const subject = failed ? `Refund failed: pre-order ${p.bookingId}` : `Refund due: pre-order ${p.bookingId} cancelled`;
  const intro = failed
    ? 'Razorpay could not send this refund. The customer is still owed the money. Please open the booking and try again.'
    : `This pre-order was cancelled: ${CANCELLED_WHY[p.cancelledFor] || 'it was paid as it was being cancelled'}. Accounts: please send the refund. Procurement: do not buy for it.`;
  const link = teamPanelLink('/team/pre-orders?view=refund');
  const rows = orderRows(order, [
    ['Booking ID', `<strong>${escapeHtml(p.bookingId)}</strong>`],
    ['Items', itemLines(order).map((l) => escapeHtml(l)).join('<br>')],
    ['To refund', `<strong>${escapeHtml(inr(refundTotal(p)))}</strong>, promised within 5 to 9 business days`],
  ]);
  const message = { subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open pre-orders', link) };
  const people = (await Promise.all([
    teamStaff('accounts', { headsOnly: true }),
    ...(failed ? [] : [teamStaff('procurement', { headsOnly: true })]),
  ])).flat();
  const [admins, staff] = await Promise.all([
    sendToAdmins(message, 'Pre-order cancelled alert'), sendToStaff(people, message, 'Pre-order cancelled alert'),
  ]);
  return { status: 'sent', admins, staff };
};

/** Close to, or past, the date by which we promised to dispatch. */
export const emailStaffPreOrderLateAlert = async (orderIds = []) => {
  const orders = (await Promise.all(orderIds.map((id) => teamOrder(id))))
    .filter((o) => o?.preOrder?.outerDate && o.status === 'processing' && !o.shipments?.length);
  if (!orders.length) return { status: 'nothing-due' };
  const subject = orders.length === 1
    ? `Pre-order ${orders[0].preOrder.bookingId}: dispatch date is close or has passed`
    : `${orders.length} pre-orders: dispatch date is close or has passed`;
  const intro = 'Once the date passes, the customer may cancel for a full refund for 15 days. If something outside our control is causing the delay, accounts or the admin can move the date before it passes, and the customer is told why.';
  const link = teamPanelLink('/team/pre-orders');
  const rows = orders.map((o) => [
    escapeHtml(o.preOrder.bookingId),
    `${escapeHtml(o.shippingAddress?.fullName || '')}: ${escapeHtml(itemLines(o).join(', '))}, dispatch by ${escapeHtml(formatDateTimeIST(o.preOrder.outerDate))}`,
  ]);
  const message = { subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open pre-orders', link) };
  const people = (await Promise.all(['procurement', 'operations', 'accounts'].map((t) => teamStaff(t, { headsOnly: true })))).flat();
  const [admins, staff] = await Promise.all([
    sendToAdmins(message, 'Pre-order late alert'), sendToStaff(people, message, 'Pre-order late alert'),
  ]);
  return { status: 'sent', admins, staff };
};

/** A "Ship before payment" order has been paid (verified webhook or confirmed transfer). */
export const emailStaffPayLaterPaidAlert = async (orderId) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };
  const people = [...await teamStaff('accounts', { headsOnly: true })];
  const seller = order.salesUser;
  if (seller?.role === 'staff' && seller.staff?.active) people.push(seller);
  const ref = orderRef(order);
  const subject = `Paid after dispatch: ${ref} — ${inr(order.totalAmount)}`;
  const intro = 'The customer has paid this order, which shipped before payment. Nothing else to do.';
  const link = teamPanelLink('/team/pay-later');
  const rows = orderRows(order, [['Paid', `<strong>${escapeHtml(inr(order.totalAmount))}</strong>`]]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Pay-later paid alert (order ${orderId})`);
};

/**
 * Once a day: every "Ship before payment" order past its due date, in one email to
 * the admin inbox and the accounts heads. The sweep sends only orders it claimed
 * for today, so a re-run the same day sends nothing new.
 */
export const emailPayLaterOverdueAlert = async ({ orderIds = [] } = {}) => {
  const orders = (await Promise.all(orderIds.slice(0, 200).map((id) => teamOrder(id))))
    .filter((o) => o?.payLater?.approvedAt && o.paymentStatus === 'pending');
  if (!orders.length) return { status: 'nothing-due' };
  const total = orders.reduce((sum, o) => sum + Math.round(Number(o.totalAmount || 0) * 100), 0) / 100;
  const subject = `Overdue: ${orders.length} order${orders.length === 1 ? '' : 's'} shipped before payment — ${inr(total)} not paid`;
  const intro = 'These customers got their order but have not paid past the due date. No reminder was sent to them. '
    + 'Please call them. They cannot ship before paying again until they pay.';
  const days = (o) => Math.max(1, Math.ceil((Date.now() - new Date(o.payLater.dueAt).getTime()) / 86400000));
  const rows = orders.map((o) => [
    escapeHtml(orderRef(o)),
    `${escapeHtml(inr(o.totalAmount))} — ${escapeHtml(orderCustomer(o).name)} (${escapeHtml(orderCustomer(o).phone)}) — `
      + `${days(o)} day${days(o) === 1 ? '' : 's'} late — sold by ${escapeHtml(soldBy(o))}`,
  ]);
  const link = teamPanelLink('/team/pay-later');
  const message = { subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open the list', link) };
  const [admins, accounts] = await Promise.all([
    sendToAdmins(message, 'Pay-later overdue alert'),
    sendToStaff(await teamStaff('accounts', { headsOnly: true }), message, 'Pay-later overdue alert'),
  ]);
  return { status: 'sent', admins, accounts, count: orders.length };
};

/** Procurement uploaded the supplier's proof: the sales side and operations heads are told. */
export const emailTeamShippedAlert = async ({ orderId, shipmentId, fromWarehouse = false }) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };
  const parcel = (order.shipments || []).find((s) => String(s._id) === String(shipmentId));
  if (!parcel) return { status: 'not-found' };

  const people = [...await salesContacts(order), ...await teamStaff('operations', { headsOnly: true })];
  const ref = orderRef(order);
  const subject = `Shipped: ${ref}${parcel.trackingNumber ? ` — ${parcel.trackingNumber}` : ''}`;
  const intro = fromWarehouse
    ? 'Procurement has dispatched this from our own warehouse. Sales: send the tracking to the customer. Operations: follow it to delivery.'
    : 'Procurement has uploaded the supplier\'s shipping proof. Sales: send the photo and tracking to the customer.';
  const link = teamPanelLink(order.salesUser ? '/team/sales' : '/team/orders');
  const rows = orderRows(order, [
    ['Courier', escapeHtml(parcel.carrier?.name || '')],
    ['Tracking', escapeHtml(parcel.trackingNumber || '')],
    ['In this parcel', (parcel.lines || []).map((l) => escapeHtml(lineName(order, l.itemId))).join('<br>')],
  ]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Open team panel', link),
  }, `Shipped alert (order ${orderId})`);
};

/** Procurement marked an item out of stock: the seller (website order: the marketing head) asks the customer. */
export const emailTeamOutOfStockAlert = async ({ orderId, itemId }) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };
  const people = await decisionContacts(order);
  const ref = orderRef(order);
  const subject = `Out of stock: ${ref} — ask the customer`;
  const intro = 'Procurement could not get this item. Please call the customer: will they wait for stock, or do they want a refund?';
  const link = teamPanelLink('/team/decisions');
  const rows = orderRows(order, [['Item', escapeHtml(lineName(order, itemId))]]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Record the decision', link),
  }, `Out-of-stock alert (order ${orderId})`);
};

/** The customer wants their money back: accounts heads approve. */
export const emailTeamRefundRequestedAlert = async ({ orderId, itemId }) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };
  const people = await teamStaff('accounts', { headsOnly: true });
  const ref = orderRef(order);
  const subject = `Refund to approve: ${ref}`;
  const intro = 'An item is out of stock and the customer wants a refund. Please review and approve.';
  const link = teamPanelLink('/team/refunds');
  const rows = orderRows(order, [['Item', escapeHtml(lineName(order, itemId))]]);
  return sendToStaff(people, {
    subject, text: textOf(intro, rows, link), html: renderEmail(subject, intro, rows, 'Review refund', link),
  }, `Refund-requested alert (order ${orderId})`);
};

/** Accounts approved: the refund now waits for an admin on the Refunds page. */
export const emailAdminTeamRefundReadyAlert = async ({ orderId, itemId }) => {
  const order = await teamOrder(orderId);
  if (!order) return { status: 'not-found' };
  const ref = orderRef(order);
  const subject = `Refund approved — ready to pay: ${ref}`;
  const intro = 'Sales and Accounts have approved a refund for an out-of-stock item. Process it from the admin Refunds page.';
  const rows = orderRows(order, [['Item', escapeHtml(lineName(order, itemId))]]);
  const link = adminOrderLink(order);
  return sendToAdmins({
    subject,
    text: textOf(intro, rows, link),
    html: renderEmail(subject, intro, rows, 'Open the order', link,
      alertBanner('REFUND APPROVED — ACTION REQUIRED', 'Pay it from Admin → Refunds.')),
  }, `team refund ready ${orderId}`);
};
