/**
 * The progress emails between "order confirmed" and "shipped" — preparing, packed,
 * courier booked — and the one "still on it" note when a step runs long. Plus
 * "on the road" (utils/onTheRoad.js): a shipped parcel nobody has heard about for a while.
 *
 * Tone ("Nothing Extra", 2026-11-23; pilot rewrite 2026-12-19): warm, short, honest,
 * written the way a person at Autobacs would say it. First name only, the product by
 * name, no em dashes. Nothing here promises a date (on the road repeats the delivery
 * date the team entered, and never says where a parcel is), mentions money, or asks the
 * customer to call: each email says
 * what has REALLY happened, what comes next, and where to see it. Provider-free —
 * emailHandler.sendOrderProgress sends what this builds.
 *
 * Same frame as the other order emails (utils/emailTemplates.js orderStatusEmail):
 * brand-green header, white card, one green button (colours: utils/emailBrand.js).
 */
import { storefrontOrigin, trackOrderUrl } from './storefrontUrl.js';
import { NETWORK, shipsFromNotice } from './shipsFrom.js';
import { STEPS, STEP } from './customerJourney.js';
import { promisedDay } from './onTheRoad.js';
import { delayDayLabel } from './parcelDelay.js';
import { istDay } from './parcelEta.js';
import { EMAIL_BRAND, supportLinkHtml, greetingName, orderItemPhrase, shipsFromHtml, shipsFromText } from './emailBrand.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export const STEP_LABELS = Object.freeze({
  [STEP.PLACED]: 'Placed',
  [STEP.PREPARING]: 'Preparing',
  [STEP.PACKED]: 'Packed',
  [STEP.SHIPPED]: 'Shipped',
  [STEP.DELIVERED]: 'Delivered',
});

/** still_on_it: where the order is, in the customer's words (one per pre-dispatch step). */
export const STILL_ON_IT_LINES = Object.freeze({
  [STEP.PLACED]: 'our team is confirming your item and getting your order ready',
  [STEP.PREPARING]: 'your item is being prepared for dispatch',
  [STEP.PACKED]: 'your parcel is packed and waiting for the courier to collect it',
});

/** Which step each email shows as "now" in its progress strip. */
const STRIP_STEP = Object.freeze({
  preparing: STEP.PREPARING,
  packed: STEP.PACKED,
  courier_booked: STEP.PACKED,
  on_the_road: STEP.SHIPPED,
  ships_from: STEP.PREPARING,
});

/**
 * still_on_it, in the email: what is happening now, naming the product where the
 * order is one product. Pilot feedback (2026-12-19): the old "Your order is still
 * our priority" / "A quick update on where things stand" read as artificial, so this
 * says it the way a person at Autobacs would. STILL_ON_IT_LINES above stays the
 * short form WhatsApp and app pushes use.
 */
const STILL_ON_IT_EMAIL = Object.freeze({
  [STEP.PLACED]: {
    heading: "We're confirming your order",
    line: (item) => `we're confirming ${item} and getting your order ready`,
  },
  [STEP.PREPARING]: {
    heading: 'Your order is being prepared',
    line: (item) => `we're getting ${item} ready to ship`,
  },
  [STEP.PACKED]: {
    heading: 'Your order is packed',
    line: (item) => `${item} is packed and waiting for the courier to collect it`,
  },
});

const COPY = {
  preparing: {
    subject: (ref) => `We're preparing your order ${ref}`,
    heading: () => "We're preparing your order",
    blurb: ({ ref, item }) => `Thanks for your order. ${cap(item)} is confirmed and we've started getting order ${ref} ready to ship. We'll email you again once it's packed.`,
  },
  packed: {
    subject: (ref) => `Your order ${ref} is packed`,
    heading: () => 'Your order is packed',
    blurb: ({ ref }) => `Order ${ref} is packed and waiting for the courier. We'll send you the tracking number as soon as the courier is booked.`,
  },
  courier_booked: {
    subject: (ref) => `Courier booked for your order ${ref}`,
    heading: () => 'Your courier is booked',
    blurb: ({ ref, carrierName }) => `${carrierName || 'Our courier partner'} will collect your parcel for order ${ref} shortly. Your tracking number is below. It starts showing updates once the courier has picked the parcel up.`,
  },
  still_on_it: {
    subject: (ref) => `Update on your order ${ref}`,
    heading: ({ stage }) => (STILL_ON_IT_EMAIL[stage] || STILL_ON_IT_EMAIL[STEP.PREPARING]).heading,
    blurb: ({ ref, stage, item }) => {
      const line = STILL_ON_IT_EMAIL[stage]?.line(item) || "we're working on it";
      return `Quick update on order ${ref}: ${line}. We'll email you the tracking details as soon as it's on its way.`;
    },
  },
  // `notice` is utils/shipsFrom.js shipsFromNotice: the same sentence WhatsApp and the app send.
  ships_from: {
    subject: (ref, { notice }) => `${notice?.isUpdate ? 'Update: where' : 'Where'} your order ${ref} ships from`,
    heading: ({ notice }) => (notice?.isUpdate ? 'Your order now ships from a new place' : 'Where your order ships from'),
    blurb: ({ ref, notice }) => [
      notice?.isUpdate ? "There's a change to where your order ships from." : '',
      `Order ${ref} ${notice?.sentence || `ships through ${NETWORK}`}.`,
      notice?.note,
      "We'll email you the tracking details as soon as it's on its way.",
    ].filter(Boolean).join(' '),
  },
  // Just before delivery (utils/noExtraPayment.js). The rest of its text is doorNotice().
  no_extra_payment: {
    subject: (ref) => `Please do not pay the delivery agent for order ${ref}`,
    heading: () => 'Your shipping is already paid',
    blurb: ({ ref }) => `Your order ${ref} is on its way to you.`,
  },
  on_the_road: {
    subject: (ref, { whole }) => (whole ? `Your order ${ref} is on its way` : `Part of your order ${ref} is on its way`),
    heading: ({ whole }) => (whole ? 'Your order is on its way' : 'Part of your order is on its way'),
    blurb: ({ ref, whole, parcels, canTrack }) => {
      const what = `${whole ? 'your' : 'part of your'} order ${ref}`;
      const track = canTrack ? 'You can track it below, and we' : 'We';
      if (parcels.length > 1) {
        return `Quick update: ${what} is on its way to you in ${parcels.length} parcels. ${track}'ll message you when each one is delivered.`;
      }
      const [{ courier, day }] = parcels;
      const date = day ? ` The expected delivery date is ${day}.` : '';
      return `Quick update: ${what} is with ${courier} and on its way to you.${date} ${track}'ll message you when it's delivered.`;
    },
  },
};

export const PROGRESS_EMAIL_KINDS = Object.freeze(Object.keys(COPY));

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/** no_extra_payment: what to say about money at the door. `balanceDue` = they still owe us. */
function doorNotice({ balanceDue, phone, companyName, supportEmail }) {
  return {
    paid: `The shipping charges have already been paid by ${companyName}. Please do not pay anything extra to the delivery agent when your order arrives.`,
    balance: balanceDue
      ? `The balance on your order is separate. Please pay it only to ${companyName}, using the payment details we sent you, and never to the delivery agent.`
      : '',
    askTitle: 'If the delivery agent asks for money',
    ask: `Please do not pay. Tell us immediately: ${phone ? `call or WhatsApp ${phone}` : `email ${supportEmail}`}.`,
    parcels: 'If your order comes in more than one parcel, this applies to every parcel.',
  };
}

/**
 * on_the_road: what the customer may be told about each parcel. The courier's link only
 * when it is a web link for THIS tracking number (a corrected number leaves an old link
 * behind); the date only when the team entered one and it has not passed.
 */
function roadParcels(order, shipments, now) {
  const live = (order.shipments || []).filter((s) => s.status !== 'lost');
  const today = istDay(now);
  return shipments.map((s) => {
    const trackingNumber = String(s.trackingNumber || '').trim();
    const url = String(s.carrier?.trackingUrl || '').trim();
    const day = promisedDay(s);
    const index = live.findIndex((l) => String(l._id) === String(s._id)) + 1;
    return {
      label: live.length > 1 && index > 0 ? `Parcel ${index}` : '',
      courier: String(s.carrier?.name || '').trim() || 'our courier partner',
      trackingNumber,
      courierUrl: trackingNumber && /^https?:\/\//i.test(url) && url.includes(trackingNumber) ? url : '',
      day: day && day >= today ? delayDayLabel(day) : '',
    };
  });
}

/**
 * @param {object} params
 * @param {object} params.order
 * @param {object} [params.user] - { name, isGuest }
 * @param {'preparing'|'packed'|'courier_booked'|'still_on_it'|'on_the_road'|'ships_from'} params.kind
 * @param {object} [params.shipment] - packed / courier_booked: the parcel
 * @param {string} [params.stage] - still_on_it: placed | preparing | packed; ships_from: the confirm's number
 * @param {object[]} [params.shipments] - on_the_road: the parcels it is about (default: `shipment`, else the order itself)
 * @param {number} [params.now] - on_the_road: epoch ms, for "has the date passed"
 * @param {boolean} [params.balanceDue] - no_extra_payment: the customer still owes us money
 * @param {object} [params.company] - { name, email, phone }
 * @returns {{ subject: string, text: string, html: string }}
 */
export function orderProgressEmail({ order, user = null, kind, shipment = null, stage = null, shipments = [], now: at = Date.now(), balanceDue = false, company = {} }) {
  const copy = COPY[kind];
  if (!copy) throw new Error(`Unknown progress email kind: ${kind}`);

  const ref = `AB-${String(order._id).slice(-8).toUpperCase()}`;
  const name = greetingName(order, user);
  const product = orderItemPhrase(order);
  const item = product ? `your ${product}` : 'your items';
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';

  const trackingNumber = kind === 'courier_booked' ? String(shipment?.trackingNumber || '').trim() : '';
  const carrierName = shipment?.carrier?.name || '';
  const courierUrl = kind === 'courier_booked' ? shipment?.carrier?.trackingUrl : null;

  // A signed-in customer has an order page; a guest has the public tracker.
  const origin = storefrontOrigin();
  const parcels = kind === 'on_the_road' ? roadParcels(order, shipments.length ? shipments : [shipment || order], at) : [];
  const orderUrl = origin && order.user && !user?.isGuest
    ? `${origin}/orders/${order._id}`
    : trackOrderUrl(parcels.length === 1 ? parcels[0].trackingNumber : undefined);

  // "Parcel 1 of 2" only when the order really goes in more than one box.
  const live = (order.shipments || []).filter((s) => s.status !== 'lost');
  const index = shipment ? live.findIndex((s) => String(s._id) === String(shipment._id)) + 1 : 0;
  const parcelNote = kind !== 'on_the_road' && shipment && live.length > 1 && index > 0
    ? ` This is parcel ${index} of ${live.length}; the rest follows separately.` : '';

  // "Your order" only when this note covers everything the customer bought.
  const whole = order.status === 'shipped' && (live.length === 0 || parcels.length === live.length);
  const canTrack = !!orderUrl || parcels.some((p) => p.courierUrl);
  const notice = kind === 'ships_from' ? shipsFromNotice(order, stage) : null;
  const blurb = copy.blurb({ ref, carrierName, stage, item, whole, parcels, canTrack, notice }) + parcelNote;
  const heading = copy.heading({ stage, whole, notice });
  const now = kind === 'still_on_it' ? stage : STRIP_STEP[kind];
  const nowIndex = Math.max(0, STEPS.indexOf(now));

  const stripText = STEPS.map((s, i) => `${i < nowIndex ? '✓' : i === nowIndex ? '●' : '○'} ${STEP_LABELS[s]}`).join('  ');
  // The strip is about the whole order, so a note about part of it leaves it out.
  const door = kind === 'no_extra_payment'
    ? doorNotice({ balanceDue, phone: String(company.phone || '').trim(), companyName, supportEmail }) : null;
  const showStrip = !door && (kind !== 'on_the_road' || whole);
  const orderLabel = kind === 'on_the_road' || door ? 'Track your order' : 'See your order';
  const trackingText = trackingNumber
    ? `\n\nTracking details:\n  • Courier: ${carrierName || 'our courier partner'}\n  • Tracking number: ${trackingNumber}${courierUrl ? `\n  • Track with the courier: ${courierUrl}` : ''}`
    : parcels.map((p) => [
      `\n\n${p.label ? `${p.label} tracking details` : 'Tracking details'}:`,
      `  • Courier: ${p.courier}`,
      p.trackingNumber && `  • Tracking number: ${p.trackingNumber}`,
      p.day && `  • Expected delivery: ${p.day}`,
      p.courierUrl && `  • Track with the courier: ${p.courierUrl}`,
    ].filter(Boolean).join('\n')).join('');

  const text = `
Hi ${name},

${blurb}

Order: ${ref}
${showStrip ? stripText : ''}${door ? `\n${[door.paid, door.balance, `${door.askTitle}: ${door.ask}`, door.parcels].filter(Boolean).join('\n\n')}` : ''}${notice ? `\n\n${shipsFromText(notice)}` : ''}${trackingText}${orderUrl ? `\n\n${orderLabel}: ${orderUrl}` : ''}

Questions? Email us at ${supportEmail}.

Warm regards,
${companyName}
  `.trim();

  const strip = `<table role="presentation" style="width:100%;border-collapse:collapse;margin:20px 0 4px;"><tr>${STEPS.map((s, i) => {
    const done = i < nowIndex;
    const current = i === nowIndex;
    const dot = done || current ? EMAIL_BRAND.green : '#ddd';
    const color = current ? EMAIL_BRAND.green : done ? '#111' : '#aaa';
    return `<td style="text-align:center;padding:0 2px;width:20%;">
      <div style="width:12px;height:12px;border-radius:50%;background:${dot};margin:0 auto 6px;${current ? `box-shadow:0 0 0 4px ${EMAIL_BRAND.greenSoft};` : ''}"></div>
      <div style="font-size:12px;color:${color};${current ? 'font-weight:600;' : ''}">${STEP_LABELS[s]}</div>
    </td>`;
  }).join('')}</tr></table>`;

  const trackingBlock = trackingNumber
    ? `<div style="margin-top:20px;padding:16px 20px;background:#f7f7f7;border-radius:8px;border:1px solid #eee;">
        <p style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#888;">Tracking details</p>
        <p style="margin:4px 0;font-size:14px;">Courier: <strong>${esc(carrierName || 'our courier partner')}</strong></p>
        <p style="margin:4px 0;font-size:14px;">Tracking number: <strong>${esc(trackingNumber)}</strong></p>
        ${courierUrl ? `<p style="margin:8px 0 0;font-size:13px;"><a href="${esc(courierUrl)}" style="color:${EMAIL_BRAND.link};">Track with the courier</a></p>` : ''}
      </div>`
    : parcels.map((p) => `<div style="margin-top:20px;padding:16px 20px;background:#f7f7f7;border-radius:8px;border:1px solid #eee;">
        <p style="margin:0 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#888;">${p.label ? `${p.label} tracking details` : 'Tracking details'}</p>
        <p style="margin:4px 0;font-size:14px;">Courier: <strong>${esc(p.courier)}</strong></p>
        ${p.trackingNumber ? `<p style="margin:4px 0;font-size:14px;">Tracking number: <strong>${esc(p.trackingNumber)}</strong></p>` : ''}
        ${p.day ? `<p style="margin:4px 0;font-size:14px;">Expected delivery: <strong>${esc(p.day)}</strong></p>` : ''}
        ${p.courierUrl ? `<p style="margin:8px 0 0;font-size:13px;"><a href="${esc(p.courierUrl)}" style="color:${EMAIL_BRAND.link};">Track with the courier</a></p>` : ''}
      </div>`).join('');

  const doorBlock = door ? `<p style="font-weight:600;">${esc(door.paid)}</p>
      ${door.balance ? `<p>${esc(door.balance)}</p>` : ''}
      <div style="margin:20px 0;padding:16px 20px;background:#f7f7f7;border-radius:8px;border:1px solid #ddd;">
        <p style="margin:0 0 4px;font-weight:600;">${esc(door.askTitle)}</p>
        <p style="margin:0;">${esc(door.ask)}</p>
      </div>
      <p>${esc(door.parcels)}</p>` : '';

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
      ${doorBlock}
      ${showStrip ? strip : ''}
      ${notice ? shipsFromHtml(notice) : ''}
      ${trackingBlock}
      ${orderUrl ? `<p style="margin:24px 0 0;"><a href="${esc(orderUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:600;">${orderLabel}</a></p>` : ''}
      <p style="font-size:13px;color:#999;margin-top:24px;">Questions? Email us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#999;">
      <p style="margin:4px 0;">© ${new Date().getFullYear()} ${esc(companyName)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `.trim();

  return { subject: copy.subject(ref, { whole, notice }), text, html };
}

export default { orderProgressEmail, STEP_LABELS, STILL_ON_IT_LINES, PROGRESS_EMAIL_KINDS };
