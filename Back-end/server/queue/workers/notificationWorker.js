/**
 * Notification Worker — processes email and SMS jobs asynchronously.
 *
 * Job names:
 *   send-order-invoice       { orderId }          — generate + email the invoice/receipt (idempotent)
 *   send-order-status-email  { orderId, status }  — fulfillment status-change email (idempotent)
 *   send-shipment-email      { orderId, shipmentId, kind } — ONE parcel of a split shipment (idempotent per parcel)
 *   send-order-whatsapp      { orderId, status, shipmentId?, occurrence?, amount?, detail? } — WhatsApp twin of the
 *                            two jobs above; its own job + stamp (Order.whatsappNotified), see
 *                            services/whatsapp/orderWhatsAppService.js
 *   reply-customer-whatsapp  { phone, waId } — the customer assistant answers that number's unanswered
 *                            WhatsApp messages (services/rexa/replyService.js); one job per inbound message id
 *   send-order-progress-email { orderId, kind, shipmentId?, stage? } — preparing / packed / courier booked /
 *                            "still on it" (services/orderProgressService.js), once per key
 *   send-delivery-update-email { orderId, shipmentId } — tracking/courier corrected after dispatch (once per change, ≤1 per parcel per 10 min)
 *   send-parcel-delay-notice { orderId, shipmentId } — "your delivery is running late": email + WhatsApp + app
 *                            (services/parcelDelayNoticeService.js), once per decision, ≤1 per parcel per day
 *   send-review-request      { orderId }          — delayed post-delivery review CTA (idempotent)
 *   send-magic-link-email    { email, token, orderId }
 *   check-price-drop           { productId, before } — a price changed 15 min ago: tell who saved it, if it is cheaper
 *   send-price-drop-push       { userId, productId, was, targetId, day } — one customer, at most one push a day
 *   notify-back-in-stock       { productId, variantId } — fan out to everyone waiting on a recovered item
 *   send-back-in-stock-email   { requestId }            — provider send for one claimed request
 *   send-back-in-stock-push    { requestId }            — app notification for one claimed request (once per request)
 *   send-order-push            { orderId, status, shipmentId?, occurrence?, amount? } — app notification twin of the
 *                            order email/WhatsApp (services/appPush/orderPush.js), once per event key
 *   check-app-push-receipts    { tickets }             — ~15 min after a push: drop phones Apple/Google call gone
 *   send-admin-review-alert          { reviewId }       — notify support inbox of a new customer review
 *   send-admin-consultation-alert    { consultationId } — notify support inbox of a new consultation request
 *   send-admin-partner-application-alert { leadId, submissionId } — a garage/dealer applied on /partnership: sales inbox + #sales
 *   send-staff-sales-paid-alert      { orderId } — a paid order entered the team workflow: Accounts/Procurement/Operations heads + the seller
 *   send-team-shipped-alert          { orderId, shipmentId } — supplier proof uploaded: sales side + Operations heads
 *   send-team-out-of-stock-alert     { orderId, itemId } — sales side must ask the customer: wait or refund
 *   send-team-refund-requested-alert { orderId, itemId } — Accounts heads must approve a refund
 *   send-admin-team-refund-ready-alert { orderId, itemId } — admins: an approved refund is ready to pay
 *   post-team-chat-update            { event, orderId, itemId?, by?, supplier?, note? } — a workflow step posted to team chat only
 *   send-admin-careers-alert         { applicationId }  — notify support inbox of a new careers application
 *   send-careers-acknowledgement     { applicationId }  — confirm receipt to the applicant (idempotent)
 *   send-careers-rejection           { applicationId }  — notify the applicant they weren't selected (idempotent)
 *   send-admin-order-placed-alert    { orderId }        — notify support inbox that an order was paid for
 *   send-admin-order-cancelled-alert { orderId }        — notify support inbox of a customer/admin cancellation
 *   send-admin-refund-failed-alert   { orderId }        — notify support inbox that a refund failed at the gateway
 *   send-admin-duplicate-payment-alert { orderId, gatewayPaymentId } — order charged twice; accounts must refund the extra
 *   send-return-submitted            { returnId }        — acknowledge a new return request to the customer (idempotent)
 *   send-return-status-email         { returnId, event } — return lifecycle email to the customer (approved/courier_booked/received/rejected/refunded/pickup_failed), once per key
 *   post-return-update               { event, returnId } — team-chat post for a return step (chat-only; push via chat)
 *   send-admin-return-alert          { returnId }        — notify support inbox of a new return request
 *   send-admin-return-refunded-alert { returnId }        — log to support inbox that a return refund was initiated
 *   process-inbound-email            { inboundId }       — parse a captured support email into a ticket (idempotent)
 *   send-support-acknowledgement     { ticketId }        — confirm a new ticket to the customer (loop-guarded)
 *   send-support-reply               { ticketId, body, authorId, authorName } — an agent's reply to the customer
 *   send-support-resolution          { ticketId }        — RETIRED no-op (resolve no longer emails the customer)
 *   create-support-ticket            { sourceModel, sourceId } — open a linked ticket for a
 *                                                          ProductQuestion / Review / ReturnRequest (idempotent)
 */

import { emailPreOrder } from '../../services/preOrderEmailService.js';
import { shouldReportJobFailure } from '../../utils/jobFailureReport.js';
import { Worker, UnrecoverableError } from 'bullmq';
import { META_LEAD_SHEET_JOB, flushMetaLeadSheetWrites } from '../../services/metaLeadSheetWriter.js';
import { hasChatUpdate, postBusinessUpdate, WORKFLOW_CHAT_JOB, RETURN_CHAT_JOB } from '../../services/chatBusinessUpdates.js';
import { createConnection } from '../connection.js';
import { HR_PUSH_JOB, deliverNotification as deliverHrPush } from '../../services/hr/notify/index.js';
import { ANNOUNCEMENT_FANOUT_JOB, fanOutAnnouncement } from '../../services/hr/announcements.js';
import emailHandler from '../../services/emailHandler.js';
import { emailOrderSummary, emailExtraChargeReceipt } from '../../services/invoiceService.js';
import { emailOrderStatusUpdate } from '../../services/orderStatusEmailService.js';
import { deliver as deliverGstInvoice, GST_INVOICE_JOB } from '../../services/gstInvoiceService.js';
import { sendOrderWhatsApp, WHATSAPP_JOB } from '../../services/whatsapp/orderWhatsAppService.js';
import { processReply, REPLY_JOB } from '../../services/rexa/replyService.js';
import { processFirstReply, FIRST_REPLY_JOB } from '../../services/rexa/firstReplyService.js';
import { processComment as processInstagramComment } from '../../services/instagram/autoDmService.js';
import { COMMENT_JOB as INSTAGRAM_COMMENT_JOB } from '../../config/instagramAutoDm.js';
import { processNewDm } from '../../services/instagram/dmFollowUp.js';
import { processDmReply } from '../../services/instagram/dmChannel.js';
import { DM_FOLLOW_UP_JOB, DM_REPLY_JOB } from '../../config/instagramAssistant.js';
import { processProviderSend, INBOX_SEND_JOB } from '../../services/rexa/inboxSendService.js';
import { processNewMessage, NEW_MESSAGE_JOB } from '../../services/rexa/newMessageFollowUp.js';
import { emailOrderProgress, PROGRESS_EMAIL_JOB } from '../../services/orderProgressService.js';
import { INSTALLER_EMAIL_JOB, emailInstallerDate } from '../../services/installerJourney/customerMessage.js';
import { emailDeliveryUpdate } from '../../services/deliveryUpdateEmailService.js';
import { emailProductChange, PRODUCT_CHANGE_EMAIL_JOB } from '../../services/productChangeEmailService.js';
import { sendParcelDelayNotice, DELAY_JOB } from '../../services/parcelDelayNoticeService.js';
import { emailAffiliateApproved, emailAffiliatePayoutSent } from '../../services/affiliateEmailService.js';
import { emailReviewRequest } from '../../services/reviewRequestService.js';
import { fanOutRestock, emailBackInStock } from '../../services/restockNotificationService.js';
import { sendOrderPush, ORDER_PUSH_JOB } from '../../services/appPush/orderPush.js';
import { checkPriceDrop, sendPriceDropPush, PRICE_DROP_PUSH_JOB } from '../../services/priceDropService.js';
import { sendBackInStockPush, checkReceipts, RESTOCK_PUSH_JOB, RECEIPTS_JOB } from '../../services/appPush/appPushService.js';
import { emailCareersAcknowledgement, emailCareersRejection } from '../../services/careersApplicantEmailService.js';
import {
  emailAdminReviewAlert,
  emailAdminConsultationAlert,
  emailAdminPartnerApplicationAlert,
  emailAdminCareersAlert,
  emailAdminOrderPlacedAlert,
  emailStaffSalesPaidAlert,
  emailStaffPayLaterApprovedAlert,
  emailStaffPreOrderConfirmedAlert,
  emailStaffPreOrderPaidAlert,
  emailStaffPreOrderOverdueAlert,
  emailStaffPreOrderCancelledAlert,
  emailStaffPreOrderLateAlert,
  emailStaffPayLaterPaidAlert,
  emailPayLaterOverdueAlert,
  emailTeamShippedAlert,
  emailTeamOutOfStockAlert,
  emailTeamRefundRequestedAlert,
  emailAdminTeamRefundReadyAlert,
  emailAdminOrderCancelledAlert,
  emailAdminRefundFailedAlert,
  emailAdminDuplicatePaymentAlert,
  emailAdminReturnAlert,
  emailAdminReturnRefundedAlert,
} from '../../services/adminNotificationService.js';
import { emailReturnSubmitted, emailReturnStatus } from '../../services/returnCustomerEmailService.js';
import { enqueueReturnWhatsApp } from '../../services/whatsapp/returnWhatsApp.js';
import inboundEmailService from '../../services/inboundEmailService.js';
import supportEmailService from '../../services/supportEmailService.js';
import supportTicketRepository from '../../repositories/supportTicketRepository.js';
import productQuestionRepository from '../../repositories/productQuestionRepository.js';
import reviewRepository from '../../repositories/reviewRepository.js';
import returnRequestRepository from '../../repositories/returnRequestRepository.js';
import {
  ticketFromProductQuestion,
  ticketFromReview,
  ticketFromReturn,
} from '../../services/supportChannelAdapters.js';
import * as Sentry from '@sentry/node';

const handlers = {
  'send-order-invoice': async (job) => {
    const { orderId } = job.data;
    await emailOrderSummary(orderId);
  },

  'send-extra-charge-receipt': async (job) => {
    await emailExtraChargeReceipt(job.data.extraId);
  },

  // The GST invoice Accounts uploaded: send claim `sendNo` once (services/gstInvoiceService.js).
  // A permanent failure (e.g. the email account is out of credits) stops the retries
  // at once; the panel shows the reason and Accounts sends again.
  [GST_INVOICE_JOB]: async (job) => {
    const finalAttempt = job.attemptsMade + 1 >= (job.opts?.attempts || 1);
    try {
      return await deliverGstInvoice(job.data.orderId, job.data.sendNo, { finalAttempt });
    } catch (err) {
      if (err?.permanent) throw new UnrecoverableError(err.message);
      throw err;
    }
  },

  // `refundId` + `amount` ride only on refund_initiated (one email per Razorpay refund).
  'send-order-status-email': async (job) => {
    const { orderId, status, refundId, amount } = job.data;
    await emailOrderStatusUpdate(orderId, status, {
      occurrence: refundId || null,
      refund: amount != null ? { amount } : null,
    });
  },

  // One parcel of a split shipment. Same sender as the order-level email, but keyed on
  // the shipment id — which is the only reason a SECOND parcel's "shipped" email is
  // sent at all rather than swallowed by the order-level idempotency guard.
  // `occurrence` + `note` ride only on a courier step (out_for_delivery /
  // delivery_failed): the parcel's step number, so a second attempt emails again.
  'send-shipment-email': async (job) => {
    const { orderId, shipmentId, kind, occurrence, note } = job.data;
    await emailOrderStatusUpdate(orderId, kind, { shipmentId, occurrence: occurrence ?? null, note: note || '' });
  },

  // WhatsApp for one order event. Never touches the email stamp; throws only on a
  // transient provider failure (so BullMQ retries) — on the last attempt it records
  // the failure instead — and returns quietly when the channel is off, the customer
  // did not opt in or opted out, or the number is not a valid Indian mobile.
  [WHATSAPP_JOB]: async (job) => {
    const { orderId, status, shipmentId, occurrence, amount, detail, returnId } = job.data;
    const res = await sendOrderWhatsApp(orderId, status, {
      returnId: returnId || null,
      shipmentId: shipmentId || null,
      occurrence: occurrence ?? null,
      amount: amount ?? null,
      detail: detail || null,
      finalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts || 1),
    });
    if (res.status !== 'sent' && res.status !== 'disabled') {
      console.log(`[Notifications] ${WHATSAPP_JOB} ${orderId} ${status}: ${res.status}`);
    }
    return res;
  },

  // The customer WhatsApp assistant: answer every unanswered message from one number.
  // Idempotent (a second run finds nothing pending). Throws RetryLater when another
  // job is replying to the same number or a provider is briefly down; on the last
  // attempt it marks the chat "needs a person" instead of throwing.
  [REPLY_JOB]: async (job) => {
    const res = await processReply(
      { phone: job.data.phone },
      { finalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts || 1) },
    );
    if (!['sent', 'shadow', 'nothing', 'off'].includes(res.status)) {
      console.log(`[Notifications] ${REPLY_JOB}: ${res.status}`);
    }
    return res;
  },

  // Sprocket's ONE welcome reply to a new WhatsApp chat (services/rexa/firstReplyService.js).
  // Idempotent on the chat's firstReply.state; RetryLater only when Waplify is busy.
  [FIRST_REPLY_JOB]: async (job) => {
    const res = await processFirstReply(
      { phone: job.data.phone },
      { finalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts || 1) },
    );
    console.log(`[Notifications] ${FIRST_REPLY_JOB}: ${res.status}`);
    return res;
  },

  // A comment on our Instagram that may carry a keyword: one fixed DM + a sales lead
  // (services/instagram/autoDmService.js). Idempotent on the comment id (unique row);
  // throws only to retry when Instagram is busy or rate-limiting, and on the last
  // attempt records the failure instead.
  [INSTAGRAM_COMMENT_JOB]: async (job) => {
    const res = await processInstagramComment(job.data, {
      finalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts || 1),
    });
    if (res.status !== 'no_match') console.log(`[Notifications] ${INSTAGRAM_COMMENT_JOB}: ${res.status}`);
    return res;
  },

  // A new Instagram direct message: the person's name and their sales lead
  // (services/instagram/dmFollowUp.js). Safe to repeat.
  [DM_FOLLOW_UP_JOB]: (job) => processNewDm(job.data),

  // The AI salesman on Instagram: the same job as WhatsApp's above, on the Instagram
  // channel (services/instagram/dmChannel.js). Finds nothing to do if a person answered.
  [DM_REPLY_JOB]: async (job) => {
    const res = await processDmReply(job.data, { finalAttempt: job.attemptsMade + 1 >= (job.opts?.attempts || 1) });
    if (!['sent', 'shadow', 'nothing', 'off'].includes(res.status)) console.log(`[Notifications] ${DM_REPLY_JOB}: ${res.status}`);
    return res;
  },

  // A salesperson replying from the Waplify inbox (services/rexa/inboxSendService.js).
  // Idempotent on the Waplify message id.
  [INBOX_SEND_JOB]: async (job) => {
    const res = await processProviderSend(job.data);
    if (res.status === 'recorded') console.log(`[Notifications] ${INBOX_SEND_JOB}: recorded`);
    return res;
  },

  // A new customer message: lead, chat owner, Sprocket's welcome (newMessageFollowUp.js).
  // Every step is idempotent, so a retry is safe.
  [NEW_MESSAGE_JOB]: async (job) => processNewMessage(job.data),

  // Progress between "confirmed" and "shipped", and the one "still on it" note per
  // step. Idempotent on Order.notifiedStatuses; re-checks the order before sending.
  [PROGRESS_EMAIL_JOB]: async (job) => {
    const { orderId, kind, shipmentId, stage } = job.data;
    return emailOrderProgress(orderId, kind, { shipmentId: shipmentId || null, stage: stage || null });
  },

  // A parcel's tracking/courier was corrected after it shipped. Idempotent per value
  // set and rate-guarded per parcel — see deliveryUpdateEmailService.
  'send-delivery-update-email': async (job) => {
    const { orderId, shipmentId } = job.data;
    await emailDeliveryUpdate(orderId, shipmentId || null);
  },

  // The installation date is agreed, or changed. Once per set of details — see installerJourney/customerMessage.
  [INSTALLER_EMAIL_JOB]: async (job) => emailInstallerDate(job.data.orderId),

  // A product was changed after the customer agreed. At most once
  // per change — see productChangeEmailService.
  [PRODUCT_CHANGE_EMAIL_JOB]: async (job) => emailProductChange(job.data.orderId, job.data.changeId),

  // A parcel is running late (date moved later, or passed while in transit).
  // Decides from the latest data; idempotent per decision, ≤1 per parcel per day.
  [DELAY_JOB]: async (job) => {
    const { orderId, shipmentId } = job.data;
    const res = await sendParcelDelayNotice(orderId, shipmentId);
    if (res.status !== 'nothing') console.log(`[Notifications] ${DELAY_JOB} ${orderId} ${shipmentId}: ${res.status}`);
    return res;
  },

  'send-review-request': async (job) => {
    const { orderId } = job.data;
    await emailReviewRequest(orderId);
  },

  // Spin-to-Win: for a coupon prize this email carries the ONLY durable copy of the
  // code — the reveal screen is transient. Idempotent via SpinResult.prizeEmailedAt.
  'send-spin-prize-email': async (job) => {
    const { orderId } = job.data;
    const { emailSpinPrize } = await import('../../services/spinPrizeEmailService.js');
    await emailSpinPrize(orderId);
  },

  'send-magic-link-email': async (job) => {
    const { email, token, orderId } = job.data;
    await emailHandler.sendMagicLinkEmail(email, token, orderId);
  },

  // Fan out: an item recovered — claim every pending request for it and enqueue
  // one send-back-in-stock-email per claimed request (idempotent, concurrency-safe).
  'notify-back-in-stock': async (job) => {
    const { productId, variantId } = job.data;
    await fanOutRestock(productId, variantId ?? null);
  },

  // Provider send for a single already-claimed back-in-stock request.
  'send-back-in-stock-email': async (job) => {
    const { requestId } = job.data;
    await emailBackInStock(requestId);
  },

  // A saved item got cheaper (feature switch, off by default): find who saved it, then one job each.
  'check-price-drop': async (job) => checkPriceDrop(job.data.productId, job.data.before),
  [PRICE_DROP_PUSH_JOB]: async (job) => sendPriceDropPush(job.data),

  // App notifications (Expo push). Each throws only on a transient Expo failure
  // (claim given back first), so a retry sends once; everything else returns.
  [RESTOCK_PUSH_JOB]: async (job) => sendBackInStockPush(job.data.requestId),
  [ORDER_PUSH_JOB]: async (job) => {
    const { orderId, status, shipmentId, occurrence, amount } = job.data;
    return sendOrderPush(orderId, status, {
      shipmentId: shipmentId || null,
      occurrence: occurrence ?? null,
      amount: amount ?? null,
    });
  },
  [RECEIPTS_JOB]: async (job) => checkReceipts(job.data.tickets),

  'send-admin-review-alert': async (job) => {
    const { reviewId } = job.data;
    await emailAdminReviewAlert(reviewId);
  },

  'send-admin-consultation-alert': async (job) => {
    const { consultationId } = job.data;
    await emailAdminConsultationAlert(consultationId);
  },

  'send-admin-partner-application-alert': async (job) => {
    await emailAdminPartnerApplicationAlert(job.data);
  },

  'send-admin-careers-alert': async (job) => {
    const { applicationId } = job.data;
    await emailAdminCareersAlert(applicationId);
  },

  'send-careers-acknowledgement': async (job) => {
    const { applicationId } = job.data;
    await emailCareersAcknowledgement(applicationId);
  },

  'send-careers-rejection': async (job) => {
    const { applicationId } = job.data;
    await emailCareersRejection(applicationId);
  },

  'send-admin-order-placed-alert': async (job) => {
    const { orderId } = job.data;
    await emailAdminOrderPlacedAlert(orderId);
  },

  'send-staff-sales-paid-alert': async (job) => {
    const { orderId } = job.data;
    await emailStaffSalesPaidAlert(orderId);
  },

  // Pre-orders (services/preOrderService.js).
  'send-preorder-confirmation': async (job) => { await emailPreOrder(job.data.orderId, 'confirmation'); },
  'send-preorder-email': async (job) => { await emailPreOrder(job.data.orderId, job.data.kind, job.data.key); },
  'send-staff-preorder-paid-alert': async (job) => { await emailStaffPreOrderPaidAlert(job.data.orderId); },
  'send-staff-preorder-overdue-alert': async (job) => { await emailStaffPreOrderOverdueAlert(job.data.orderIds); },
  'send-staff-preorder-cancelled-alert': async (job) => { await emailStaffPreOrderCancelledAlert(job.data.orderId); },
  'send-staff-preorder-late-alert': async (job) => { await emailStaffPreOrderLateAlert(job.data.orderIds); },
  'send-staff-preorder-confirmed-alert': async (job) => { await emailStaffPreOrderConfirmedAlert(job.data.orderId); },

  // "Ship before payment" (services/payLaterService.js). Senders never throw.
  'send-staff-pay-later-approved-alert': async (job) => { await emailStaffPayLaterApprovedAlert(job.data.orderId); },
  'send-staff-pay-later-paid-alert': async (job) => { await emailStaffPayLaterPaidAlert(job.data.orderId); },
  'send-pay-later-overdue-alert': async (job) => { await emailPayLaterOverdueAlert(job.data); },

  // Team workflow alerts. Each sender never throws (per-recipient errors are logged),
  // so a flaky inbox cannot make BullMQ re-send to everyone else.
  'send-team-shipped-alert': async (job) => { await emailTeamShippedAlert(job.data); },
  'send-team-out-of-stock-alert': async (job) => { await emailTeamOutOfStockAlert(job.data); },
  'send-team-refund-requested-alert': async (job) => { await emailTeamRefundRequestedAlert(job.data); },
  'send-admin-team-refund-ready-alert': async (job) => { await emailAdminTeamRefundReadyAlert(job.data); },
  // Workflow steps that are a chat line only (ordered, customer waits, refund sent
  // back, delivered). Nothing to email; the chat hook below does the posting.
  [WORKFLOW_CHAT_JOB]: async () => ({ status: 'chat-only' }),
  // Return steps (services/returnService.js): chat-only too.
  [RETURN_CHAT_JOB]: async () => ({ status: 'chat-only' }),

  'send-admin-order-cancelled-alert': async (job) => {
    const { orderId } = job.data;
    await emailAdminOrderCancelledAlert(orderId);
  },

  'send-admin-refund-failed-alert': async (job) => {
    const { orderId } = job.data;
    await emailAdminRefundFailedAlert(orderId);
  },

  'send-admin-duplicate-payment-alert': async (job) => {
    await emailAdminDuplicatePaymentAlert(job.data);
  },

  // Each return email also queues its WhatsApp twin (its own job) BEFORE the email is
  // tried, so an email failure never holds it back. Never throws; idempotent on retry.
  'send-return-submitted': async (job) => {
    const { returnId } = job.data;
    await enqueueReturnWhatsApp(returnId, 'submitted');
    await emailReturnSubmitted(returnId);
  },

  'send-return-status-email': async (job) => {
    const { returnId, event } = job.data;
    await enqueueReturnWhatsApp(returnId, event);
    await emailReturnStatus(returnId, event);
  },

  'send-admin-return-alert': async (job) => {
    const { returnId } = job.data;
    await emailAdminReturnAlert(returnId);
  },

  'send-admin-return-refunded-alert': async (job) => {
    const { returnId } = job.data;
    await emailAdminReturnRefundedAlert(returnId);
  },

  /**
   * Parse a captured inbound email into a ticket.
   *
   * The acknowledgement is chained here rather than sent inside the service so
   * that a Postmark outage retries only the send, never the parse — reprocessing
   * is idempotent but pointless work.
   */
  'process-inbound-email': async (job) => {
    const { inboundId } = job.data;
    const result = await inboundEmailService.processInbound(inboundId);

    // New ticket → acknowledgement; a reply out of hours → one after-hours note
    // per ticket per night. Auto-replies and no-reply senders get nothing.
    await supportEmailService.followUpInbound(result, (ref) => supportTicketRepository.findByReference(ref));
    return result;
  },

  // Affiliate approved → send them their code, link and terms. Until this lands they
  // have no way to learn their own code, which is what /affiliates promises.
  'send-affiliate-approved': async (job) => {
    const { affiliateId } = job.data;
    const res = await emailAffiliateApproved(affiliateId);
    console.log(`[Notifications] send-affiliate-approved ${affiliateId}: ${res.status}`);
  },

  // Payout recorded as paid → tell the affiliate, with gross/TDS/net broken out.
  'send-affiliate-payout': async (job) => {
    const { payoutId } = job.data;
    const res = await emailAffiliatePayoutSent(payoutId);
    console.log(`[Notifications] send-affiliate-payout ${payoutId}: ${res.status}`);
  },

  'send-support-acknowledgement': async (job) => {
    const { ticketId } = job.data;
    const ticket = await supportTicketRepository.findById(ticketId);
    if (!ticket) return { skipped: 'ticket not found' };
    return supportEmailService.sendAcknowledgement(ticket);
  },

  'send-support-reply': async (job) => {
    const { ticketId, body, authorId, authorName } = job.data;
    const ticket = await supportTicketRepository.findById(ticketId);
    if (!ticket) return { skipped: 'ticket not found' };
    // job.id is stable across BullMQ retries, so it keys this reply once-only.
    return supportEmailService.sendAgentReply(
      ticket,
      body,
      { user: authorId, name: authorName },
      { onceKey: `reply:${job.id}` }
    );
  },

  // Retired: resolving a ticket no longer emails the customer. Kept as a no-op so
  // jobs already queued before the deploy drain quietly instead of erroring.
  'send-support-resolution': async () => ({ skipped: 'resolution email retired' }),

  /**
   * Open a linked support ticket for a record from another channel.
   *
   * Done asynchronously so ticket creation can never fail the customer's
   * original request — a question, review or return must still be accepted even
   * if the support side is briefly unavailable. Idempotent on
   * (sourceModel, sourceId), so a retry never doubles up.
   */
  // Panel → Google Sheet. Idempotent: it writes whatever is still waiting, so a
  // retry or a duplicate job writes nothing twice.
  [META_LEAD_SHEET_JOB]: async () => flushMetaLeadSheetWrites(),

  // Autobacs Team phone notification (services/hr/notify). Idempotent on the row
  // (status + sentTo); throws only when Expo is unreachable, so BullMQ retries.
  [HR_PUSH_JOB]: async (job) => deliverHrPush(job.data.id),
  // HR announcement → one HrNotification per person (key announcement:<id>:<employee>),
  // so a retry or duplicate job pushes nobody twice.
  [ANNOUNCEMENT_FANOUT_JOB]: async (job) => fanOutAnnouncement(job.data.id),
  'create-support-ticket': async (job) => {
    const { sourceModel, sourceId } = job.data;

    const loaders = {
      ProductQuestion: [productQuestionRepository, ticketFromProductQuestion],
      Review: [reviewRepository, ticketFromReview],
      ReturnRequest: [returnRequestRepository, ticketFromReturn],
    };

    const entry = loaders[sourceModel];
    if (!entry) throw new Error(`Unknown support ticket source: ${sourceModel}`);

    const [repository, adapter] = entry;
    const record = await repository.findById(sourceId);
    if (!record) return { skipped: `${sourceModel} ${sourceId} not found` };

    const ticket = await adapter(record);
    return { ticket: ticket?.reference || null };
  },
};

/** The job handlers, exported for tests (the worker itself needs Redis). */
export { handlers as notificationHandlers };

export function startNotificationWorker() {
  if (!process.env.REDIS_URL) {
    console.warn('[NotificationWorker] REDIS_URL not set — worker disabled');
    return null;
  }

  const worker = new Worker(
    'notifications',
    async (job) => {
      const handler = handlers[job.name];
      if (!handler) throw new Error(`Unknown notification job: ${job.name}`);
      const result = await handler(job);
      // Mirror a handful of these alerts into team chat. Deliberately AFTER the
      // handler and never awaited into its result: the email is the contract,
      // the chat line is a convenience, and it is idempotent per event so a job
      // retry does not post twice.
      if (hasChatUpdate(job.name)) {
        postBusinessUpdate(job.name, job.data, { jobId: job.id }).catch(() => {});
      }
      return result;
    },
    {
      connection: createConnection(),
      concurrency: 5,
    }
  );

  worker.on('completed', (job) => {
    console.log(`[NotificationWorker] Job completed: ${job.id} (${job.name})`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[NotificationWorker] Job failed: ${job?.id} (${job?.name}) —`, err.message);
    if (process.env.SENTRY_DSN && shouldReportJobFailure(job, err)) {
      Sentry.withScope((scope) => {
        scope.setContext('queue_job', { jobId: job?.id, jobName: job?.name, jobData: job?.data });
        Sentry.captureException(err);
      });
    }
  });

  console.log('[NotificationWorker] Started');
  return worker;
}
