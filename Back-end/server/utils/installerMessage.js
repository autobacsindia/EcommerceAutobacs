/**
 * The installation-date email: its built-in wording, the words in {brackets} the admin
 * may use, and the finished email. Pure; services/installerJourney/customerMessage.js
 * decides when it goes out and to whom.
 *
 * The wording is plain text. Every value is escaped into the page and nothing typed by an
 * admin is ever treated as HTML.
 */
import { EMAIL_BRAND, supportLinkHtml, greetingName } from './emailBrand.js';
import { formatDateIST } from './datetime.js';
import { storefrontOrigin, trackOrderUrl } from './storefrontUrl.js';

/** What each word in brackets becomes. `must`: without it the message would not do its job. */
export const MESSAGE_WORDS = Object.freeze([
  { key: 'customer', label: 'Customer’s name', sample: 'Asha' },
  { key: 'order', label: 'Order number', sample: 'AB-1A2B3C4D' },
  { key: 'products', label: 'What they bought', sample: 'Roof rack for Jimny' },
  { key: 'date', label: 'Installation date', sample: '4 Jan 2027', must: true },
  { key: 'place', label: 'Where to bring the vehicle', sample: 'Made Up Auto Works, 4 Sample Road, Kochi', must: true },
  { key: 'installer', label: 'Installer’s name and phone', sample: 'Made Up Auto Works, 98470 00000' },
  { key: 'product_status', label: '“We are arranging delivery…”, or that it has arrived', sample: 'We are arranging delivery of your product to the installer.' },
]);

export const DEFAULT_WORDING = Object.freeze({
  first: Object.freeze({
    subject: 'Your installation is confirmed for {date}',
    body: `Hi {customer},

The installation for your order {order} is confirmed for {date}.

{product_status}

Please bring your vehicle to:
{place}

Installer: {installer}

If this date does not suit you, please reply to us before the day.`,
  }),
  changed: Object.freeze({
    subject: 'Your installation details have changed: {date}',
    body: `Hi {customer},

The installation details for your order {order} have changed. Please use these details, not the earlier ones.

New date: {date}

{product_status}

Please bring your vehicle to:
{place}

Installer: {installer}

If this does not suit you, please reply to us before the day.`,
  }),
});
export const WORDINGS = Object.freeze(Object.keys(DEFAULT_WORDING));

const WORD = /\{([a-z_]*)\}/gi;

/** Why this wording cannot be saved, or ''. */
export function wordingProblem({ subject, body }) {
  if (!subject || !body) return 'Write both the subject and the message.';
  if (/[\r\n]/.test(subject)) return 'The subject must be one line.';
  const known = new Set(MESSAGE_WORDS.map((w) => w.key));
  const used = [...`${subject} ${body}`.matchAll(WORD)].map((m) => m[1]);
  const wrong = used.find((w) => !known.has(w));
  if (wrong !== undefined) return `{${wrong}} is not a word we can fill in.`;
  const missing = MESSAGE_WORDS.find((w) => w.must && !body.includes(`{${w.key}}`));
  return missing ? `The message must include {${missing.key}} (${missing.label.toLowerCase()}).` : '';
}

/** Fills the words in, and drops the empty lines an unknown value leaves behind. */
export const fillWording = (text, values) => text.replace(WORD, (_, k) => values[k] ?? '').replace(/\n{3,}/g, '\n\n').trim();

const readable = (phone) => String(phone || '').replace(/^\+91(\d{5})(\d{5})$/, '$1 $2');
/** Where the customer brings the vehicle: what Operations wrote for them, else the workshop. */
export const placeOf = (i) => (i?.place || [i?.workshop, i?.address].filter(Boolean).join(', ')).trim();

export function valuesFor({ order, user = null, record }) {
  const { installer: i, journey: j } = record;
  return {
    customer: greetingName(order, user),
    order: `AB-${String(order._id).slice(-8).toUpperCase()}`,
    products: (order.items || []).map((x) => x.name).filter(Boolean).slice(0, 5).join(', ') || 'your products',
    date: formatDateIST(new Date(`${j.agreed.date}T12:00:00+05:30`)),
    place: placeOf(i),
    installer: [i.name, readable(i.phone)].filter(Boolean).join(', '),
    product_status: j.arrived ? 'Your product is already with the installer.' : 'We are arranging delivery of your product to the installer.',
  };
}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

/** @returns {{ subject: string, text: string, html: string }} */
export function installerDateEmail({ order, user = null, record, wording, kind, company = {} }) {
  const values = valuesFor({ order, user, record });
  const subject = fillWording(wording.subject, values).replace(/\s+/g, ' ');
  const words = fillWording(wording.body, values);
  const companyName = company.name || 'Autobacs India';
  const supportEmail = company.email || 'support@autobacsindia.com';
  const origin = storefrontOrigin();
  const orderUrl = origin && order.user ? `${origin}/orders/${order._id}` : trackOrderUrl();
  const heading = kind === 'changed' ? 'Your installation details have changed' : 'Your installation is confirmed';

  const text = `${words}
${orderUrl ? `\nSee your order: ${orderUrl}\n` : ''}
Questions? Email us at ${supportEmail}.

Warm regards,
${companyName}`;
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${heading}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;line-height:1.6;color:#333;background:#f5f5f5;margin:0;padding:0;">
  <div style="max-width:600px;margin:20px auto;background:#fff;border-radius:8px;overflow:hidden;">
    <div style="background:${EMAIL_BRAND.green};padding:24px 30px;">
      <h1 style="color:#fff;margin:0;font-size:22px;">${heading}</h1>
      <p style="color:${EMAIL_BRAND.onGreenMuted};margin:6px 0 0;font-size:14px;">Order ID: <strong style="color:#fff;">${esc(values.order)}</strong></p>
    </div>
    <div style="padding:30px;">
      ${words.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n      ')}
      ${orderUrl ? `<p style="margin:24px 0 4px;"><a href="${esc(orderUrl)}" style="display:inline-block;background:${EMAIL_BRAND.green};color:${EMAIL_BRAND.onGreen};text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px;">See your order</a></p>` : ''}
      <p style="font-size:13px;color:#777;margin-top:24px;">Questions? Email us at ${supportLinkHtml(supportEmail)}.</p>
    </div>
    <div style="text-align:center;padding:20px;border-top:1px solid #eee;font-size:12px;color:#777;">© ${new Date().getFullYear()} ${esc(companyName)}</div>
  </div>
</body>
</html>`;
  return { subject, text, html };
}
