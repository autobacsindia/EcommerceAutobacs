/**
 * "Your delivery is running late" — the customer email for a delayed parcel
 * (services/parcelDelayNoticeService.js decides when; utils/parcelDelay.js says
 * what the date line is). Provider-free: emailHandler.sendOrderDelayed sends it.
 *
 * Says only what the customer needs: which order (and parcel), that it is late,
 * the new expected date when the team has one, an apology, and how to reach us.
 * Never the team's overdue reason or notes: those are staff-only. Brand-green frame
 * (utils/emailBrand.js), first name only.
 *
 * Same frame as the other order emails (utils/orderProgressEmail.js).
 */
import { storefrontOrigin, trackOrderUrl } from './storefrontUrl.js';
import { parseDelayKey, delayDayLabel, DELAY_KIND } from './parcelDelay.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName } from './emailBrand.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/**
 * @param {object} params
 * @param {object} params.order
 * @param {object} [params.user] - { name, isGuest }
 * @param {object} params.shipment - the delayed parcel
 * @param {string} params.key - the delay key ('date-YYYY-MM-DD' | 'late-YYYY-MM-DD')
 * @param {object} [params.company] - { name, email, phone }
 * @returns {{ subject: string, text: string, html: string }}
 */
export function orderDelayEmail({ order, user = null, shipment, key, company = {} }) {
  const decided = parseDelayKey(key);
  if (!decided) throw new Error(`Unknown delay key: ${key}`);

  const ref = `AB-${String(order._id).slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const supportPhone = company.phone || '';

  const live = (order.shipments || []).filter((s) => s.status !== 'lost');
  const index = live.findIndex((s) => String(s._id) === String(shipment?._id)) + 1;
  const parcelNote = live.length > 1 && index > 0 ? ` This is about parcel ${index} of ${live.length}.` : '';

  const newDate = decided.kind === DELAY_KIND.NEW_DATE ? delayDayLabel(decided.day) : '';
  const dateLine = newDate
    ? `New expected delivery date: ${newDate}`
    : "We're checking with the courier and will update you as soon as we have a new date.";

  const blurb = `Sorry, order ${ref} is taking longer to reach you than we expected.${parcelNote}`;
  const apology = "We're following it up with the courier every day until it reaches you.";

  const origin = storefrontOrigin();
  const orderUrl = origin && order.user && !user?.isGuest ? `${origin}/orders/${order._id}` : trackOrderUrl();
  const contactUrl = origin ? `${origin}/contact` : '';
  const contactText = [
    `email ${supportEmail}`,
    supportPhone ? `call or WhatsApp ${supportPhone}` : null,
  ].filter(Boolean).join(', or ');

  const text = `
Hi ${name},

${blurb}

Order: ${ref}
${dateLine}

${apology}${orderUrl ? `\n\nSee your order: ${orderUrl}` : ''}

Questions? ${contactText.charAt(0).toUpperCase()}${contactText.slice(1)}${contactUrl ? `, or visit ${contactUrl}` : ''}.

Warm regards,
${companyName}
  `.trim();

  const heading = 'Your delivery is running late';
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
      <p>${esc(blurb)}</p>
      <div style="margin:20px 0;padding:16px 20px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
        <p style="margin:0;font-size:15px;color:#92400e;">${newDate
    ? `New expected delivery date: <strong>${esc(newDate)}</strong>`
    : esc(dateLine)}</p>
      </div>
      <p>${esc(apology)}</p>
      ${orderUrl ? `<p style="margin:24px 0 0;"><a href="${esc(orderUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:600;">See your order</a></p>` : ''}
      <p style="font-size:13px;color:#777;margin-top:24px;">Questions? ${supportPhone ? `Call or WhatsApp us on ${esc(supportPhone)}, or email` : 'Email us at'} ${supportLinkHtml(supportEmail)}${contactUrl ? `, or <a href="${esc(contactUrl)}" style="color:${EMAIL_BRAND.link};">contact us here</a>` : ''}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${esc(companyName)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject: `Your order ${ref} is running late`, text, html };
}

export default { orderDelayEmail };
