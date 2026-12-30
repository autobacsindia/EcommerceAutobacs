/**
 * Email Templates for Authentication
 * HTML and text templates for password reset and email verification
 */
import { formatInvoiceNumber, customerOrderRef } from './invoiceFormat.js';
import { trackOrderUrl, storefrontOrigin } from './storefrontUrl.js';
import { describeEmiPlan } from './paymentMethodDetails.js';
import { buildOrderLines, variantDisplayName } from './orderLines.js';
import { discountLabel } from './quoteDiscount.js';
import { deliveryFeeBreakdown } from './deliveryFeeBreakdown.js';
import { saleEventName } from '../config/festivalThemes.js';
import { streetLines } from './deliveryAddress.js';
import { deliveryEstimateText } from './deliveryEstimateText.js';
import { deliveredQuantityByItem } from './orderFulfilment.js';
import { FITTING_ADVICE, showFittingAdvice } from './fittingAdvice.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName, shipsFromHtml, shipsFromText } from './emailBrand.js';
import { confirmationNote } from './shipsFrom.js';

/**
 * The plain-text name of one display line, WITH its variant.
 *
 * Returns unescaped text: HTML callers must still run it through `esc`. The reward
 * suffix ("free gift you won") is deliberately NOT included, because the text and
 * HTML bodies mark it up differently.
 *
 * Every order email showed only `line.name`, which for a variable product is the
 * PARENT product's name — so a confirmation for "… Filter Cover (Amber / Black)"
 * never told the customer they were getting Black. Centralised here because that
 * bug was four separate copies of the same expression, and a fix applied to three
 * of them would look correct.
 */
// `partNote`: one supplier's part of an item shipped part by part ("Part 1 of 2 · Item").
const lineName = (line) => {
  const name = variantDisplayName(line?.name, line?.variantLabel);
  return line?.partNote ? `${name} — ${line.partNote}` : name;
};

/** "Part 1 of 2 · Comfort Shackles" from a part parcel's line snapshot. */
const partNoteOf = (l) => {
  const no = l.partNo && l.partCount ? `Part ${l.partNo} of ${l.partCount}` : 'Part';
  return l.partWhat ? `${no} · ${l.partWhat}` : no;
};

/**
 * Escape a value for safe interpolation into HTML text/attribute contexts.
 * Product names, variant labels, and Cloudinary URLs can carry `&`/`<`/`"`, which
 * would otherwise break the email markup (or the surrounding attribute).
 */
const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

/**
 * Password Reset Email Template
 * @param {Object} params
 * @param {string} params.name - User's name
 * @param {string} params.resetUrl - Password reset URL with token
 * @param {number} params.expiresInMinutes - Token expiration time in minutes
 * @returns {Object} - { subject, text, html }
 */
export const passwordResetEmail = ({ name, resetUrl, expiresInMinutes = 60 }) => {
  const subject = 'Reset Your Autobacs Password';
  
  const text = `
Hi ${name},

We received a request to reset your password for your Autobacs account.

To reset your password, click the link below:
${resetUrl}

This link will expire in ${expiresInMinutes} minutes for security reasons.

If you didn't request a password reset, please ignore this email and your password will remain unchanged.

For security reasons, this link can only be used once.

If you need assistance, please contact our support team.

Best regards,
Autobacs Team
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      background-color: #f5f5f5;
      margin: 0;
      padding: 0;
    }
    .container {
      max-width: 600px;
      margin: 20px auto;
      background-color: #ffffff;
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .header {
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
      color: white;
      padding: 30px 20px;
      text-align: center;
    }
    .header h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 600;
    }
    .content {
      padding: 40px 30px;
    }
    .greeting {
      font-size: 18px;
      margin-bottom: 20px;
      color: #1f2937;
    }
    .message {
      color: #4b5563;
      margin-bottom: 30px;
      font-size: 16px;
    }
    .button-container {
      text-align: center;
      margin: 35px 0;
    }
    .button {
      display: inline-block;
      padding: 14px 40px;
      background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
      color: white !important;
      text-decoration: none;
      border-radius: 6px;
      font-weight: 600;
      font-size: 16px;
      box-shadow: 0 4px 6px rgba(37, 99, 235, 0.3);
      transition: transform 0.2s;
    }
    .button:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 8px rgba(37, 99, 235, 0.4);
    }
    .expiry-notice {
      background-color: #fef3c7;
      border-left: 4px solid #f59e0b;
      padding: 15px;
      margin: 25px 0;
      border-radius: 4px;
    }
    .expiry-notice strong {
      color: #92400e;
    }
    .security-notice {
      background-color: #f3f4f6;
      padding: 20px;
      border-radius: 6px;
      margin-top: 30px;
      font-size: 14px;
      color: #6b7280;
    }
    .footer {
      background-color: #f9fafb;
      padding: 25px;
      text-align: center;
      border-top: 1px solid #e5e7eb;
      font-size: 14px;
      color: #6b7280;
    }
    .url-fallback {
      word-break: break-all;
      color: #2563eb;
      font-size: 13px;
      margin-top: 15px;
      padding: 10px;
      background-color: #f3f4f6;
      border-radius: 4px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🔐 Password Reset Request</h1>
    </div>
    
    <div class="content">
      <div class="greeting">Hi ${name},</div>
      
      <div class="message">
        We received a request to reset your password for your Autobacs account. 
        To create a new password, please click the button below:
      </div>
      
      <div class="button-container">
        <a href="${resetUrl}" class="button">Reset Your Password</a>
      </div>
      
      <div class="expiry-notice">
        <strong>⏰ Important:</strong> This link will expire in ${expiresInMinutes} minutes for security reasons and can only be used once.
      </div>
      
      <div class="url-fallback">
        If the button doesn't work, copy and paste this link into your browser:<br>
        ${resetUrl}
      </div>
      
      <div class="security-notice">
        <strong>🔒 Security Notice:</strong> If you didn't request a password reset, you can safely ignore this email. 
        Your password will remain unchanged. Someone may have entered your email address by mistake.
      </div>
    </div>
    
    <div class="footer">
      <p><strong>Autobacs</strong> - Premium Automotive Accessories</p>
      <p>Need help? Contact our support team</p>
      <p style="font-size: 12px; margin-top: 15px;">
        This is an automated email, please do not reply directly to this message.
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * Email Verification Template
 * @param {Object} params
 * @param {string} params.name - User's name
 * @param {string} params.verifyUrl - Verification URL with token
 * @param {number} params.expiresInHours - Token expiration time in hours
 * @returns {Object} - { subject, text, html }
 */
export const emailVerificationEmail = ({ name, verifyUrl, expiresInHours = 24 }) => {
  const subject = 'Verify Your Autobacs Account';
  
  const text = `
Hi ${name},

Welcome to Autobacs! We're excited to have you on board.

To complete your registration and verify your email address, please click the link below:
${verifyUrl}

This link will expire in ${expiresInHours} hours.

Once verified, you'll have full access to all Autobacs features including:
• Browse thousands of premium automotive products
• Save items to your wishlist
• Track your orders
• Manage multiple delivery addresses
• Get exclusive deals and offers

If you didn't create an account with Autobacs, please ignore this email.

Best regards,
Autobacs Team
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      background-color: #f5f5f5;
      margin: 0;
      padding: 0;
    }
    .container {
      max-width: 600px;
      margin: 20px auto;
      background-color: #ffffff;
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .header {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%);
      color: white;
      padding: 30px 20px;
      text-align: center;
    }
    .header h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 600;
    }
    .content {
      padding: 40px 30px;
    }
    .greeting {
      font-size: 18px;
      margin-bottom: 20px;
      color: #1f2937;
    }
    .welcome-message {
      font-size: 16px;
      color: #4b5563;
      margin-bottom: 25px;
    }
    .button-container {
      text-align: center;
      margin: 35px 0;
    }
    .button {
      display: inline-block;
      padding: 14px 40px;
      background: linear-gradient(135deg, #10b981 0%, #059669 100%);
      color: white !important;
      text-decoration: none;
      border-radius: 6px;
      font-weight: 600;
      font-size: 16px;
      box-shadow: 0 4px 6px rgba(16, 185, 129, 0.3);
      transition: transform 0.2s;
    }
    .button:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 8px rgba(16, 185, 129, 0.4);
    }
    .features {
      background-color: #f0fdf4;
      padding: 25px;
      border-radius: 6px;
      margin: 25px 0;
    }
    .features h3 {
      margin-top: 0;
      color: #065f46;
      font-size: 16px;
    }
    .features ul {
      margin: 15px 0;
      padding-left: 20px;
    }
    .features li {
      color: #047857;
      margin-bottom: 8px;
      font-size: 14px;
    }
    .expiry-notice {
      background-color: #fef3c7;
      border-left: 4px solid #f59e0b;
      padding: 15px;
      margin: 25px 0;
      border-radius: 4px;
      font-size: 14px;
    }
    .expiry-notice strong {
      color: #92400e;
    }
    .url-fallback {
      word-break: break-all;
      color: #10b981;
      font-size: 13px;
      margin-top: 15px;
      padding: 10px;
      background-color: #f3f4f6;
      border-radius: 4px;
    }
    .footer {
      background-color: #f9fafb;
      padding: 25px;
      text-align: center;
      border-top: 1px solid #e5e7eb;
      font-size: 14px;
      color: #6b7280;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>✨ Welcome to Autobacs!</h1>
    </div>
    
    <div class="content">
      <div class="greeting">Hi ${name},</div>
      
      <div class="welcome-message">
        Thank you for joining Autobacs! We're thrilled to have you as part of our community. 
        To get started and unlock all features, please verify your email address.
      </div>
      
      <div class="button-container">
        <a href="${verifyUrl}" class="button">Verify My Email</a>
      </div>
      
      <div class="features">
        <h3>🚀 What's waiting for you:</h3>
        <ul>
          <li>Browse thousands of premium automotive products</li>
          <li>Save items to your wishlist for later</li>
          <li>Track your orders in real-time</li>
          <li>Manage multiple delivery addresses</li>
          <li>Get exclusive deals and personalized offers</li>
        </ul>
      </div>
      
      <div class="expiry-notice">
        <strong>⏰ Quick Reminder:</strong> This verification link will expire in ${expiresInHours} hours.
      </div>
      
      <div class="url-fallback">
        If the button doesn't work, copy and paste this link into your browser:<br>
        ${verifyUrl}
      </div>
      
      <p style="color: #6b7280; font-size: 14px; margin-top: 25px;">
        If you didn't create an account with Autobacs, you can safely ignore this email.
      </p>
    </div>
    
    <div class="footer">
      <p><strong>Autobacs</strong> - Premium Automotive Accessories</p>
      <p>Need help? Contact our support team</p>
      <p style="font-size: 12px; margin-top: 15px;">
        This is an automated email, please do not reply directly to this message.
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * Password Changed Notification Email
 * @param {Object} params
 * @param {string} params.name - User's name
 * @returns {Object} - { subject, text, html }
 */
export const passwordChangedEmail = ({ name }) => {
  const subject = 'Your Autobacs Password Has Been Changed';
  
  const text = `
Hi ${name},

This is a confirmation that the password for your Autobacs account was successfully changed.

If you made this change, no further action is required.

If you did NOT change your password, please contact our support team immediately as your account may have been compromised.

Best regards,
Autobacs Security Team
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Password Changed</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: #333;
      background-color: #f5f5f5;
      margin: 0;
      padding: 0;
    }
    .container {
      max-width: 600px;
      margin: 20px auto;
      background-color: #ffffff;
      border-radius: 8px;
      overflow: hidden;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    .header {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%);
      color: white;
      padding: 30px 20px;
      text-align: center;
    }
    .content {
      padding: 40px 30px;
    }
    .alert {
      background-color: #fef2f2;
      border-left: 4px solid #ef4444;
      padding: 20px;
      margin: 25px 0;
      border-radius: 4px;
    }
    .alert strong {
      color: #991b1b;
    }
    .footer {
      background-color: #f9fafb;
      padding: 25px;
      text-align: center;
      border-top: 1px solid #e5e7eb;
      font-size: 14px;
      color: #6b7280;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🔐 Password Changed</h1>
    </div>
    
    <div class="content">
      <p>Hi ${name},</p>
      
      <p>This is a confirmation that the password for your Autobacs account was successfully changed.</p>
      
      <p>If you made this change, no further action is required.</p>
      
      <div class="alert">
        <strong>⚠️ Didn't make this change?</strong><br>
        If you did NOT change your password, please contact our support team immediately as your account may have been compromised.
      </div>
    </div>
    
    <div class="footer">
      <p><strong>Autobacs Security Team</strong></p>
      <p>This is an automated security notification</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * Order Confirmation Email Template
 * The ORDER SUMMARY travels as a PDF attachment (the website issues no invoices;
 * Accounts email the GST invoice after dispatch); this email is the human-readable
 * version. All amounts on the order are already in rupees (pricingService).
 * @param {Object} params
 * @param {Object} params.order - Order document
 * @param {Object} [params.user] - User document (name)
 * @param {Object} [params.company] - Company info (name, email)
 * @returns {Object} - { subject, text, html }
 */
export const extraChargeReceiptEmail = ({ extra, order, user = null, company = {} }) => {
  const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const ref = customerOrderRef(order) || extra.orderNumber || formatInvoiceNumber(order);
  const subject = `Payment received — extra charge on order ${ref}`;
  const text = `Hi ${name},

We have received your payment of ${inr(extra.amount)} for the extra charge on order ${ref}.

Reason: ${extra.reason}

Your payment receipt is attached as a PDF. Prices include GST. Your GST invoice will be emailed after dispatch.

Thank you,
${companyName}`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222;">
    <p>Hi ${esc(name)},</p>
    <p>We have received your payment of <strong>${inr(extra.amount)}</strong> for the extra charge on order <strong>${esc(ref)}</strong>.</p>
    <p><strong>Reason:</strong> ${esc(extra.reason)}</p>
    <p>Your payment receipt is attached as a PDF. Prices include GST. Your GST invoice will be emailed after dispatch.</p>
    <p>Thank you,<br>${esc(companyName)}</p>
  </div>`;
  return { subject, text, html };
};

export const orderConfirmationEmail = ({ order, user = null, company = {}, paymentLabel = '', deliveryEstimate = null, shipsFrom = null }) => {
  const inr = (n) =>
    `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // Same sequential number the attached PDF shows (falls back to AB-<id> if unassigned).
  // The order ID leads every customer email (subject + header). No invoice number:
  // the website issues no invoices.
  const ref = customerOrderRef(order);
  const gstNote = 'Prices include GST. Your GST invoice will be emailed after dispatch.';
  const addr = order.shippingAddress || {};
  const deliverTo = [
    addr.fullName,
    ...streetLines(addr),
    [addr.city, addr.state, addr.postalCode].filter(Boolean).join(', '),
  ].filter(Boolean);
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';

  // One shipping rule (owner, 2026-12-11, pilot order #C969B00F): delivery is charged
  // at checkout or not at all — nothing is ever collected at the door. So an order with
  // no delivery fees and no shipping charge shows "₹0.00 (no delivery fee)", never
  // "pay the courier" / "paid on delivery". Display text only: no total changes.
  // Orders with itemised delivery fees show them from the snapshot below.
  const fees = order.deliveryFees || null;
  const noShippingCharge = !fees && !(Number(order.shippingCost) > 0);
  const shippingValue = noShippingCharge
    ? `${inr(0)} (no delivery fee)`
    : fees?.offer?.applied
      ? `${inr(0)} (${saleEventName(fees.offer.code)} offer — you saved ${inr(fees.offer.saving)})`
      : inr(order.shippingCost);
  // Every fee line, from the snapshot: struck through as ₹0 when the Black Friday
  // offer waived them, a normal payable line otherwise.
  const feeView = deliveryFeeBreakdown(order);
  const bfZero = `${inr(0)} (${saleEventName(fees?.offer?.code)} offer)`;
  const feeText = feeView
    ? [
      ...feeView.lines.map((l) => (feeView.waived
        ? `${l.label}: ${inr(l.amount)} → ${bfZero}`
        : `${l.label}: ${inr(l.amount)}`)),
      ...(feeView.couponSaving > 0 ? [`Free delivery (coupon): -${inr(feeView.couponSaving)}`] : []),
      ...feeView.savingsLines.map((x) => `${x.total ? '🎉 ' : ''}${x.label}: ${inr(x.amount)}`),
    ].join('\n')
    : `Shipping: ${shippingValue}`;
  const payableText = feeView
    ? `You paid: products ${inr(feeView.payable.products)} + delivery fees ${inr(feeView.payable.fees)}`
    : '';
  // "Expected delivery: Wed 17 Dec – Sat 20 Dec" — same words as the order page; none
  // when the estimate is unknown (no PIN, an item we cannot time).
  const estimateLine = deliveryEstimateText(deliveryEstimate);

  const subject = `Order confirmed — ${ref}`;

  /*
    Lines shown to the customer = paid items + any won Spin-to-Win goodie, so the email
    matches the parcel and the order page. The goodie is priced FREE and contributes ₹0,
    so every total below (subtotal, discounts, total paid) is untouched — it is a display
    line, never an `Order.items` entry. See utils/orderLines.js.
  */
  const lines = buildOrderLines(order, { audience: 'customer' });
  // A Razorpay offer at checkout (order.gatewayOffer) means the customer paid less
  // than the order total — say so, and show what they actually paid.
  const offer = order.gatewayOffer?.discount > 0 ? order.gatewayOffer : null;
  const offerLabel = offer?.name ? `Razorpay offer (${offer.name})` : 'Razorpay offer';
  const paidAmount = offer ? offer.amountPaid : order.totalAmount;
  const lineAmount = (line) => (line.isFree ? 'FREE' : inr(line.lineTotal));
  const lineLabel = (line) =>
    `${lineName(line)}${line.kind === 'reward' ? ' (free gift you won 🎁)' : ''}`;

  const itemsText = lines
    .map((line) => `  • ${lineLabel(line)} × ${line.quantity} — ${lineAmount(line)}`)
    .join('\n');

  const text = `
Order ID: ${ref}

Hi ${name},

Thank you for your order with ${companyName}. Your payment has been received and your order is confirmed.

${paymentLabel ? `Paid by: ${paymentLabel}\n` : ''}Delivering to: ${deliverTo.join(', ')}
${shipsFrom ? `${shipsFromText(shipsFrom)}\n${confirmationNote(shipsFrom)}\n` : ''}
Items:
${itemsText}

Subtotal: ${inr(order.subtotal)}
${order.couponDiscount ? `Coupon discount: -${inr(order.couponDiscount)}\n` : ''}${order.karmaDiscount ? `Karma points: -${inr(order.karmaDiscount)}\n` : ''}${order.salesDiscount?.amount ? `${discountLabel(order.salesDiscount.percent)}: -${inr(order.salesDiscount.amount)}\n` : ''}${feeText}
${offer ? `Order total: ${inr(order.totalAmount)}\n${offerLabel}: -${inr(offer.discount)}\n` : ''}Total Paid: ${inr(paidAmount)}${payableText ? `\n${payableText}` : ''}
${estimateLine ? `\n${estimateLine}\n` : ''}
Your order summary is attached to this email as a PDF.
${gstNote}

We'll email you a tracking link as soon as your order ships.

Questions? Contact us at ${supportEmail}.

Best regards,
${companyName}
  `.trim();

  const itemRows = lines
    .map(
      (line) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee;">${lineLabel(line)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:center;">${line.quantity}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;${line.isFree ? 'color:#b45309;font-weight:bold;' : ''}">${lineAmount(line)}</td>
      </tr>`
    )
    .join('');

  const totalsRow = (label, value, bold = false) => `
      <tr>
        <td colspan="2" style="padding:4px 0;text-align:right;${bold ? 'font-weight:bold;' : 'color:#555;'}">${label}</td>
        <td style="padding:4px 0;text-align:right;${bold ? 'font-weight:bold;' : 'color:#555;'}">${value}</td>
      </tr>`;

  const feeRowsHtml = feeView
    ? [
      ...feeView.lines.map((l) => (feeView.waived
        ? totalsRow(l.label, `<s style="color:#999;">${inr(l.amount)}</s> <strong style="color:#15803d;">${bfZero}</strong>`)
        : totalsRow(l.label, inr(l.amount)))),
      feeView.couponSaving > 0 ? totalsRow('Free delivery (coupon)', `- ${inr(feeView.couponSaving)}`) : '',
      ...feeView.savingsLines.map((x) => `<tr><td colspan="2" style="padding:4px 8px;text-align:right;background:#f0fdf4;color:#15803d;${x.total ? 'font-weight:bold;' : ''}">${x.total ? '🎉 ' : ''}${x.label}</td><td style="padding:4px 8px;text-align:right;background:#f0fdf4;color:#15803d;${x.total ? 'font-weight:bold;' : ''}">${inr(x.amount)}</td></tr>`),
    ].join('')
    : '';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Order Confirmed</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">Order Confirmed ✅</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;letter-spacing:.04em;">${ref}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${escapeHtml(name)},</p>
      <p>Thank you for your order with <strong>${companyName}</strong>. Your payment has been received and your order is confirmed.</p>
      ${paymentLabel ? `<p style="color:#555;margin:4px 0;">Paid by: <strong>${escapeHtml(paymentLabel)}</strong></p>` : ''}
      <p style="color:#555;margin:4px 0;">Delivering to: ${deliverTo.map(escapeHtml).join(', ')}</p>
      ${shipsFromHtml(shipsFrom, confirmationNote(shipsFrom))}

      <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:14px;">
        <thead>
          <tr>
            <th style="text-align:left;padding:8px 0;border-bottom:2px solid ${EMAIL_BRAND.green};">Item</th>
            <th style="text-align:center;padding:8px 0;border-bottom:2px solid ${EMAIL_BRAND.green};">Qty</th>
            <th style="text-align:right;padding:8px 0;border-bottom:2px solid ${EMAIL_BRAND.green};">Amount</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
        <tfoot>
          ${totalsRow('Subtotal', inr(order.subtotal))}
          ${order.couponDiscount ? totalsRow(`Coupon${order.couponCode ? ` (${order.couponCode})` : ''}`, `- ${inr(order.couponDiscount)}`) : ''}
          ${order.karmaDiscount ? totalsRow('Karma points', `- ${inr(order.karmaDiscount)}`) : ''}
          ${order.salesDiscount?.amount ? totalsRow(discountLabel(order.salesDiscount.percent), `- ${inr(order.salesDiscount.amount)}`) : ''}
          ${feeView ? feeRowsHtml : totalsRow('Shipping', shippingValue)}
          ${offer ? totalsRow('Order total', inr(order.totalAmount)) : ''}
          ${offer ? totalsRow(offerLabel, `- ${inr(offer.discount)}`) : ''}
          ${totalsRow('Total Paid', inr(paidAmount), true)}
          ${payableText ? `<tr><td colspan="3" style="padding:4px 0;text-align:right;font-size:12px;color:#555;">${payableText}</td></tr>` : ''}
        </tfoot>
      </table>
      ${estimateLine ? `<p style="margin-top:16px;padding:10px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;">🚚 <strong>${escapeHtml(estimateLine)}</strong></p>` : ''}

      <p style="margin-top:24px;background:#f0f9ff;border:1px solid #bae6fd;padding:12px;border-radius:6px;font-size:14px;">
        📎 Your order summary is attached to this email as a PDF.<br>
        <span style="color:#555;">${gstNote}</span>
      </p>
      <p style="font-size:14px;margin-top:16px;">We'll email you a tracking link as soon as your order ships.</p>
      <p style="font-size:13px;color:#999;margin-top:24px;">Questions? Contact us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${companyName}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * Welcome Email Template (sent once, when the account is verified — see
 * routes/auth.js sendWelcomeOnce). Sent from EMAIL_WELCOME_FROM_ADDRESS.
 *
 * Built for email clients, not browsers: tables, inline styles, a bulletproof
 * button, no web font required (DM Sans where supported, Arial otherwise), and
 * `color-scheme: light` so dark-mode clients do not invert the brand colours.
 * The customer's name is the only user input and is always escaped.
 *
 * @param {Object} params
 * @param {string} [params.name] - User's name
 * @param {string} [params.siteUrl] - Storefront origin (defaults to the live site)
 * @returns {Object} - { subject, text, html }
 */
export const welcomeEmail = ({ name, siteUrl } = {}) => {
  const given = String(name || '').trim().split(/\s+/)[0] || '';
  const firstName = given || 'there';
  const safeName = escapeHtml(firstName);
  const site = String(siteUrl || 'https://www.autobacsindia.com').replace(/\/$/, '');
  const year = new Date().getFullYear();
  const subject = given ? `Welcome to Autobacs India, ${given} 🎉` : 'Welcome to Autobacs India 🎉';

  const garageUrl = `${site}/account/garage`;
  const shopUrl = `${site}/products`;
  const consultUrl = `${site}/consultation`;
  const font = "'DM Sans',Arial,Helvetica,sans-serif";

  const text = `
Hi ${firstName},

Welcome to Autobacs India — your account is ready.

Here's what you can do from today:
  • Shop performance mods & upgrades — genuine parts from Ironman 4x4, Profender, Brembo, Bushranger and more.
  • Save your cars to your garage — we'll show you only the parts that fit them: ${garageUrl}
  • Track your orders in real time — live updates from dispatch to your door.

Not sure what fits your build? Book a free consultation with a specialist: ${consultUrl}

Start shopping: ${shopUrl}

See you on the road,
Team Autobacs India

Need help?
Questions: info@autobacsindia.com
Order tracking & product queries: support@autobacsindia.com
Grievances: grievance@autobacsindia.com

© ${year} Autobacs India. All rights reserved.
  `.trim();

  const feature = (icon, title, body, last = false) => `
                <tr>
                  <td width="52" valign="top" style="padding:16px 0;${last ? '' : 'border-bottom:1px solid #EDF1EE;'}">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                      <td width="40" height="40" align="center" valign="middle" style="width:40px;height:40px;background:#E8F5EC;border-radius:12px;font-size:18px;line-height:40px;">${icon}</td>
                    </tr></table>
                  </td>
                  <td valign="top" style="padding:16px 0 16px 14px;${last ? '' : 'border-bottom:1px solid #EDF1EE;'}font-family:${font};">
                    <p style="margin:0;font-size:15px;line-height:22px;font-weight:700;color:#0F1111;">${title}</p>
                    <p style="margin:4px 0 0 0;font-size:13px;line-height:20px;color:#55605A;">${body}</p>
                  </td>
                </tr>`;

  const trust = (title, body) => `
                  <td class="stack" width="33%" valign="top" style="padding:0 6px;">
                    <p style="margin:0;font-family:${font};font-size:12px;line-height:18px;font-weight:700;color:#0A5C33;">${title}</p>
                    <p style="margin:2px 0 10px 0;font-family:${font};font-size:12px;line-height:18px;color:#6B756F;">${body}</p>
                  </td>`;

  const html = `
<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>Welcome to Autobacs India</title>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700;800&display=swap" rel="stylesheet">
  <style>
    :root { color-scheme: light only; supported-color-schemes: light only; }
    a { text-decoration: none; }
    @media only screen and (max-width:620px) {
      .container { width:100% !important; border-radius:0 !important; }
      .px { padding-left:22px !important; padding-right:22px !important; }
      .hero-title { font-size:27px !important; line-height:33px !important; }
      .stack { display:block !important; width:100% !important; padding:0 !important; }
      .btn a { display:block !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#EEF2EF;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;">

  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#EEF2EF;font-size:1px;line-height:1px;">
    Your account is ready, ${safeName}. Save your cars to your garage and see only the upgrades that fit.&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;
  </div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#EEF2EF;">
    <tr>
      <td align="center" style="padding:32px 12px;">

        <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 12px 40px rgba(10,40,25,0.10);">

          <!-- Logo bar -->
          <tr>
            <td class="px" style="background:#0B0F0D;padding:24px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="middle">
                  <a href="${site}" target="_blank" style="text-decoration:none;">
                    <img src="${site}/images/autobacs-logo-v2-white.png" width="150" alt="Autobacs India" style="display:block;width:150px;max-width:150px;height:auto;border:0;outline:none;color:#FFFFFF;font-family:${font};font-size:20px;font-weight:800;">
                  </a>
                </td>
                <td align="right" valign="middle" style="font-family:${font};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#7E8A83;">
                  Member since ${year}
                </td>
              </tr></table>
            </td>
          </tr>

          <!-- Brand stripe: the logo's green / white / grey -->
          <tr>
            <td style="font-size:0;line-height:0;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td width="60%" height="4" style="background:#0F7A43;height:4px;font-size:0;line-height:0;">&nbsp;</td>
                <td width="25%" height="4" style="background:#E6ECE8;height:4px;font-size:0;line-height:0;">&nbsp;</td>
                <td width="15%" height="4" style="background:#7A7F7C;height:4px;font-size:0;line-height:0;">&nbsp;</td>
              </tr></table>
            </td>
          </tr>

          <!-- Hero -->
          <tr>
            <td class="px" bgcolor="#0A5C33" style="background-color:#0A5C33;background-image:linear-gradient(135deg,#0B6B3B 0%,#0A5C33 55%,#07432A 100%);padding:44px 40px 46px 40px;">
              <p style="margin:0 0 12px 0;font-family:${font};font-size:11px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;color:#7FE0A6;">
                Your account is ready
              </p>
              <h1 class="hero-title" style="margin:0;font-family:${font};font-size:34px;line-height:40px;font-weight:800;letter-spacing:-0.8px;color:#FFFFFF;">
                Welcome aboard, ${safeName}&nbsp;&#127881;
              </h1>
              <p style="margin:16px 0 0 0;font-family:${font};font-size:16px;line-height:25px;color:#D3EADB;">
                Your ride, your build &mdash; and a team that knows both. Let&rsquo;s get started.
              </p>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td class="px" style="padding:36px 40px 4px 40px;font-family:${font};font-size:15px;line-height:24px;color:#0F1111;">
              Here&rsquo;s what you can do from today:
            </td>
          </tr>

          <!-- Features -->
          <tr>
            <td class="px" style="padding:6px 40px 0 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${feature('&#9881;&#65039;', 'Shop performance mods &amp; upgrades', 'Genuine accessories and parts from Ironman 4x4, Profender, Brembo, Bushranger and more.')}
${feature('&#128663;', 'Save your cars to your garage', 'Add your vehicles once and we&rsquo;ll show you only the parts that fit them.')}
${feature('&#128230;', 'Track your orders in real time', 'Live updates from dispatch to your door.', true)}
              </table>
            </td>
          </tr>

          <!-- CTA -->
          <tr>
            <td align="center" class="px" style="padding:32px 40px 10px 40px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn">
                <tr>
                  <td align="center" bgcolor="#0A5C33" style="border-radius:999px;background:#0A5C33;">
                    <a href="${garageUrl}" target="_blank" style="display:inline-block;padding:16px 40px;font-family:${font};font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;">
                      Add your car &rarr;
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 0 0;font-family:${font};font-size:13px;line-height:20px;color:#55605A;">
                or <a href="${shopUrl}" target="_blank" style="color:#0A5C33;font-weight:700;text-decoration:none;">start shopping</a>
              </p>
            </td>
          </tr>

          <!-- Specialist -->
          <tr>
            <td class="px" style="padding:24px 40px 8px 40px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F4F8F5;border:1px solid #DCEBE1;border-radius:12px;">
                <tr>
                  <td style="padding:18px 20px;font-family:${font};">
                    <p style="margin:0;font-size:14px;line-height:21px;font-weight:700;color:#0F1111;">Not sure what fits your build?</p>
                    <p style="margin:4px 0 0 0;font-size:13px;line-height:20px;color:#55605A;">
                      Talk to a specialist before you buy &mdash; fitment advice is free.
                      <a href="${consultUrl}" target="_blank" style="color:#0A5C33;font-weight:700;text-decoration:none;">Book a free consultation &rarr;</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Trust strip -->
          <tr>
            <td class="px" style="padding:22px 34px 6px 34px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
${trust('Genuine brands', 'Original parts from the brands we stock.')}
${trust('Fitment experts', 'Advice from people who build cars.')}
${trust('Secure payments', 'UPI, cards, net banking and EMI.')}
              </tr></table>
            </td>
          </tr>

          <!-- Sign-off -->
          <tr>
            <td class="px" style="padding:18px 40px 34px 40px;font-family:${font};font-size:15px;line-height:24px;color:#0F1111;">
              See you on the road,<br>
              <strong>Team Autobacs India</strong>
            </td>
          </tr>

          <!-- Contact -->
          <tr>
            <td class="px" style="padding:22px 40px;background:#F4F7F5;border-top:1px solid #E1E8E3;font-family:${font};font-size:12px;line-height:20px;color:#6B756F;">
              <strong style="color:#0F1111;">Need help?</strong><br>
              Questions: <a href="mailto:info@autobacsindia.com" style="color:#0A5C33;text-decoration:none;font-weight:600;">info@autobacsindia.com</a><br>
              Order tracking &amp; product queries: <a href="mailto:support@autobacsindia.com" style="color:#0A5C33;text-decoration:none;font-weight:600;">support@autobacsindia.com</a><br>
              Grievances: <a href="mailto:grievance@autobacsindia.com" style="color:#0A5C33;text-decoration:none;font-weight:600;">grievance@autobacsindia.com</a>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" class="px" style="padding:4px 40px 26px 40px;background:#F4F7F5;font-family:${font};font-size:11px;line-height:18px;color:#97A09A;">
              <a href="${site}" target="_blank" style="color:#55605A;text-decoration:none;font-weight:700;">autobacsindia.com</a>
              &nbsp;&middot;&nbsp;
              <a href="https://www.instagram.com/autobacsindia/" target="_blank" style="color:#55605A;text-decoration:none;font-weight:700;">Instagram</a>
              &nbsp;&middot;&nbsp;
              <a href="https://www.youtube.com/channel/UCsaXH8a2Ci1P85hOZWGDQcw" target="_blank" style="color:#55605A;text-decoration:none;font-weight:700;">YouTube</a><br>
              You&rsquo;re receiving this because you created an account at autobacsindia.com.<br>
              &copy; ${year} Autobacs India. All rights reserved.
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

// Per-status copy for the fulfillment status-change email. Keeps orderStatusEmail
// declarative — subject/heading/blurb only; the delivered variant also lists items.
const STATUS_COPY = {
  shipped: {
    subject: (ref) => `Your order is on its way — ${ref}`,
    heading: 'Your order has shipped 🚚',
    blurb: 'Good news! Your order is on its way. You can track it any time using the link below.',
  },
  delivered: {
    subject: (ref) => `Delivered — ${ref}`,
    heading: 'Your order has been delivered ✅',
    blurb: "Your order has been delivered. We hope you love it! Here's what arrived:",
  },
  cancelled: {
    subject: (ref) => `Your order was cancelled — ${ref}`,
    heading: 'Your order was cancelled',
    blurb: 'Your order has been cancelled. Any eligible refund will be processed to your original payment method.',
  },
  refunded: {
    subject: (ref) => `Refund processed — ${ref}`,
    heading: 'Your refund has been processed 💳',
    blurb: 'Your refund has been processed. It may take a few business days to reflect in your account, depending on your bank.',
  },
  // `returned` is the fulfillment status set when a return is completed (distinct from
  // `refunded`, the payment-axis outcome delivered via the Razorpay refund webhook). The
  // return-accepted email; the separate `refunded` email confirms the money movement.
  returned: {
    subject: (ref) => `Return completed — ${ref}`,
    heading: 'Your return is complete ↩️',
    blurb: 'We\'ve completed your return. Any eligible refund is processed to your original payment method and you\'ll get a separate confirmation once it\'s on its way.',
  },
  // ── Courier steps recorded by operations in the team panel (one parcel each) ──
  out_for_delivery: {
    subject: (ref) => `Out for delivery today — ${ref}`,
    heading: 'Your order is out for delivery 📦',
    blurb: 'Your parcel is out for delivery today. Please keep your phone handy so the courier can reach you.',
  },
  delivery_failed: {
    subject: (ref) => `Delivery attempt missed — ${ref}`,
    heading: "We couldn't deliver your parcel today",
    blurb: "The courier tried to deliver your parcel but couldn't complete the delivery. They usually try again on the next working day. If you need to change anything, please contact us.",
  },
  // ── Payment axis ──
  payment_failed: {
    subject: (ref) => `Your payment didn't go through — ${ref}`,
    heading: "Your payment didn't go through",
    blurb: "Your payment for this order didn't go through, so the order is not confirmed yet. If any money left your account, your bank returns it automatically, usually within 5–7 working days.",
  },
  // The Razorpay refund was created; the money is not in the customer's account yet.
  // The `refunded` email above follows when Razorpay confirms it (refund.processed).
  refund_initiated: {
    subject: (ref) => `Refund started — ${ref}`,
    heading: "We've started your refund 💳",
    blurb: "We've started your refund to your original payment method. It usually reaches your account in 5–9 business days, depending on your bank. We'll email you again once it's done.",
  },
};

/** Statuses that are about one courier step on one parcel (see STATUS_COPY). */
const PARCEL_STEP_STATUSES = new Set(['out_for_delivery', 'delivery_failed']);
/** Statuses whose email carries the tracking block (number, courier, links). */
const TRACKING_STATUSES = new Set(['shipped', ...PARCEL_STEP_STATUSES]);
/** ₹1,234.50 — the rupee format every other customer email here uses. */
const formatRupees = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Fulfillment status-change email (shipped / delivered / cancelled / refunded, plus
 * out_for_delivery / delivery_failed / payment_failed / refund_initiated).
 * The delivered variant lists the order's line items (name, qty, thumbnail).
 * @param {Object} params
 * @param {Object} params.order - Order document
 * @param {Object} [params.user] - User document (name)
 * @param {string} params.status - New status
 * @param {Object} [params.company] - Company info (name, email)
 * @param {{amount: number}|null} [params.refund] - refund_initiated: the amount in ₹
 * @param {string} [params.note] - delivery_failed: the note operations recorded on the
 *   step (already shown to the customer on the order page)
 * @returns {Object} - { subject, text, html }
 */
export const orderStatusEmail = ({ order, user = null, status, company = {}, payment = null, shipment = null, refund = null, note = '', deliveryEstimate = null }) => {
  /*
    PARTIAL SHIPMENT. `shipment` present means this email is about ONE parcel of an
    order going out in several. The customer must be told which box this is, what is in
    it, and what is still to come — a bare "your order has shipped" for parcel 2 of 3
    reads as a duplicate of parcel 1 and teaches people to ignore the emails.

    `isPartial` is false for a single-parcel order even when a shipment is attached, so
    the ordinary case keeps its familiar wording rather than gaining a pointless
    "Parcel 1 of 1".
  */
  const liveParcels = (order.shipments || []).filter((sh) => sh.status !== 'lost');
  const parcelCount = liveParcels.length;
  /*
    Position among LIVE parcels, not the stored `sequence`. Sequence is a permanent id
    assigned at creation; once a parcel is written off as lost, sequence 2 of two
    remaining boxes would print as "Parcel 2 of 1".
  */
  const parcelIndex = shipment
    ? liveParcels.findIndex((sh) => String(sh._id) === String(shipment._id)) + 1
    : 0;

  const copy = STATUS_COPY[status] || {
    subject: (ref) => `Order update — ${ref}`,
    heading: 'Your order status has been updated',
    blurb: `Your order status is now: ${status}.`,
  };
  const ref = `AB-${order._id.toString().slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  // Paid items + any won goodie. FREE line, ₹0 — no total in this email is affected.
  // See utils/orderLines.js.
  const allLines = buildOrderLines(order, { audience: 'customer' });

  /*
    When this email is about one parcel, list THAT parcel's contents rather than the
    whole order. A "shipped" email that lists items still sitting in the warehouse is
    worse than no list at all — the customer opens the box and thinks something was
    stolen in transit.
  */
  const parcelLines = shipment
    ? (() => {
        const byItem = new Map((shipment.lines || []).map((l) => [String(l.itemId), l]));
        const inThisBox = allLines
          .filter((line) => line.kind === 'sale' && byItem.has(String(line.itemId)))
          .map((line) => {
            const l = byItem.get(String(line.itemId));
            return { ...line, quantity: l.quantity, ...(l.partId ? { partNote: partNoteOf(l) } : {}) };
          });
        // The gift travels in exactly one parcel; only that parcel's email lists it.
        if (shipment.includesReward) {
          const gift = allLines.find((line) => line.kind === 'reward');
          if (gift) inThisBox.push(gift);
        }
        return inThisBox;
      })()
    : allLines;

  const statusLines = shipment ? parcelLines : allLines;

  /*
    "Still to come" = what the customer has NOT got yet and is not in this box.

    Note this is deliberately NOT "not yet in any parcel". Whether a colleague has
    already boxed the remaining item is a warehouse fact the customer neither knows nor
    cares about — from their side, anything that has not arrived is still coming. Using
    the warehouse definition made this block render empty exactly when every item was
    already assigned to a parcel, which is the common case and the one that most needs
    the explanation.
  */
  const stillToCome = shipment
    ? (() => {
        /*
          What the customer has once this box lands: this box plus every parcel already
          delivered, counted as if all had arrived. The same part-aware count as the
          order's own (utils/orderFulfilment.js), so for an item shipped part by part,
          one supplier's part in this box does not make the whole item "not to come".
        */
        const sameBox = (sh) => String(sh._id) === String(shipment._id);
        const others = (order.shipments || []).filter((sh) => !sameBox(sh));
        const received = deliveredQuantityByItem({
          items: order.items,
          workflow: order.workflow,
          shipments: [...others, { ...(shipment.toObject?.() ?? shipment), status: 'delivered' }],
        });
        // Items this box carries one part of: what is still coming is the other part(s).
        const partItems = new Set((shipment.lines || []).filter((l) => l.partId).map((l) => String(l.itemId)));
        const pending = allLines
          .filter((line) => line.kind === 'sale')
          .map((line) => ({
            ...line,
            quantity: line.quantity - (received.get(String(line.itemId)) || 0),
            ...(partItems.has(String(line.itemId)) ? { partNote: 'the remaining part(s)' } : {}),
          }))
          .filter((line) => line.quantity > 0);

        // The gift is coming too, unless it is in this box or already arrived.
        const gift = allLines.find((line) => line.kind === 'reward');
        if (gift && !shipment.includesReward) {
          const giftArrived = (order.shipments || []).some(
            (sh) => sh.includesReward && sh.status === 'delivered');
          if (!giftArrived) pending.push(gift);
        }
        return pending;
      })()
    : [];

  /*
    Is this email about PART of an order?

    Deliberately not "are there several parcels". The first parcel of a split order is
    created before the second exists, so a parcel count would be 1 at exactly the moment
    the customer most needs to be told more is coming — they would get the standard
    "your order has shipped", a short item list, and no explanation for the missing
    items. What actually makes an email partial is that something is still outstanding.
  */
  const isPartial = !!shipment && (parcelCount > 1 || stillToCome.length > 0);
  const parcelRef = isPartial && parcelIndex > 0
    ? `Parcel ${parcelIndex}${parcelCount > 1 ? ` of ${parcelCount}` : ''}`
    : null;
  /*
    The partial-parcel wording ("Parcel 2 of 3 is on its way", "still to come") is the
    shipped / delivered story. A courier step (out for delivery, missed delivery) keeps
    its own copy and only names which box it is about.
  */
  const partialCopy = !!parcelRef && (status === 'shipped' || status === 'delivered');

  // A parcel email always lists its contents — that IS the message. The order-level
  // email keeps its original behaviour of listing only on delivery.
  const showItems = (shipment ? statusLines.length > 0 : status === 'delivered') && statusLines.length > 0;

  // Escape HTML metacharacters before interpolating into the HTML body — the
  // tracking number is admin free-text and would otherwise break out of the
  // `href="..."` attribute or inject markup into the customer's email. (email XSS)
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');

  // Shipped emails carry a tracking block (number, carrier, ETA, tracking link)
  // plus a note when the courier slip PDF is attached.
  // Tracking comes from THIS parcel when there is one — the order-level fields describe
  // only the legacy single-parcel case, and using them for parcel 2 would hand the
  // customer parcel 1's AWB.
  const src = shipment || order;
  const showTracking = TRACKING_STATUSES.has(status) && !!src.trackingNumber;
  const carrierName = src.carrier?.name;
  const trackingUrl = src.carrier?.trackingUrl;
  const hasSlip = status === 'shipped' && !!src.shippingSlip?.url;
  const trackingNumber = src.trackingNumber;
  // No delivery date, on purpose: the courier's estimate is not ours to promise, and a
  // date in writing reads as a commitment the customer will hold us to. The Track Order
  // page shows live courier status instead.
  // /track looks up the ORDER-level tracking number only, so only that one is
  // deep-linked; a parcel's own AWB gets the plain page (the number is printed above).
  const trackPageUrl = trackOrderUrl(
    trackingNumber && trackingNumber === order.trackingNumber ? trackingNumber : undefined);

  const subject = partialCopy
    ? (status === 'delivered'
        ? `${parcelRef} delivered — ${ref}`
        : `${parcelRef} is on its way — ${ref}`)
    : copy.subject(ref);

  const itemsText = showItems
    ? '\n\nItems:\n' +
      statusLines
        .map((line) =>
          `  • ${lineName(line)}${line.kind === 'reward' ? ' (free gift you won 🎁)' : ''} × ${line.quantity}`)
        .join('\n')
    : '';

  /*
    "Still to come" is the half of a partial-shipment email that stops a support call.
    Without it the customer opens a box with 2 of their 3 items and assumes something
    was lost; with it, the short delivery is expected.
  */
  const stillToComeText = partialCopy && stillToCome.length
    ? '\n\nStill to come in a separate parcel:\n' +
      stillToCome
        .map((line) =>
          `  • ${lineName(line)}${line.kind === 'reward' ? ' (free gift you won 🎁)' : ''} × ${line.quantity}`)
        .join('\n')
    : '';

  // Partial parcels get their own wording; a single-parcel order keeps the copy it
  // always had.
  const heading = partialCopy
    ? (status === 'delivered' ? `${parcelRef} delivered ✅` : `${parcelRef} is on its way 🚚`)
    : copy.heading;
  // Amount in the refund-started line when we know it (Razorpay's created refund).
  const refundAmount = Number(refund?.amount);
  // `refunded` carries an amount only for a part refund (a partial cancellation): it
  // must say how much, or "your refund has been processed" reads as the whole order.
  const hasRefundAmount = Number.isFinite(refundAmount) && refundAmount > 0;
  const refundBlurb = !hasRefundAmount ? null
    : status === 'refund_initiated'
      ? `We've started a refund of ${formatRupees(refundAmount)} to your original payment method. It usually reaches your account in 5–9 business days, depending on your bank. We'll email you again once it's done.`
      : status === 'refunded'
        ? `We've refunded ${formatRupees(refundAmount)} to your original payment method. It may take a few business days to reflect in your account, depending on your bank.`
        : null;
  const blurb = partialCopy
    ? (status === 'delivered'
        ? `Part of your order has arrived — this is ${parcelRef.toLowerCase()}. Here's what was in it:`
        : `Your order is coming in more than one parcel. This is ${parcelRef.toLowerCase()}, and the rest follows separately. Here's what's inside:`)
    : (refundBlurb || copy.blurb) +
      (parcelRef && PARCEL_STEP_STATUSES.has(status) ? ` This is about ${parcelRef.toLowerCase()} of your order.` : '');

  // delivery_failed: what operations noted on the step ("customer not reachable") —
  // the same text the customer already sees under the parcel on their order page.
  const stepNote = status === 'delivery_failed' ? String(note || '').trim() : '';
  const stepNoteText = stepNote ? `\n\nCourier note: ${stepNote}` : '';

  /*
    payment_failed: where to finish paying. A signed-in customer can retry from their
    own order page (its Pay button re-opens Razorpay for this order). A guest has no
    account page, so they are sent to the shop to place the order again.
  */
  const origin = storefrontOrigin();
  const payUrl = status === 'payment_failed' && origin
    ? (order.user ? `${origin}/orders/${order._id}` : origin)
    : null;
  const payLabel = order.user ? 'Complete your payment' : 'Place your order again';
  const payText = payUrl ? `\n\n${payLabel}: ${payUrl}` : '';

  const trackingText = showTracking
    ? '\n\nTracking details:' +
      `\n  • Tracking number: ${trackingNumber}` +
      (carrierName ? `\n  • Carrier: ${carrierName}` : '') +
      (trackPageUrl ? `\n  • Track your order: ${trackPageUrl}` : '') +
      (trackingUrl ? `\n  • Or track with the courier: ${trackingUrl}` : '') +
      (hasSlip ? '\n\nYour shipping slip is attached to this email.' : '')
    : '';

  // EMI + refund: the money we send back is PRINCIPAL only. Interest the bank has
  // already billed, and any cancellation charge it levies for unwinding the loan, stay
  // with the bank — neither we nor Razorpay can reverse them. Told here, in the email
  // that announces the refund, so the shortfall is never a surprise.
  const emiPlan = status === 'refunded' || status === 'refund_initiated' ? describeEmiPlan(payment) : null;
  const emiText = emiPlan
    ? `\n\nPaid via ${emiPlan}. Your bank refunds the principal only — interest already billed on this EMI plan, and any cancellation charge your bank applies, are set by the bank and are not refundable.`
    : '';

  /*
    The unboxing-video reminder (owner, 2026-11-02): every return or replacement needs
    one, and the customer can only record it if they know BEFORE they open the parcel —
    so it rides on the shipped email, not the delivered one.
  */
  const unboxingText = status === 'shipped'
    ? '\n\nBefore you open it: please record one continuous, unedited video while opening your parcel, starting with the sealed package and shipping label in view. We need this video for any return or replacement.'
    : '';

  // The last delivery email only: a friendly suggestion (utils/fittingAdvice.js).
  const fittingAdvice = status === 'delivered' && showFittingAdvice(order, shipment);
  const fittingText = fittingAdvice ? `\n\n${FITTING_ADVICE}` : '';

  // Shipped email only: when to expect it ("Expected by Thu 18 Dec"), the same line
  // the order page shows. None when unknown — never a guessed date.
  const estimateLine = status === 'shipped' ? deliveryEstimateText(deliveryEstimate) : null;
  const estimateText = estimateLine ? `\n\n${estimateLine}` : '';

  const text = `
Hi ${name},

${blurb}

Order: ${ref}${stepNoteText}${payText}${estimateText}${trackingText}${itemsText}${stillToComeText}${fittingText}${emiText}${unboxingText}

Questions? Contact us at ${supportEmail}.

Best regards,
${companyName}
  `.trim();

  const itemRows = showItems
    ? statusLines
        .map(
          (line) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #eee;width:56px;">
          ${line.image ? `<img src="${esc(line.image)}" alt="" width="48" height="48" style="border-radius:6px;object-fit:cover;display:block;">` : (line.kind === 'reward' ? '<span style="font-size:28px;line-height:1;">&#127873;</span>' : '')}
        </td>
        <td style="padding:10px 0;border-bottom:1px solid #eee;">${esc(lineName(line))}${line.kind === 'reward' ? ' <span style="color:#b45309;font-weight:bold;">(free gift you won)</span>' : ''}</td>
        <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right;color:#555;">&times; ${line.quantity}</td>
      </tr>`
        )
        .join('')
    : '';

  const itemsTable = showItems
    ? `<table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:14px;"><tbody>${itemRows}</tbody></table>`
    : '';

  // HTML twin of stillToComeText — see the note there for why it earns its place.
  const stillToComeTable = partialCopy && stillToCome.length
    ? `<div style="margin-top:20px;padding:14px 18px;background:#fbfbfb;border:1px dashed #ddd;border-radius:8px;">
        <p style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#888;">Still to come in a separate parcel</p>
        ${stillToCome.map((line) => `<p style="margin:2px 0;font-size:14px;color:#555;">${esc(lineName(line))}${line.kind === 'reward' ? ' (free gift you won)' : ''} &times; ${line.quantity}</p>`).join('')}
      </div>`
    : '';

  const trackingBlock = showTracking
    ? `
      <div style="margin-top:20px;padding:16px 20px;background:#f7f7f7;border-radius:8px;border:1px solid #eee;">
        <p style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#888;">Tracking details</p>
        <p style="margin:4px 0;font-size:14px;">Tracking number: <strong>${esc(trackingNumber)}</strong></p>
        ${carrierName ? `<p style="margin:4px 0;font-size:14px;">Carrier: <strong>${esc(carrierName)}</strong></p>` : ''}
        ${trackPageUrl ? `<p style="margin:16px 0 4px;"><a href="${esc(trackPageUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px;">Track your order</a></p>` : ''}
        ${trackingUrl ? `<p style="margin:8px 0 0;font-size:13px;"><a href="${esc(trackingUrl)}" style="color:#555;">Or track with the courier</a></p>` : ''}
        ${hasSlip ? `<p style="margin:12px 0 0;font-size:13px;color:#666;">📎 Your shipping slip is attached to this email.</p>` : ''}
      </div>`
    : '';

  const emiBlock = emiPlan
    ? `
      <div style="margin-top:20px;padding:16px 20px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
        <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#92400e;">Paid via ${esc(emiPlan)}</p>
        <p style="margin:0;font-size:13px;color:#92400e;">Your bank refunds the <strong>principal only</strong>. Interest already billed on this EMI plan, and any cancellation charge your bank applies, are set by the bank and cannot be refunded by us.</p>
      </div>`
    : '';

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${heading}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">${heading}</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;letter-spacing:.04em;">${ref}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${escapeHtml(name)},</p>
      <p>${blurb}</p>
      ${stepNote ? `<p style="margin:12px 0;padding:12px 16px;background:#f7f7f7;border-radius:8px;font-size:14px;color:#555;">Courier note: ${esc(stepNote)}</p>` : ''}
      ${payUrl ? `<p style="margin:20px 0;"><a href="${esc(payUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:600;">${payLabel}</a></p>` : ''}
      ${emiBlock}
      ${estimateLine ? `<p style="margin:16px 0 0;padding:10px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;font-size:14px;">🚚 <strong>${esc(estimateLine)}</strong></p>` : ''}
      ${trackingBlock}
      ${itemsTable}
      ${stillToComeTable}
      ${fittingAdvice ? `<p style="margin:20px 0 0;padding:14px 18px;background:#f7f7f7;border-radius:8px;font-size:14px;color:#555;">🔧 ${FITTING_ADVICE}</p>` : ''}
      ${status === 'shipped' ? `<div style="margin-top:20px;padding:14px 18px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
        <p style="margin:0 0 6px;font-size:14px;font-weight:600;color:#92400e;">🎥 Before you open it: record an unboxing video</p>
        <p style="margin:0;font-size:13px;color:#92400e;">Please record one continuous, unedited video while opening your parcel, starting with the sealed package and shipping label in view. We need this video for any return or replacement.</p>
      </div>` : ''}
      <p style="font-size:13px;color:#999;margin-top:24px;">Questions? Contact us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${companyName}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * "Delivery update" — staff corrected a parcel's tracking number or courier after it
 * shipped (services/deliveryUpdateEmailService.js). Short on purpose: the new details,
 * where to track, and a link to the order. No delivery date — like the shipped email,
 * we do not promise the courier's estimate in writing.
 * @param {Object} params
 * @param {Object} params.order - Order document
 * @param {Object} [params.user] - User document (name)
 * @param {Object|null} [params.shipment] - the parcel, when the order has several
 * @param {{trackingNumber: string, courier: string, courierUrl: string}} params.details
 * @param {Object} [params.company] - Company info (name, email)
 * @returns {{subject: string, text: string, html: string}}
 */
export const deliveryUpdateEmail = ({ order, user = null, shipment = null, details, company = {} }) => {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  const ref = `AB-${order._id.toString().slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const { trackingNumber, courier, courierUrl } = details;

  // "Parcel 2 of 3" only when the order really is in several live boxes.
  const live = (order.shipments || []).filter((sh) => sh.status !== 'lost');
  const index = shipment ? live.findIndex((sh) => String(sh._id) === String(shipment._id)) + 1 : 0;
  const parcelRef = live.length > 1 && index > 0 ? `parcel ${index} of ${live.length}` : null;

  // A signed-in customer's own order page; a guest has no account, so the Track page.
  const origin = storefrontOrigin();
  const orderUrl = origin && order.user ? `${origin}/orders/${order._id}` : trackOrderUrl();

  const subject = `Delivery update for your order #${ref}`;
  const heading = 'Your delivery details were updated';
  const blurb = `We've updated the delivery details for ${parcelRef ? `${parcelRef} of ` : ''}your order. Please use the details below to track it — the earlier ones may no longer work.`;

  const text = `
Hi ${name},

${blurb}

Order: ${ref}
${trackingNumber ? `  • Tracking number: ${trackingNumber}\n` : ''}${courier ? `  • Courier: ${courier}\n` : ''}${courierUrl ? `  • Track with the courier: ${courierUrl}\n` : ''}${orderUrl ? `\nView your order: ${orderUrl}\n` : ''}
Questions? Contact us at ${supportEmail}.

Best regards,
${companyName}
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${heading}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">${heading} 🚚</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;letter-spacing:.04em;">${ref}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${esc(name)},</p>
      <p>${esc(blurb)}</p>
      <div style="margin-top:20px;padding:16px 20px;background:#f7f7f7;border-radius:8px;border:1px solid #eee;">
        <p style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#888;">New delivery details</p>
        ${trackingNumber ? `<p style="margin:4px 0;font-size:14px;">Tracking number: <strong>${esc(trackingNumber)}</strong></p>` : ''}
        ${courier ? `<p style="margin:4px 0;font-size:14px;">Courier: <strong>${esc(courier)}</strong></p>` : ''}
        ${orderUrl ? `<p style="margin:16px 0 4px;"><a href="${esc(orderUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px;">View your order</a></p>` : ''}
        ${courierUrl ? `<p style="margin:8px 0 0;font-size:13px;"><a href="${esc(courierUrl)}" style="color:#555;">Track with the courier</a></p>` : ''}
      </div>
      <p style="font-size:13px;color:#999;margin-top:24px;">Questions? Contact us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${esc(companyName)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

/**
 * Post-delivery review-request email — one CTA per purchased product.
 * @param {Object} params
 * @param {Object} params.order - Order document (for the order reference)
 * @param {Object} [params.user] - User document (name)
 * @param {Array<{name: string, slug: string, image: string}>} params.products - Reviewable products
 * @param {Object} [params.company] - Company info (name, email)
 * @returns {Object} - { subject, text, html }
 */
export const reviewRequestEmail = ({ order, user = null, products = [], company = {}, ratingUrl = null }) => {
  const ref = `AB-${order._id.toString().slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
  // A signed no-login link when the sender minted one (p.reviewUrl); otherwise the
  // product page, which opens the review form for a signed-in customer.
  const reviewUrl = (p) => p.reviewUrl || `${frontendUrl}/products/${p.slug}?review=1`;
  // Optional "rate our team" block (services/orderRatingService.js). Absent
  // ratingUrl = the email is byte-for-byte what it was before this existed.
  const starUrl = (n) => `${ratingUrl}?stars=${n}`;
  const ratingText = ratingUrl
    ? `\n\nHow was your experience with our team? Tap to rate 1-5 stars: ${ratingUrl}`
    : '';
  const ratingHtml = ratingUrl
    ? `
      <div style="margin-top:28px;padding:20px;border:1px solid #eee;border-radius:8px;text-align:center;">
        <p style="margin:0 0 12px;font-size:15px;font-weight:bold;color:#111;">How was your experience with our team?</p>
        <p style="margin:0;">${[1, 2, 3, 4, 5].map((n) => `<a href="${starUrl(n)}" style="display:inline-block;margin:0 4px;font-size:30px;line-height:1;color:#c9a227;text-decoration:none;" aria-label="${n} star${n > 1 ? 's' : ''}">&#9733;</a>`).join('')}</p>
        <p style="margin:10px 0 0;font-size:12px;color:#999;">Tap a star — it takes a few seconds.</p>
      </div>`
    : '';

  const subject = 'How did we do? Share your review 🌟';

  const text = `
Hi ${name},

Thanks for shopping with ${companyName} (order ${ref}). We'd love to hear what you think — your review helps other drivers choose with confidence.

${products.map((p) => `  • ${p.name}: ${reviewUrl(p)}`).join('\n')}${ratingText}

It only takes a minute. Thank you!

Questions? Contact us at ${supportEmail}.

Best regards,
${companyName}
  `.trim();

  const productRows = products
    .map(
      (p) => `
      <tr>
        <td style="padding:12px 0;border-bottom:1px solid #eee;width:64px;">
          ${p.image ? `<img src="${p.image}" alt="" width="56" height="56" style="border-radius:6px;object-fit:cover;display:block;">` : ''}
        </td>
        <td style="padding:12px 0;border-bottom:1px solid #eee;font-size:14px;">${p.name}</td>
        <td style="padding:12px 0;border-bottom:1px solid #eee;text-align:right;">
          <a href="${reviewUrl(p)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};padding:8px 16px;text-decoration:none;border-radius:6px;font-size:13px;font-weight:bold;white-space:nowrap;">Write a review</a>
        </td>
      </tr>`
    )
    .join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Share your review</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">How did we do? 🌟</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;letter-spacing:.04em;">${ref}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${escapeHtml(name)},</p>
      <p>Thanks for shopping with <strong>${companyName}</strong> (order ${ref}). We'd love to hear what you think — your review helps other drivers choose with confidence.</p>
      <table style="width:100%;border-collapse:collapse;margin-top:16px;">
        <tbody>${productRows}</tbody>
      </table>${ratingHtml}
      <p style="font-size:13px;color:#999;margin-top:24px;">Questions? Contact us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${companyName}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};

// Careers emails are signed with the brand, like every other email.
const CAREERS_ENTITY = 'Autobacs India';

/** Shared dark-header shell for the two candidate-facing careers emails. */
const careersShell = (headerTitle, bodyHtml, supportEmail) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(headerTitle)}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.65;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:#111210;padding:24px 30px;">
      <span style="color:#C93F1A;font-size:11px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;">Autobacs India</span>
      <h1 style="color:#F7F5F0;margin:6px 0 0;font-size:20px;font-weight:600;">${escapeHtml(headerTitle)}</h1>
    </div>
    <div style="padding:30px;font-size:14px;color:#333;">
      ${bodyHtml}
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">Questions? Contact us at <a href="mailto:${escapeHtml(supportEmail)}" style="color:#999;">${escapeHtml(supportEmail)}</a>.</p>
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${escapeHtml(CAREERS_ENTITY)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`.trim();

/**
 * Careers application ACKNOWLEDGEMENT. Sent once, immediately after a candidate
 * submits an application, confirming receipt and setting expectations.
 *
 * @param {Object} params
 * @param {Object} params.application - JobApplication doc ({ fullName, roleTitle })
 * @param {Object} [params.company]   - companyInfo (for the support email)
 * @returns {{ subject: string, text: string, html: string }}
 */
export const careersAcknowledgementEmail = ({ application, company = {} }) => {
  const name = application.fullName || 'there';
  const role = application.roleTitle || 'the role';
  const supportEmail = company.email || 'support@autobacsindia.com';

  const subject = `We've received your application — ${CAREERS_ENTITY}`;

  const text = `
Dear ${name},

Thank you for applying to ${CAREERS_ENTITY}${role ? ` for the ${role} position` : ''}.

This is to confirm that we have received your application. Our team will review it carefully, and you will be notified if your application is shortlisted by our team.

We appreciate your interest in joining us.

Questions? Contact us at ${supportEmail}.

Kind regards,
Human Resources Department
${CAREERS_ENTITY}
  `.trim();

  const nameHtml = escapeHtml(name);
  const roleHtml = escapeHtml(role);

  const body = `
      <p style="margin:0 0 16px;">Dear ${nameHtml},</p>
      <p style="margin:0 0 16px;">Thank you for applying to <strong>${escapeHtml(CAREERS_ENTITY)}</strong> for the <strong>${roleHtml}</strong> position.</p>
      <p style="margin:0 0 16px;">This is to confirm that we have <strong>received your application</strong>. Our team will review it carefully, and <strong>you will be notified if your application is shortlisted by our team</strong>.</p>
      <p style="margin:0 0 16px;">We appreciate your interest in joining us.</p>
      <p style="margin:24px 0 0;">Kind regards,<br>Human Resources Department<br>${escapeHtml(CAREERS_ENTITY)}</p>`;

  const html = careersShell('Application received', body, supportEmail);

  return { subject, text, html };
};

/**
 * Careers application REJECTION. Sent when an admin moves an application to the
 * "rejected" status. Verbatim HR template with the candidate name + role filled.
 *
 * @param {Object} params
 * @param {Object} params.application - JobApplication doc ({ fullName, roleTitle })
 * @param {Object} [params.company]   - companyInfo (for the support email)
 * @returns {{ subject: string, text: string, html: string }}
 */
export const careersRejectionEmail = ({ application, company = {} }) => {
  const name = application.fullName || 'Candidate';
  const role = application.roleTitle || 'the applied';
  const supportEmail = company.email || 'support@autobacsindia.com';

  const subject = `Update on your application — ${CAREERS_ENTITY}`;

  const paragraphs = [
    `Thank you for your interest in joining ${CAREERS_ENTITY} and for taking the time to complete our assessment as part of the recruitment process.`,
    `We sincerely appreciate the time, effort, and commitment you invested throughout the selection process. It was a pleasure to learn more about your background and interest in becoming part of our team.`,
    `Following a comprehensive review of your assessment and application, we regret to inform you that you have not been selected to proceed to the interview stage for the ${role} position.`,
    `This decision was made after careful consideration of all applications received. As we had the opportunity to assess many highly qualified candidates, we have selected those whose qualifications, experience, and competencies most closely align with the current requirements of the role.`,
    `Please understand that this outcome is specific to the requirements of this position and should not be viewed as a reflection of your overall abilities or professional potential.`,
    `We genuinely appreciate your interest in ${CAREERS_ENTITY} and thank you for considering us as a potential employer. With your permission, we would be pleased to retain your application in our talent database for consideration should a suitable opportunity arise in the future.`,
    `On behalf of the entire recruitment team, we extend our sincere appreciation for your participation and wish you every success in your future career and professional endeavors.`,
    `Thank you once again for your interest in ${CAREERS_ENTITY}.`,
  ];

  const text = [
    `Dear ${name},`,
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    'Kind regards,',
    'Human Resources Department',
    CAREERS_ENTITY,
  ].join('\n').trim();

  const body = `
      <p style="margin:0 0 16px;">Dear ${escapeHtml(name)},</p>
      ${paragraphs.map((p) => `<p style="margin:0 0 16px;">${escapeHtml(p)}</p>`).join('\n      ')}
      <p style="margin:24px 0 0;">Kind regards,<br>Human Resources Department<br>${escapeHtml(CAREERS_ENTITY)}</p>`;

  const html = careersShell('Application update', body, supportEmail);

  return { subject, text, html };
};

/**
 * Careers: a free-text reply HR writes to an applicant from the admin inbox.
 * The message is plain text typed by HR — escaped for HTML, line breaks kept.
 *
 * @param {Object} params
 * @param {string} params.subject - Subject HR chose
 * @param {string} params.message - Plain-text body HR typed
 * @param {Object} [params.company] - companyInfo (for the support email)
 * @returns {{ subject: string, text: string, html: string }}
 */
export const careersReplyEmail = ({ subject, message, company = {} }) => {
  const supportEmail = company.email || 'support@autobacsindia.com';
  const text = String(message || '').trim();
  const body = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 16px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n      ');
  const html = careersShell('Your application', body, supportEmail);
  return { subject, text, html };
};

/**
 * Back-in-stock notification. Sent once, to a logged-in customer who tapped
 * "Notify me" on an out-of-stock item that has since returned. `variantLabel`
 * names the exact model for a variable product (null for simple products).
 */
export const backInStockEmail = ({ product, user = null, variantLabel = null, url, company = {} }) => {
  const name = user?.name || 'there';
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const title = variantLabel ? `${product.name} — ${variantLabel}` : product.name;

  // HTML-context escapes (subject/text are plain-text contexts and stay raw).
  const nameHtml = escapeHtml(name);
  const titleHtml = escapeHtml(title);
  const companyHtml = escapeHtml(companyName);
  const supportHtml = supportLinkHtml(supportEmail);
  const imageHtml = escapeHtml(product.image);
  const urlHtml = escapeHtml(url);

  const subject = `Back in stock: ${title} 🎉`;

  const text = `
Hi ${name},

Good news — ${title} is back in stock at ${companyName}.

Popular items sell out fast, so grab yours before it's gone:
${url}

You're receiving this because you asked to be notified when this item returned.

Questions? Contact us at ${supportEmail}.

Best regards,
${companyName}
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Back in stock</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">It's back! 🎉</h1>
    </div>
    <div style="padding:30px;">
      <p>Hi ${nameHtml},</p>
      <p>Good news — the item you were waiting on is back in stock at <strong>${companyHtml}</strong>.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <tbody>
          <tr>
            <td style="padding:12px 0;width:72px;vertical-align:top;">
              ${product.image ? `<img src="${imageHtml}" alt="" width="64" height="64" style="border-radius:6px;object-fit:cover;display:block;">` : ''}
            </td>
            <td style="padding:12px 0 12px 4px;font-size:15px;vertical-align:top;">
              <strong>${titleHtml}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      <p style="font-size:14px;color:#666;">Popular items sell out fast — grab yours before it's gone.</p>
      <div style="text-align:center;margin:28px 0;">
        <a href="${urlHtml}" style="display:inline-block;background:#f97316;color:#fff;padding:14px 32px;text-decoration:none;border-radius:8px;font-size:16px;font-weight:bold;">Shop now</a>
      </div>
      <p style="font-size:12px;color:#999;margin-top:24px;">You're receiving this because you asked to be notified when this item returned. Questions? Contact us at ${supportHtml}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${companyHtml}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject, text, html };
};


/**
 * Spin-to-Win prize email.
 *
 * The coupon code is the payload — it is rendered large, monospaced and selectable,
 * because the recipient will retype it at checkout. Physical goodies deliberately say
 * "nothing to do" rather than offering a tracking CTA: the goodie ships inside the order
 * they already placed, and a second call-to-action would only invite a support ticket.
 */
export const spinPrizeEmail = ({ name, orderId, prize, company }) => {
  const isCoupon = prize?.kind === 'coupon' && prize?.couponCode;
  const shortId = String(orderId).slice(-8).toUpperCase();
  const subject = `🎉 You won ${prize?.name || 'a prize'}!`;

  const action = isCoupon
    ? `Your code: ${prize.couponCode}\nUse it at checkout on your next order.`
    : prize?.kind === 'goodie'
      ? `We'll pack it with order #${shortId} — there's nothing you need to do.`
      : `It has been added to your account.`;

  const text = [
    `Hi ${name},`,
    ``,
    `You spun and won: ${prize?.name || 'a prize'}`,
    ``,
    action,
    ``,
    `— ${company?.name || 'Autobacs India'}`,
  ].join('\n');

  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111">
    <h1 style="font-size:22px;margin:0 0 4px">🎉 You won!</h1>
    <p style="color:#555;margin:0 0 20px">Hi ${escapeHtml(name)}, thanks for your order.</p>

    <div style="background:#0b1626;color:#f5b32c;border-radius:12px;padding:20px;text-align:center">
      <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;opacity:.75">Your prize</div>
      <div style="font-size:20px;font-weight:bold;margin-top:4px">${escapeHtml(prize?.name || 'A prize')}</div>
    </div>

    ${isCoupon ? `
      <div style="margin-top:20px;text-align:center">
        <div style="font-size:12px;color:#555;margin-bottom:8px">Your personal code</div>
        <div style="display:inline-block;border:2px dashed #0b1626;border-radius:10px;padding:14px 26px;
                    font-family:'Courier New',monospace;font-size:24px;font-weight:bold;letter-spacing:2px">
          ${escapeHtml(prize.couponCode)}
        </div>
        <p style="font-size:12px;color:#666;margin-top:12px">
          Enter it at checkout on your next order. This code is yours alone and can be used once.
        </p>
      </div>
    ` : `
      <p style="margin-top:20px;font-size:14px;color:#333">${escapeHtml(action)}</p>
    `}

    <p style="margin-top:28px;font-size:11px;color:#999">
      Order #${escapeHtml(shortId)} · ${escapeHtml(company?.name || 'Autobacs India')}
    </p>
  </div>`;

  return { subject, text, html };
};

/**
 * "Your affiliate application is approved."
 *
 * Carries the CODE and the LINK, because until this email lands an approved affiliate
 * has no way to discover either — the sign-up page promises exactly this.
 */
export const affiliateApprovedEmail = ({
  name, code, link, dashboardUrl, commissionPercent, repeatCommissionPercent, discountPercent,
}) => {
  const subject = 'You’re approved — here’s your affiliate code';

  /*
    State the repeat rate plainly whenever it differs from the headline one. An affiliate
    who discovers a lower rate from a payout statement rather than this email concludes
    they were short-changed, and they are right to — the terms were never given to them.
  */
  const hasSeparateRepeatRate =
    repeatCommissionPercent != null && repeatCommissionPercent !== commissionPercent;

  /*
    ⚠️ Only SCOPE the headline rate to new customers when a different repeat rate
    actually exists. Saying "…on orders from customers who are new to Autobacs India"
    and then never mentioning repeat customers reads as "repeat orders earn you nothing"
    — the opposite of the truth when both rates are the same, and a reason for a good
    affiliate to stop promoting you.
  */
  const terms = [
    hasSeparateRepeatRate
      ? `You earn ${commissionPercent}% of the goods value on orders from customers who are new to Autobacs India.`
      : `You earn ${commissionPercent}% of the goods value on every order you bring in, new or returning customer.`,
    hasSeparateRepeatRate
      ? (repeatCommissionPercent > 0
        ? `On orders from customers who have bought from us before, you earn ${repeatCommissionPercent}%.`
        : 'Orders from customers who have bought from us before do not earn commission.')
      : null,
    discountPercent > 0
      ? `Your code gives your audience ${discountPercent}% off their first order with it — one discount per customer.`
      : null,
    'Commission is confirmed once an order has been delivered and its return window has closed, then paid by bank transfer.',
  ].filter(Boolean);

  const text = [
    `Hi ${name},`,
    '',
    'Your Autobacs India affiliate application has been approved.',
    '',
    `Your code: ${code}`,
    `Your link:  ${link}`,
    '',
    ...terms,
    '',
    `Track your earnings: ${dashboardUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">
      <h1 style="font-size:22px;margin:0 0 16px">You're approved</h1>
      <p style="margin:0 0 16px">Hi ${escapeHtml(name)}, your Autobacs India affiliate application has been approved.</p>
      <div style="background:#f6f6f6;border-radius:10px;padding:16px;margin:0 0 16px">
        <p style="margin:0 0 8px;font-size:13px;color:#555">Your code</p>
        <p style="margin:0 0 16px;font-family:ui-monospace,monospace;font-size:20px;font-weight:600">${escapeHtml(code)}</p>
        <p style="margin:0 0 8px;font-size:13px;color:#555">Your link</p>
        <p style="margin:0;font-family:ui-monospace,monospace;font-size:13px;word-break:break-all">${escapeHtml(link)}</p>
      </div>
      <ul style="margin:0 0 20px;padding-left:20px;font-size:14px;line-height:1.6">
        ${terms.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
      </ul>
      <a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">
        Track your earnings
      </a>
    </div>`;

  return { subject, text, html };
};

/**
 * "We've sent your payout."
 *
 * Shows gross, TDS and net separately: an affiliate who sees only the net figure and a
 * smaller number in their bank has no way to tell a deduction from an error.
 */
export const affiliatePayoutSentEmail = ({
  name, grossRupees, tdsRupees, tdsPercent, netRupees, reference, accountLast4, commissionCount,
}) => {
  const money = (v) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const subject = `Payout sent — ${money(netRupees)}`;

  const rows = [
    ['Commission earned', money(grossRupees)],
    ...(tdsRupees > 0 ? [[`TDS (${tdsPercent}%)`, `− ${money(tdsRupees)}`]] : []),
    ['Transferred', money(netRupees)],
  ];

  const text = [
    `Hi ${name},`,
    '',
    `We've transferred your affiliate payout${commissionCount ? ` for ${commissionCount} order(s)` : ''}.`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    reference ? `Reference: ${reference}` : null,
    accountLast4 ? `To account ending ${accountLast4}` : null,
    '',
    'Bank transfers usually settle within 1–2 working days.',
  ].filter(Boolean).join('\n');

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">
      <h1 style="font-size:22px;margin:0 0 16px">Payout sent</h1>
      <p style="margin:0 0 16px">Hi ${escapeHtml(name)}, we've transferred your affiliate payout${commissionCount ? ` for ${commissionCount} order(s)` : ''}.</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 16px">
        ${rows.map(([k, v], i) => `
          <tr style="${i === rows.length - 1 ? 'font-weight:600;border-top:1px solid #ddd' : ''}">
            <td style="padding:8px 0">${escapeHtml(k)}</td>
            <td style="padding:8px 0;text-align:right">${escapeHtml(v)}</td>
          </tr>`).join('')}
      </table>
      ${reference ? `<p style="margin:0 0 4px;font-size:13px;color:#555">Reference: <span style="font-family:ui-monospace,monospace">${escapeHtml(reference)}</span></p>` : ''}
      ${accountLast4 ? `<p style="margin:0 0 16px;font-size:13px;color:#555">To account ending ${escapeHtml(accountLast4)}</p>` : ''}
      <p style="margin:0;font-size:13px;color:#555">Bank transfers usually settle within 1–2 working days.</p>
    </div>`;

  return { subject, text, html };
};

/**
 * Staff invite. Sent when an admin or team head grants someone access to a team
 * panel. The link sets a password and is the only way the access is activated.
 *
 * @param {Object} params
 * @param {string} params.name       - Invitee name, as typed by the inviter
 * @param {string} params.teamLabel  - e.g. "Sales"
 * @param {boolean} params.isHead    - Invited as the team's head
 * @param {string} params.inviterName
 * @param {string} params.acceptUrl  - One-time link carrying the raw token
 * @param {number} params.expiresInHours
 * @returns {{ subject: string, text: string, html: string }}
 */
export const staffInviteEmail = ({ name, teamLabel, isHead, inviterName, acceptUrl, expiresInHours }) => {
  const roleText = isHead ? `head of the ${teamLabel} team` : `a member of the ${teamLabel} team`;
  const subject = `You've been added to the ${teamLabel} team — Autobacs India`;

  const text = `
Hi ${name},

${inviterName} has added you as ${roleText} on the Autobacs India staff panel.

To activate your access, open this link and set your password:
${acceptUrl}

The link works once and expires in ${expiresInHours} hours.

If you weren't expecting this, you can ignore this email — nothing changes unless the link is used.

Autobacs India
  `.trim();

  const body = `
      <p style="margin:0 0 14px;">Hi ${escapeHtml(name)},</p>
      <p style="margin:0 0 14px;">${escapeHtml(inviterName)} has added you as <strong>${escapeHtml(roleText)}</strong> on the Autobacs India staff panel.</p>
      <p style="margin:0 0 22px;">Set your password to activate your access:</p>
      <p style="margin:0 0 22px;text-align:center;">
        <a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#111210;color:#F7F5F0;text-decoration:none;padding:12px 26px;border-radius:6px;font-weight:600;">Activate my access</a>
      </p>
      <p style="margin:0 0 8px;font-size:12px;color:#777;">The link works once and expires in ${escapeHtml(expiresInHours)} hours.</p>
      <p style="margin:0;font-size:12px;color:#777;">If you weren't expecting this, ignore this email — nothing changes unless the link is used.</p>`;

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(subject)}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.65;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:#111210;padding:24px 30px;">
      <span style="color:#C93F1A;font-size:11px;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;">Autobacs India · Staff</span>
      <h1 style="color:#F7F5F0;margin:6px 0 0;font-size:20px;font-weight:600;">${escapeHtml(teamLabel)} team access</h1>
    </div>
    <div style="padding:30px;font-size:14px;color:#333;">${body}
    </div>
  </div>
</body>
</html>`.trim();

  return { subject, text, html };
};
