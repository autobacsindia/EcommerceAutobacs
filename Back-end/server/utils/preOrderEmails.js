/** Customer emails about a pre-order. Provider-free: services/emailHandler.js sends them. */
import { storefrontOrigin } from './storefrontUrl.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName } from './emailBrand.js';
import { formatDateTimeIST, formatLongDateIST } from './datetime.js';
import { vehicleLabel } from './preOrder.js';
import { fromPaise, toPaise } from './money.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The one frame every pre-order email uses. `rows` = [label, value]; `paragraphs` = plain text. */
export function preOrderFrame({ order, user, company = {}, subject, heading, intro, rows, paragraphs = [], button = null }) {
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const { bookingId } = order.preOrder;
  const text = [
    `Hi ${name},`, intro, [['Booking ID', bookingId], ...rows].map(([k, v]) => `${k}: ${v}`).join('\n'), ...paragraphs,
    ...(button ? [`${button.label}: ${button.url}`] : []),
    `Questions? Email us at ${supportEmail}.`, `Warm regards,\n${companyName}`,
  ].join('\n\n');
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(heading)}</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">${esc(heading)}</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Booking ID: <strong style="color:#fff;">${esc(bookingId)}</strong></p>
    </div>
    <div style="padding:30px;">
      <p>Hi ${esc(name)},</p>
      <p>${esc(intro)}</p>
      <table style="width:100%;border-collapse:collapse;margin:20px 0;background:#f7f7f7;">
        ${rows.map(([k, v]) => `<tr><td style="padding:8px 14px;font-size:14px;color:#666;vertical-align:top;">${esc(k)}</td><td style="padding:8px 14px;font-size:14px;"><strong>${esc(v)}</strong></td></tr>`).join('\n        ')}
      </table>
      ${paragraphs.map((p) => `<p>${esc(p)}</p>`).join('\n      ')}
      ${button ? `<p style="margin:24px 0 0;"><a href="${esc(button.url)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:600;">${esc(button.label)}</a></p>` : ''}
      <p style="font-size:13px;color:#777;margin-top:24px;">Questions? Email us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">© ${new Date().getFullYear()} ${esc(companyName)}. All rights reserved.</div>
  </div>
</body>
</html>`;
  return { subject, text, html };
}

const itemName = (order) => {
  const [item] = order.items;
  return `${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ''}`;
};

export const orderButton = (order, label = 'See your booking') => {
  const origin = storefrontOrigin();
  return origin ? { label, url: `${origin}/orders/${order._id}` } : null;
};

/** Terms clause 3.2: price, token, declared vehicle details and the terms version. */
export function preOrderConfirmationEmail({ order, user = null, company }) {
  const p = order.preOrder;
  const origin = storefrontOrigin();
  return preOrderFrame({
    order, user, company,
    subject: `Pre-Order Confirmation ${p.bookingId}`,
    heading: 'Your pre-order is confirmed',
    intro: 'We have received your token payment and your booking is confirmed.',
    rows: [
      ['Product', itemName(order)],
      ['Locked price (GST included)', inr(p.lockedPrice)],
      ['Token paid', inr(p.token)],
      ['Balance to pay before dispatch', `${inr(fromPaise(toPaise(p.lockedPrice) - toPaise(p.token)))} plus freight`],
      ['Vehicle', vehicleLabel(p.vehicle)],
      ['Modifications', p.vehicle.modifications],
      ['Pre-Order Terms accepted', `version ${p.termsVersion}`],
    ],
    paragraphs: [
      `You can cancel for a full refund until ${formatDateTimeIST(p.cancelUntil)}. After that the booking cannot be cancelled and the token is not refundable, except as the Pre-Order Terms say.`,
      'We will write to you when your product is ready to dispatch. The balance and freight are then due within 7 days.',
      `If it has not been dispatched by ${formatLongDateIST(p.outerDate)}, you may cancel for a full refund. The Pre-Order Terms explain when this date can move.`,
      ...(origin ? [`Pre-Order Terms: ${origin}/pre-order-terms`] : []),
    ],
    button: orderButton(order),
  });
}
