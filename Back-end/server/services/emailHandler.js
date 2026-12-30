/**
 * Email Handler Service
 * Handles all email notifications via Zoho ZeptoMail.
 *
 * The provider is intentionally isolated to this file: the rest of the app only
 * depends on the public interface (sendEmail / sendMagicLinkEmail / getStatus),
 * so changing provider never touches routes/controllers/workers.
 *
 * Messages are built with PascalCase field names (From, To, TextBody, Attachments
 * [{ Name, Content, ContentType }]…) — the shape every caller already produces —
 * and services/email/zeptomailClient.js maps them onto the ZeptoMail API.
 * (Postmark was the provider until 2026-10; its field names stayed.)
 */

import { NO_MAILBOX_ERROR } from '../utils/jobFailureReport.js';
import { MAIL_PURPOSE, isCareersMailbox } from '../utils/careersMailbox.js';
import { ZeptoMailClient } from './email/zeptomailClient.js';
import {
  isCreditExhausted,
  raiseCreditExhaustedAlert,
  markCreditExhausted,
  clearCreditExhausted,
} from './email/creditAlert.js';
import { recordEmail, emailTrack, ORDER_STATUS_EVENT, PROGRESS_EVENT } from './customerMessageLog.js';

const PROVIDER = 'zeptomail';

class EmailHandler {
  constructor() {
    this.isEnabled = false;
    this.client = null;
    this.fromEmail = null;
    this.fromName = null;
    this.retryAttempts = parseInt(process.env.NOTIFICATION_RETRY_ATTEMPTS || '3');
    this.retryDelay = parseInt(process.env.NOTIFICATION_RETRY_DELAY || '1000');

    this.initialize();
  }

  /**
   * Helper to log messages only in non-test environment
   */
  log(message) {
    if (process.env.NODE_ENV !== 'test') {
      console.log(message);
    }
  }

  /**
   * Helper to log errors only in non-test environment
   */
  error(message, ...args) {
    if (process.env.NODE_ENV !== 'test') {
      console.error(message, ...args);
    }
  }

  /**
   * Build the ZeptoMail client and validate configuration.
   */
  initialize() {
    const token = process.env.ZEPTOMAIL_SEND_MAIL_TOKEN;
    this.fromEmail = process.env.EMAIL_FROM_ADDRESS;
    this.fromName = process.env.EMAIL_FROM_NAME || 'Autobacs';

    // Reset enabled state so re-initialize (used by diagnostics/tests) is idempotent
    this.isEnabled = false;
    this.client = null;

    // Check if email notifications are enabled (only the literal string 'false' disables)
    const enableEmail = process.env.ENABLE_EMAIL_NOTIFICATIONS !== 'false';

    // In test environment, suppress errors about missing credentials (mock mode)
    if (process.env.NODE_ENV === 'test') {
      if (!token || !this.fromEmail) {
        return;
      }
    }

    if (!enableEmail) {
      this.log('[EmailHandler] Email notifications disabled via configuration');
      return;
    }

    // Validate required credentials
    if (!token) {
      this.error('[EmailHandler] ZEPTOMAIL_SEND_MAIL_TOKEN not found in environment variables');
      this.error('[EmailHandler] Email notifications DISABLED');
      return;
    }

    if (!this.fromEmail) {
      this.error('[EmailHandler] EMAIL_FROM_ADDRESS not found in environment variables');
      this.error('[EmailHandler] Email notifications DISABLED');
      return;
    }

    // Validate sender email format
    if (!this.isValidEmail(this.fromEmail)) {
      this.error(`[EmailHandler] Invalid sender email format: ${this.fromEmail}`);
      this.error('[EmailHandler] Email notifications DISABLED');
      return;
    }

    try {
      const timeoutMs = parseInt(process.env.ZEPTOMAIL_TIMEOUT_MS || '', 10);
      this.client = new ZeptoMailClient({
        token,
        apiUrl: process.env.ZEPTOMAIL_API_URL || undefined,
        timeoutMs: Number.isNaN(timeoutMs) ? undefined : timeoutMs,
      });
      this.isEnabled = true;
      this.log(`[EmailHandler] Initialized successfully (ZeptoMail) | sender: ${this.fromEmail}`);
    } catch (error) {
      this.error('[EmailHandler] Failed to initialize ZeptoMail:', error.message);
      this.error('[EmailHandler] Email notifications DISABLED');
    }
  }

  /**
   * Send email with retry logic
   * @param {Object} options - Email options
   * @param {string} options.to - Recipient email
   * @param {string} options.subject - Email subject
   * @param {string} options.text - Plain text body
   * @param {string} options.html - HTML body (optional)
   * @param {Array<Object>} options.attachments - Attachments (optional), either provider:
   *        [{ Name, Content (base64), ContentType }]
   * @param {string} options.fromEmail - Override sender address (optional; must be on a
   *        domain verified in ZeptoMail). Defaults to EMAIL_FROM_ADDRESS.
   * @param {string} options.fromName - Override sender display name (optional).
   * @param {string} options.replyTo - Reply-To address (optional). Support mail uses
   *        this to carry a signed per-ticket token, so a customer's reply is
   *        threaded back to the right conversation even when their client drops
   *        the References header.
   * @param {Object<string,string>} options.headers - Extra RFC 5322 headers
   *        (optional), e.g. In-Reply-To / References for threading and
   *        `Auto-Submitted: auto-generated` so other autoresponders do not reply
   *        to our automated mail. Empty values are dropped.
   * @param {string} options.purpose - What the email is for. Only `careers`
   *        (MAIL_PURPOSE.CAREERS) may reach the careers mailbox — see utils/careersMailbox.js.
   * @param {Object} options.track - Set (services/customerMessageLog.js emailTrack) when
   *        this email is going to a CUSTOMER: the outcome — sent, failed or skipped, and
   *        why — is then written to the message history staff read. Staff, supplier and
   *        careers mail leaves it out. Recording never changes or fails the send.
   * @returns {Promise<Object>} - Result with success status and details
   */
  async sendEmail({ track, ...options }) {
    const result = await this.deliver(options);
    await recordEmail(track, { to: options.to, subject: options.subject, result });
    return result;
  }

  /** The send itself — every early return and the retry loop. Only sendEmail calls it. */
  async deliver({ to, subject, text, html, attachments, fromEmail, fromName, replyTo, headers, purpose }) {
    const provider = PROVIDER;

    // Check if service is enabled
    if (!this.isEnabled) {
      return {
        success: false,
        error: 'Email service not enabled',
        provider,
        fallbackToConsole: true
      };
    }

    // Company staff accounts carry an internal `.invalid` address (config/staff.js)
    // with no mailbox behind it. Never send there: it would bounce, and bounces
    // count against the sender reputation every customer email depends on.
    if (typeof to === 'string' && /@[^@\s]+\.invalid$/i.test(to.trim())) {
      return {
        success: false,
        skipped: true,
        error: NO_MAILBOX_ERROR,
        provider,
        retryable: false
      };
    }

    // The careers mailbox takes employment email only. Checked here, at the one
    // place every email passes, so no store email can reach it — including ones
    // written after this rule. Not retryable: it is a decision, not a failure.
    if (purpose !== MAIL_PURPOSE.CAREERS && isCareersMailbox(to)) {
      this.log(`[EmailHandler] Not sent to ${to}: the careers mailbox receives employment email only | Subject: ${subject}`);
      return {
        success: false,
        skipped: true,
        error: 'The careers mailbox receives employment email only',
        provider,
        retryable: false
      };
    }

    // Validate recipient email
    if (!this.isValidEmail(to)) {
      return {
        success: false,
        error: `Invalid recipient email: ${to}`,
        provider,
        retryable: false
      };
    }

    // Resolve sender: allow a per-send override (e.g. hi@ for welcome mail) but only
    // if it's a valid address — otherwise fall back to the configured default sender.
    const senderEmail = fromEmail && this.isValidEmail(fromEmail) ? fromEmail : this.fromEmail;
    const senderName = fromName !== undefined ? fromName : this.fromName;

    // Recipient redirect. Non-prod environments run against a restored copy of the
    // production database, where every order and user carries a real customer address —
    // marking a restored order delivered would mail that customer for real. When
    // EMAIL_REDIRECT_TO is set, every message is rerouted to it regardless of `to`, so
    // no real address can be reached. Unset in production, where this is a no-op.
    // Fails closed: a set-but-invalid value refuses the send rather than delivering to `to`.
    const redirectTo = process.env.EMAIL_REDIRECT_TO;
    if (redirectTo && !this.isValidEmail(redirectTo)) {
      this.error(`[EmailHandler] EMAIL_REDIRECT_TO is set but not a valid email (${redirectTo}); refusing to send`);
      return {
        success: false,
        error: 'Invalid EMAIL_REDIRECT_TO',
        provider,
        retryable: false
      };
    }
    const recipient = redirectTo || to;

    // Prepare the message (see the header for the field names).
    const msg = {
      From: senderName ? `${senderName} <${senderEmail}>` : senderEmail,
      To: recipient,
      Subject: redirectTo ? `[test → ${to}] ${subject}` : subject,
      TextBody: text,
      ...(html && { HtmlBody: html }),
      ...(Array.isArray(attachments) && attachments.length > 0 && { Attachments: attachments })
    };

    // Reply-To, validated like any other address so a malformed token can never
    // produce mail the customer cannot reply to.
    if (replyTo && this.isValidEmail(replyTo)) {
      msg.ReplyTo = replyTo;
    }

    // Custom headers are carried as [{ Name, Value }]. Empty/nullish values are
    // dropped rather than sent blank, since an empty In-Reply-To breaks threading
    // in some clients more comprehensively than omitting it.
    if (headers && typeof headers === 'object') {
      const extra = Object.entries(headers)
        .filter(([name, value]) => name && value != null && String(value).trim() !== '')
        .map(([name, value]) => ({ Name: name, Value: String(value) }));
      if (extra.length > 0) msg.Headers = extra;
    }

    // Attempt to send with retry logic
    let lastError = null;

    for (let attempt = 1; attempt <= this.retryAttempts; attempt++) {
      try {
        const response = await this.client.sendEmail(msg);

        const messageId = response?.MessageID;

        // Credit is back (or never ran out): take down the staff-panel banner.
        void clearCreditExhausted();

        this.log(`[EmailHandler] ✓ Email sent via ${provider} to ${recipient}${redirectTo ? ` (redirected from ${to})` : ''} | Subject: ${subject} | MessageID: ${messageId}`);

        return {
          success: true,
          provider,
          messageId,
          attempt,
          recipient,
          ...(redirectTo && { redirectedFrom: to })
        };

      } catch (error) {
        lastError = error;

        // Check if error is retryable
        const isRetryable = this.isRetryableError(error);

        this.error(`[EmailHandler] ✗ ${provider} attempt ${attempt}/${this.retryAttempts} failed for ${recipient}:`, error.message);

        if (!isRetryable || attempt >= this.retryAttempts) {
          // Don't retry if error is not retryable or max attempts reached
          break;
        }

        // Exponential backoff delay
        const delay = this.retryDelay * Math.pow(2, attempt - 1);
        this.log(`[EmailHandler] Retrying in ${delay}ms...`);
        await this.sleep(delay);
      }
    }

    // Out of credit: every send fails until someone tops up, so say so loudly
    // (once an hour, outside email — see services/email/creditAlert.js).
    if (isCreditExhausted(lastError)) {
      void raiseCreditExhaustedAlert({ error: lastError });
      void markCreditExhausted();
    }

    // All attempts failed
    return {
      success: false,
      provider,
      error: this.extractErrorMessage(lastError),
      statusCode: lastError?.statusCode,
      providerErrorCode: lastError?.code,
      retryable: this.isRetryableError(lastError),
      recipient: to
    };
  }

  /**
   * Check if error is retryable
   * @param {Error} error - Error object. The ZeptoMail client exposes statusCode + code
   *        and flags transient network failures `retryable`.
   * @returns {boolean} - True if error is retryable
   */
  isRetryableError(error) {
    if (!error) return false;

    // Out of credit: a retry seconds later cannot succeed, it only delays the
    // caller (a login or reset request waits on this send).
    if (isCreditExhausted(error)) return false;

    const statusCode = error.statusCode;

    // Non-retryable: auth/permission and request-level errors (bad recipient,
    // inactive address, unconfirmed sender signature, etc.)
    const nonRetryable = [401, 403, 404, 422];
    if (nonRetryable.includes(statusCode)) {
      return false;
    }

    // Retryable: rate limits, 5xx server errors, timeouts
    const retryable = [408, 429, 500, 502, 503, 504];
    if (retryable.includes(statusCode)) {
      return true;
    }

    // Network errors are retryable
    if (error.retryable === true) {
      return true;
    }
    if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.code === 'ENOTFOUND') {
      return true;
    }

    return false;
  }

  /**
   * Extract user-friendly error message
   * @param {Error} error - Error object
   * @returns {string} - Error message
   */
  extractErrorMessage(error) {
    if (!error) return 'Unknown error';

    // ZeptoMail errors carry a human-readable .message plus a code, e.g. TM_4001.
    if (error.message) {
      return error.code ? `${error.message} (code ${error.code})` : error.message;
    }

    return 'Failed to send email';
  }

  /**
   * Validate email format
   * @param {string} email - Email address
   * @returns {boolean} - True if valid
   */
  isValidEmail(email) {
    if (!email || typeof email !== 'string') return false;

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  /**
   * Sleep helper for retry delays
   * @param {number} ms - Milliseconds to sleep
   * @returns {Promise} - Promise that resolves after delay
   */
  sleep(ms) {
    if (process.env.NODE_ENV === 'test') {
      return Promise.resolve();
    }
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get handler status
   * @returns {Object} - Status information
   */
  getStatus() {
    return {
      enabled: this.isEnabled,
      provider: PROVIDER,
      fromEmail: this.fromEmail,
      fromName: this.fromName,
      retryAttempts: this.retryAttempts,
      retryDelay: this.retryDelay
    };
  }

  /**
   * Send magic link email for guest account claiming
   * @param {string} to - Recipient email
   * @param {string} token - Magic link token
   * @param {string} orderId - Order ID (optional)
   * @returns {Promise<Object>} - Result with success status
   */
  async sendMagicLinkEmail(to, token, orderId) {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const magicUrl = `${frontendUrl}/claim-order?token=${token}${orderId ? `&orderId=${orderId}` : ''}`;

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Claim Your Autobacs Order</title>
        </head>
        <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0; font-size: 28px;">🎉 Thank You for Your Order!</h1>
          </div>

          <div style="background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px;">
            <h2 style="color: #2563eb; margin-top: 0;">Claim Your Account</h2>

            <p style="font-size: 16px; margin-bottom: 20px;">
              Hi there! 👋
            </p>

            <p style="font-size: 16px; margin-bottom: 20px;">
              You've just placed an order with Autobacs India. Click the button below to claim your account and:
            </p>

            <ul style="font-size: 16px; margin-bottom: 20px; padding-left: 20px;">
              <li>✅ Track your order in real-time</li>
              <li>✅ Get shipping updates</li>
              <li>✅ View order history</li>
              <li>✅ Easy returns & support</li>
            </ul>

            <div style="text-align: center; margin: 30px 0;">
              <a href="${magicUrl}"
                 style="display: inline-block; background: #2563eb; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-size: 16px; font-weight: bold; box-shadow: 0 4px 6px rgba(37, 99, 235, 0.2); transition: transform 0.2s;"
                 onmouseover="this.style.transform='translateY(-2px)'"
                 onmouseout="this.style.transform='translateY(0)'">
                🚀 Claim My Account
              </a>
            </div>

            <p style="font-size: 14px; color: #666; margin: 20px 0;">
              Or copy and paste this link into your browser:
            </p>

            <div style="background: white; border: 2px dashed #ddd; padding: 12px; border-radius: 6px; word-break: break-all; font-size: 13px; color: #2563eb; font-family: monospace;">
              ${magicUrl}
            </div>

            <hr style="border: none; border-top: 1px solid #ddd; margin: 30px 0;">

            <div style="background: #fff3cd; border: 1px solid #ffc107; padding: 15px; border-radius: 6px; font-size: 14px;">
              <strong>⏰ Important:</strong> This link expires in <strong>24 hours</strong>.
              If you didn't place this order, please ignore this email.
            </div>

            <p style="margin-top: 30px; font-size: 14px; color: #999;">
              Questions? Contact us at support@autobacsindia.com
            </p>
          </div>

          <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee; font-size: 12px; color: #999;">
            <p style="margin: 5px 0;">© 2026 Autobacs India. All rights reserved.</p>
            <p style="margin: 5px 0;">This is an automated message, please do not reply.</p>
          </div>
        </body>
      </html>
    `;

    const text = `
      Claim Your Autobacs Order!

      Hi there!

      Thank you for your order with Autobacs India.

      Click the link below to claim your account and track your order:
      ${magicUrl}

      This link expires in 24 hours.

      If you didn't place this order, please ignore this email.

      Questions? Contact us at support@autobacsindia.com

      © 2026 Autobacs India
    `;

    return this.sendEmail({
      to,
      subject: '🎉 Claim Your Autobacs Order - Magic Link Inside',
      text,
      html,
      track: emailTrack('order_claim_link', orderId ? { order: { _id: orderId } } : {}),
    });
  }

  /**
   * Send the order confirmation / receipt email with the invoice PDF attached.
   * The order + user are pre-loaded and the invoice PDF is pre-generated by
   * services/invoiceService.js, so this method stays provider-only (no DB access).
   * @param {Object} params
   * @param {string} params.to - Recipient email
   * @param {Object} params.order - Order document (rupee amounts already computed)
   * @param {Object} [params.user] - User document (name)
   * @param {Array<Object>} [params.attachments] - attachments (order summary PDF)
   * @param {string} [params.paymentLabel] - how it was paid, e.g. "UPI" (resolvePaymentLine)
   * @param {Object|null} [params.deliveryEstimate] - deliveryEstimateService.orderDeliveryEstimate(order)
   * @param {Object|null} [params.shipsFrom] - shipsFromView.shipsFromForCustomer(order); null while switched off
   * @returns {Promise<Object>} - Result with success status
   */
  async sendOrderConfirmation({ to, order, user = null, attachments, paymentLabel = '', deliveryEstimate = null, shipsFrom = null }) {
    const track = emailTrack('order_confirmed', { order, user, key: 'summary' });
    const { orderConfirmationEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = orderConfirmationEmail({ order, user, company: companyInfo, paymentLabel, deliveryEstimate, shipsFrom });

    return this.sendEmail({ to, subject, text, html, attachments, track });
  }

  /** The receipt for one paid extra charge. Provider-only: the caller loaded everything. */
  async sendExtraChargeReceipt({ to, extra, order, user = null, attachments }) {
    const { extraChargeReceiptEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = extraChargeReceiptEmail({ extra, order, user, company: companyInfo });
    const track = emailTrack('order_extra_payment_received', { order, user, key: extra?._id ? `extra:${extra._id}` : '' });
    return this.sendEmail({ to, subject, text, html, attachments, track });
  }

  /**
   * Send a fulfillment status-change email (shipped / delivered / cancelled / refunded).
   * The order + user are pre-loaded by orderStatusEmailService, so this stays
   * provider-only (no DB access). The delivered variant lists the order's products.
   * @param {Object} params
   * @param {string} params.to - Recipient email
   * @param {Object} params.order - Order document (Mongoose doc or lean)
   * @param {string} params.status - New status (shipped|delivered|cancelled|refunded)
   * @param {Object} [params.user] - User document (name)
   * @param {Array<Object>} [params.attachments] - attachments (e.g. shipping slip PDF)
   * @returns {Promise<Object>} - Result with success status
   */
  async sendOrderStatusUpdate({ to, order, status, user = null, attachments, payment = null, shipment = null, refund = null, note = '', logKey = '', deliveryEstimate = null }) {
    const { orderStatusEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    // `shipment` present = this email is about ONE parcel of a multi-parcel order, so
    // the template lists that box's contents and what is still to come.
    const { subject, text, html } = orderStatusEmail({ order, user, status, company: companyInfo, payment, shipment, refund, note, deliveryEstimate });

    // `logKey` is the caller's once-only key for this event, so a retried job updates
    // one history row instead of adding another.
    const track = emailTrack(ORDER_STATUS_EVENT[status] || 'other', { order, user, key: logKey });
    return this.sendEmail({ to, subject, text, html, attachments, track });
  }

  /**
   * Progress between "confirmed" and "shipped" (preparing / packed / courier booked)
   * and the "still on it" note — provider-only; the idempotency and relevance checks
   * live in orderProgressService.
   */
  async sendOrderProgress({ to, order, user = null, kind, shipment = null, shipments = [], stage = null, now = Date.now(), balanceDue = false, logKey = '' }) {
    const { orderProgressEmail } = await import('../utils/orderProgressEmail.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = orderProgressEmail({ order, user, kind, shipment, shipments, stage, now, balanceDue, company: companyInfo });
    const track = emailTrack(PROGRESS_EVENT[kind] || 'other', { order, user, key: logKey });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /**
   * "Your delivery details were updated" — provider-only; the change detection,
   * idempotency and rate guard live in deliveryUpdateEmailService.
   */
  async sendDeliveryUpdate({ to, order, user = null, shipment = null, details, logKey = '' }) {
    const { deliveryUpdateEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = deliveryUpdateEmail({ order, user, shipment, details, company: companyInfo });
    const track = emailTrack('delivery_details_updated', { order, user, key: logKey });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /** Every pre-order email — provider-only; the once-only claim is in preOrderEmailService. */
  async sendPreOrder({ kind, key, to, order, user = null }) {
    const { PRE_ORDER_EMAILS } = await import('../utils/preOrderEmails.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = PRE_ORDER_EMAILS[kind]({ order, user, company: companyInfo });
    const track = emailTrack('other', { order, user, key: `preorder-${key}:${order._id}` });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /** The installation-date email — provider-only; switch, wording and once-only claim: installerJourney/customerMessage. */
  async sendInstallerDate({ to, order, user = null, record, wording, kind, key }) {
    const { installerDateEmail } = await import('../utils/installerMessage.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = installerDateEmail({ order, user, record, wording, kind, company: companyInfo });
    const track = emailTrack('other', { order, user, key: `installer-date:${order._id}:${key}` });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /** "We changed a product in your order" — provider-only; switch and once-only claim: productChangeEmailService. */
  async sendProductChanged({ to, order, user = null, change }) {
    const { productChangeEmail } = await import('../utils/productChangeEmail.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = productChangeEmail({ order, user, change, company: companyInfo });
    const track = emailTrack('other', { order, user, key: `product-change:${change._id}` });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /**
   * "Your delivery is running late" — provider-only; when to send, the once-only key
   * and the daily limit live in parcelDelayNoticeService.
   */
  async sendOrderDelayed({ to, order, user = null, shipment, key, logKey = '' }) {
    const { orderDelayEmail } = await import('../utils/orderDelayEmail.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = orderDelayEmail({ order, user, shipment, key, company: companyInfo });
    const track = emailTrack('order_delayed', { order, user, key: logKey });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /**
   * Send the post-delivery review-request email with a CTA per purchased product.
   * The order, user and reviewable product list are pre-built by reviewRequestService,
   * so this stays provider-only (no DB access).
   * @param {Object} params
   * @param {string} params.to - Recipient email
   * @param {Object} params.order - Order document (for the order reference)
   * @param {Object} [params.user] - User document (name)
   * @param {Array<{name: string, slug: string, image: string}>} params.products - Reviewable products
   * @returns {Promise<Object>} - Result with success status
   */
  /**
   * Spin-to-Win: tell the winner what they won.
   *
   * For a coupon prize this email is the ONLY durable copy of the code — the reveal
   * screen is transient and the customer may have closed the tab. Provider-only, like
   * every other send here; idempotency lives in spinPrizeEmailService.
   */
  async sendSpinPrizeEmail({ email, name, orderId, prize, order = null, user = null }) {
    const { spinPrizeEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = spinPrizeEmail({ name, orderId, prize, company: companyInfo });

    const track = emailTrack('spin_prize', { order: order || (orderId ? { _id: orderId } : null), user, name, key: 'spin' });
    return this.sendEmail({ to: email, subject, text, html, track });
  }

  async sendReviewRequest({ to, order, user = null, products, ratingUrl = null }) {
    const { reviewRequestEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = reviewRequestEmail({ order, user, products, company: companyInfo, ratingUrl });

    const track = emailTrack('review_request', { order, user, key: 'review' });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /**
   * Careers: acknowledge a submitted application to the candidate. Sent under the
   * hiring brand (fromName), optionally from a dedicated careers sender if the
   * verified address CAREERS_FROM_EMAIL is configured (else the default sender).
   * @param {Object} params
   * @param {string} params.to - Candidate email
   * @param {Object} params.application - JobApplication doc (fullName, roleTitle)
   * @returns {Promise<Object>} - Result with success status
   */
  async sendCareersAcknowledgement({ to, application }) {
    const { careersAcknowledgementEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = careersAcknowledgementEmail({ application, company: companyInfo });

    return this.sendEmail({
      to, subject, text, html,
      fromEmail: process.env.CAREERS_FROM_EMAIL || undefined,
      fromName: 'Autobacs India',
      purpose: MAIL_PURPOSE.CAREERS,
    });
  }

  /**
   * Careers: notify a candidate their application was not selected. Same sender
   * treatment as the acknowledgement.
   * @param {Object} params
   * @param {string} params.to - Candidate email
   * @param {Object} params.application - JobApplication doc (fullName, roleTitle)
   * @returns {Promise<Object>} - Result with success status
   */
  async sendCareersRejection({ to, application }) {
    const { careersRejectionEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const { subject, text, html } = careersRejectionEmail({ application, company: companyInfo });

    return this.sendEmail({
      to, subject, text, html,
      fromEmail: process.env.CAREERS_FROM_EMAIL || undefined,
      fromName: 'Autobacs India',
      purpose: MAIL_PURPOSE.CAREERS,
    });
  }

  /**
   * Careers: a free-text reply HR sends an applicant from the admin inbox.
   * Same sender treatment as the other candidate emails, so the applicant's
   * answer lands in the careers mailbox.
   * @param {Object} params
   * @param {string} params.to - Applicant email
   * @param {string} params.subject
   * @param {string} params.message - Plain text typed by HR
   * @returns {Promise<Object>} - Result with success status
   */
  async sendCareersReply({ to, subject, message }) {
    const { careersReplyEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const email = careersReplyEmail({ subject, message, company: companyInfo });
    const careersFrom = process.env.CAREERS_FROM_EMAIL || undefined;

    return this.sendEmail({
      to, ...email,
      fromEmail: careersFrom,
      fromName: 'Autobacs India',
      replyTo: careersFrom,
      purpose: MAIL_PURPOSE.CAREERS,
    });
  }

  /**
   * Send the "back in stock" email for an item a customer asked to be notified about.
   * The request/product/variant are pre-resolved by restockNotificationService, so
   * this stays provider-only (no DB access).
   * @param {Object} params
   * @param {string} params.to - Recipient email
   * @param {Object} [params.user] - User document (name)
   * @param {{name: string, slug: string, image: string}} params.product - Product summary
   * @param {string|null} [params.variantId] - Variant subdoc id to preselect on the PDP
   * @param {string|null} [params.variantLabel] - Variant model name (variable products)
   * @returns {Promise<Object>} - Result with success status
   */
  async sendBackInStockEmail({ to, user = null, product, variantId = null, variantLabel = null, logKey = '' }) {
    const { backInStockEmail } = await import('../utils/emailTemplates.js');
    const { companyInfo } = await import('../config/company.js');
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const url = `${frontendUrl}/products/${product.slug}${variantId ? `?variant=${variantId}` : ''}`;

    const { subject, text, html } = backInStockEmail({ product, user, variantLabel, url, company: companyInfo });

    const track = emailTrack('back_in_stock', { user, key: logKey });
    return this.sendEmail({ to, subject, text, html, track });
  }

  /**
   * Send the welcome email on registration.
   * Sent from a friendlier sender (EMAIL_WELCOME_FROM_ADDRESS, e.g. info@autobacsindia.com)
   * than the default transactional noreply@; falls back to the default sender if unset.
   * The address must be on a domain verified in ZeptoMail.
   * @param {string} to - Recipient email
   * @param {Object} params
   * @param {string} params.name - User's name
   * @returns {Promise<Object>} - Result with success status
   */
  async sendWelcomeEmail(to, { name, user = null, record = true } = {}) {
    const { welcomeEmail } = await import('../utils/emailTemplates.js');
    const { subject, text, html } = welcomeEmail({ name });

    return this.sendEmail({
      to,
      subject,
      text,
      html,
      fromEmail: process.env.EMAIL_WELCOME_FROM_ADDRESS || undefined,
      fromName: process.env.EMAIL_WELCOME_FROM_NAME || undefined,
      // `record: false` for a staff or admin account — not a customer message.
      track: record ? emailTrack('welcome', { user, name, key: user?._id ? 'welcome' : '' }) : undefined,
    });
  }
}

// Export singleton instance
export default new EmailHandler();
