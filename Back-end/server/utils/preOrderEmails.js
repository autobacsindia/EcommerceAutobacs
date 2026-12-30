/** Customer emails about a pre-order. Provider-free: services/emailHandler.js sends them. */
import { storefrontOrigin } from './storefrontUrl.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName } from './emailBrand.js';
import { formatDateTimeIST, formatLongDateIST } from './datetime.js';
import { balanceOf, expectedNow, isLongDated, refundTotal, vehicleLabel } from './preOrder.js';
import { PRE_ORDER } from '../config/preOrder.js';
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
function preOrderConfirmationEmail({ order, user = null, company }) {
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
      ...(p.expectedBy ? [['Expected by', formatLongDateIST(p.expectedBy)]] : []),
      ['Vehicle', vehicleLabel(p.vehicle)],
      ['Modifications', p.vehicle.modifications],
      ['Pre-Order Terms accepted', `version ${p.termsVersion}`],
    ],
    paragraphs: [
      `You can cancel for a full refund until ${formatDateTimeIST(p.cancelUntil)}. After that the booking cannot be cancelled and the token is not refundable, except as the Pre-Order Terms say.`,
      'We will write to you when your product is ready to dispatch. The balance and freight are then due within 7 days. If you do not pay the balance on time, you lose the token you already paid.',
      `If it has not been dispatched by ${formatLongDateIST(p.outerDate)}, you may cancel for a full refund.${isLongDated(p) ? '' : ' The Pre-Order Terms explain when this date can move.'}`,
      ...(origin ? [`Pre-Order Terms: ${origin}/pre-order-terms`] : []),
    ],
    button: orderButton(order),
  });
}

const moneyRows = (order) => [
  ['Product', itemName(order)],
  ['Locked price (GST included)', inr(order.preOrder.lockedPrice)],
  ['Freight, insurance and handling', inr(order.preOrder.freight || 0)],
  ['Token already paid', `− ${inr(order.preOrder.token)}`],
  ['To pay now', inr(balanceOf(order))],
  ['Pay by', formatDateTimeIST(order.preOrder.balanceDueAt)],
];
/** The live balance link; the order page when it has run out (it says what to do). */
const payButton = (order) => {
  const part = (order.paymentParts || []).find((p) => p.status === 'pending' && new Date(p.expiresAt) > new Date());
  return part ? { label: `Pay ${inr(part.amount)}`, url: part.linkUrl } : orderButton(order);
};
const DISPATCH = 'We dispatch your product as soon as the balance is received in full.';
const CONSEQUENCE = 'If you do not pay the balance by then, you lose the token you already paid, as the Pre-Order Terms say. Please write to us before that date if you need help.';

function preOrderReadyEmail({ order, user = null, company }) {
  return preOrderFrame({
    order, user, company,
    subject: `Ready to dispatch: please pay the balance for ${order.preOrder.bookingId}`,
    heading: 'Your product is ready to dispatch',
    intro: 'Your pre-ordered product is ready. Please pay the balance so we can send it to you.',
    rows: moneyRows(order), paragraphs: [DISPATCH, CONSEQUENCE], button: payButton(order),
  });
}

function preOrderReminderEmail({ order, user = null, company }) {
  const by = formatDateTimeIST(order.preOrder.balanceDueAt);
  return preOrderFrame({
    order, user, company,
    subject: `Reminder: balance for ${order.preOrder.bookingId} is due by ${by}`,
    heading: 'Your balance is due soon',
    intro: `Your product is ready and waiting. The balance is due by ${by}.`,
    rows: moneyRows(order), paragraphs: [DISPATCH, CONSEQUENCE], button: payButton(order),
  });
}

function preOrderMoreTimeEmail({ order, user = null, company }) {
  const by = formatDateTimeIST(order.preOrder.balanceDueAt);
  return preOrderFrame({
    order, user, company,
    subject: `More time to pay the balance for ${order.preOrder.bookingId}`,
    heading: 'You have more time to pay',
    intro: `The balance for your pre-order is now due by ${by}.`,
    rows: moneyRows(order), paragraphs: [DISPATCH], button: payButton(order),
  });
}

function preOrderTokenKeptEmail({ order, user = null, company }) {
  return preOrderFrame({
    order, user, company,
    subject: `Your pre-order ${order.preOrder.bookingId} has been closed`,
    heading: 'Your pre-order has been closed',
    intro: `The balance was not received by ${formatDateTimeIST(order.preOrder.balanceDueAt)}, so we have closed this booking. Under clause 5.3 of the Pre-Order Terms you accepted, the token is not refunded.`,
    rows: [['Product', itemName(order)], ['Token', inr(order.preOrder.token)], ['Pre-Order Terms accepted', `version ${order.preOrder.termsVersion}`]],
    paragraphs: ['If you think this is a mistake, please write to us.'],
  });
}

const lastNote = (order, action) => [...(order.preOrder.decisions || [])].reverse().find((d) => d.action === action)?.note || '';

function preOrderExtendedEmail({ order, user = null, company }) {
  const p = order.preOrder;
  if (isLongDated(p)) {
    return preOrderFrame({
      order, user, company,
      subject: `New expected date for ${p.bookingId}`,
      heading: 'Your product will arrive later than we said',
      intro: 'We are sorry for the wait.',
      rows: [['What happened', lastNote(order, 'extended')], ['Product', itemName(order)], ['New expected date', formatLongDateIST(expectedNow(p))]],
      paragraphs: [`Your booking and your locked price stay the same. Your right to a full refund has not moved: if we have not dispatched your product by ${formatLongDateIST(p.outerDate)}, you may cancel for a full refund (clause 9.3 of the Pre-Order Terms).`],
      button: orderButton(order),
    });
  }
  const until = formatDateTimeIST(p.outerDate);
  return preOrderFrame({
    order, user, company,
    subject: `New outer delivery date for ${order.preOrder.bookingId}`,
    heading: 'Your delivery date has moved',
    intro: 'Something outside our control is delaying your pre-order. We are sorry for the wait.',
    rows: [['What happened', lastNote(order, 'extended')], ['Product', itemName(order)], ['New outer delivery date', until]],
    paragraphs: ['Your booking and your locked price stay the same. If we have not dispatched your product by the new date, you may cancel for a full refund (clauses 9.3 and 9.4 of the Pre-Order Terms).'],
    button: orderButton(order),
  });
}

function preOrderOuterDateEmail({ order, user = null, company }) {
  return preOrderFrame({
    order, user, company,
    subject: `Your choice on pre-order ${order.preOrder.bookingId}`,
    heading: 'We have not dispatched your product in time',
    intro: `The outer delivery date for your pre-order was ${formatDateTimeIST(order.preOrder.outerDate)}. We are sorry. You can now cancel for a full refund of everything you paid, or keep your booking.`,
    rows: [['Product', itemName(order)]],
    paragraphs: [
      `To cancel, open your order and press Cancel within ${PRE_ORDER.LATE_CANCEL_DAYS} days of that date, or write to us.`,
      'If you do nothing, your booking continues and we will dispatch your product as soon as we can.',
    ],
    button: orderButton(order),
  });
}

function preOrderCancelledEmail({ order, user = null, company }) {
  return preOrderFrame({
    order, user, company,
    subject: `Pre-order ${order.preOrder.bookingId} cancelled: full refund`,
    heading: 'Your pre-order has been cancelled',
    intro: order.preOrder.cancelledFor === 'cannot_fulfil'
      ? 'We are sorry: we are not able to supply your pre-order, so we have cancelled it. You get back everything you paid.'
      : 'We have cancelled your pre-order as you asked. You get back everything you paid.',
    rows: [['Product', itemName(order)], ['Refund', inr(refundTotal(order.preOrder))]],
    paragraphs: ['The refund goes to the way you paid, within 5 to 9 business days.'],
  });
}

function preOrderRefundedEmail({ order, user = null, company }) {
  return preOrderFrame({
    order, user, company,
    subject: `Refund sent for pre-order ${order.preOrder.bookingId}`,
    heading: 'Your refund has been sent',
    intro: `We have refunded ${inr(refundTotal(order.preOrder))}. Your bank may take a few days to show it.`,
    rows: order.preOrder.refunds.map((r) => ['Refund', `${inr(r.amount)} (reference ${r.reference || r.refundId})`]),
  });
}

export const PRE_ORDER_EMAILS = Object.freeze({
  confirmation: preOrderConfirmationEmail,
  ready: preOrderReadyEmail,
  reminder: preOrderReminderEmail,
  more_time: preOrderMoreTimeEmail,
  token_kept: preOrderTokenKeptEmail,
  extended: preOrderExtendedEmail,
  outer_date: preOrderOuterDateEmail,
  cancelled: preOrderCancelledEmail,
  refunded: preOrderRefundedEmail,
});
