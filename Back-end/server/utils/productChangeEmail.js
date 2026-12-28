/**
 * "We have changed a product in your order" (services/productChangeEmailService.js decides
 * when). Provider-free: emailHandler.sendProductChanged sends it. Same frame as the other
 * order emails (utils/orderDelayEmail.js). The owner approved this
 * exact wording on 2026-12-28: show them any change to its meaning first.
 */
import { storefrontOrigin, trackOrderUrl } from './storefrontUrl.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName } from './emailBrand.js';
import { SETTLEMENT } from '../config/productChange.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const inr = (paise) => `₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const named = (s) => `${s.name}${s.variantLabel ? ` (${s.variantLabel})` : ''}${s.quantity > 1 ? ` × ${s.quantity}` : ''}`;

/**
 * "₹2,000 to pay" / "₹1,500 to be sent back to you" / "none": the three approved lines.
 * null = none of them is true (an unpaid order that got cheaper: nothing is sent back),
 * so no email goes out until the owner approves a line for it.
 */
export function differenceLine({ settlement, differencePaise }) {
  if (settlement === SETTLEMENT.EXTRA) return `${inr(differencePaise)} to pay`;
  if (settlement === SETTLEMENT.CORRECTION) return `${inr(differencePaise)} to be sent back to you`;
  // Not paid yet: the order's own total moved.
  if (settlement === SETTLEMENT.REPRICED) return differencePaise > 0 ? `${inr(differencePaise)} to pay` : null;
  return 'none';
}

export function productChangeEmail({ order, user = null, change, company = {} }) {
  const ref = `AB-${String(order._id).slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const origin = storefrontOrigin();
  const orderUrl = origin && order.user ? `${origin}/orders/${order._id}` : trackOrderUrl();
  const heading = 'A product in your order was changed';
  const intro = `As agreed with you, we have changed a product in your order ${ref}.`;
  const rows = [['Old', named(change.from)], ['New', named(change.to)]];
  const difference = differenceLine(change);
  const same = 'Your order number stays the same.';

  const text = `
Hi ${name},

${intro}

${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}

${same}
Price difference: ${difference}
${orderUrl ? `\nSee your order: ${orderUrl}\n` : ''}
Questions? Email us at ${supportEmail}.

Warm regards,
${companyName}
  `.trim();

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(heading)}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">${esc(heading)}</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;letter-spacing:.04em;">${ref}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${esc(name)},</p>
      <p>${esc(intro)}</p>
      <div style="margin:20px 0;padding:16px 20px;background:#f7f7f7;border-radius:8px;">
        ${rows.map(([k, v]) => `<p style="margin:0 0 6px;font-size:15px;">${k}: <strong>${esc(v)}</strong></p>`).join('\n        ')}
      </div>
      <p>${same}</p>
      <p>Price difference: <strong>${esc(difference)}</strong></p>
      ${orderUrl ? `<p style="margin:24px 0 0;"><a href="${esc(orderUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:600;">See your order</a></p>` : ''}
      <p style="font-size:13px;color:#777;margin-top:24px;">Questions? Email us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${esc(companyName)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject: `A product in your order ${ref} was changed`, text, html };
}
