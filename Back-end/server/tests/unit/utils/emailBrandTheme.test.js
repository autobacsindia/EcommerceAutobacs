/**
 * Customer order emails wear the website's brand green (2026-12-18: a customer's
 * team flagged "Theme green is missing" on the black "We're preparing your order"
 * email). Every order-lifecycle email takes its colours from utils/emailBrand.js,
 * so a future colour change happens in one place.
 */
import { EMAIL_BRAND, supportLinkHtml } from '../../../utils/emailBrand.js';
import { orderProgressEmail } from '../../../utils/orderProgressEmail.js';
import { orderDelayEmail } from '../../../utils/orderDelayEmail.js';
import {
  orderConfirmationEmail,
  orderStatusEmail,
  deliveryUpdateEmail,
  reviewRequestEmail,
} from '../../../utils/emailTemplates.js';

const GREEN = EMAIL_BRAND.green;
const company = { name: 'Autobacs India', email: 'support@autobacsindia.com' };
const order = {
  _id: '0123456789abcdef6c7818ec',
  user: 'u1',
  shippingAddress: { fullName: 'Asha K' },
  items: [{ name: 'Ceramic Wax', quantity: 1, price: 500 }],
  subtotal: 500,
  totalAmount: 500,
  shipments: [],
};

// WCAG relative luminance / contrast ratio.
const lum = (hex) => {
  const [r, g, b] = hex.replace('#', '').match(/../g).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('EMAIL_BRAND', () => {
  test('is the storefront brand green (globals.css --color-gold #0a5c33)', () => {
    expect(GREEN.toLowerCase()).toBe('#0a5c33');
  });

  test('text on the green header and green links meet WCAG AA (4.5:1)', () => {
    expect(contrast(EMAIL_BRAND.onGreen, GREEN)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(EMAIL_BRAND.onGreenMuted, GREEN)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(EMAIL_BRAND.link, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });

  test('supportLinkHtml is an escaped green mailto link', () => {
    const html = supportLinkHtml('a"<b>@x.com');
    expect(html).toContain(`color:${GREEN}`);
    expect(html).toContain('mailto:a&quot;&lt;b&gt;@x.com');
    expect(html).not.toContain('<b>');
  });
});

const rendered = {
  'progress: preparing': () => orderProgressEmail({ order, user: { name: 'Asha K' }, kind: 'preparing', company }).html,
  'progress: still on it': () => orderProgressEmail({ order, kind: 'still_on_it', stage: 'packed', company }).html,
  'order confirmation': () => orderConfirmationEmail({ order, company }).html,
  'status: shipped': () => orderStatusEmail({ order, status: 'shipped', company }).html,
  'status: delivered': () => orderStatusEmail({ order, status: 'delivered', company }).html,
  'delivery update': () => deliveryUpdateEmail({ order, details: { trackingNumber: 'T1', courier: 'X' }, company }).html,
  'review request': () => reviewRequestEmail({ order, products: [{ name: 'Ceramic Wax', slug: 'wax' }], company }).html,
  // Missed by the first green pass; still black until 2026-12-19.
  'delivery running late': () => orderDelayEmail({ order, shipment: { _id: 'p1' }, key: 'late-2026-12-20', company }).html,
};

describe.each(Object.entries(rendered))('%s email', (_label, render) => {
  const html = render();

  test('has a brand-green header, not the old black one', () => {
    expect(html).toContain(`<div style="background:${GREEN};padding:24px 30px;">`);
    expect(html).not.toMatch(/background:#111;padding:24px 30px/);
  });

  test('no dark (#111) buttons are left', () => {
    expect(html).not.toMatch(/display:inline-block;background:#111;/);
  });

  // Pilot feedback 2026-12-19: "Hi Asha K," read as a mail-merge; first name only.
  test('greets the customer by first name only', () => {
    expect(html).toMatch(/Hi Asha,/);
    expect(html).not.toContain('Hi Asha K'); // the address block still shows the full name
  });

  test('support address is a green mailto link', () => {
    expect(html).toContain(`href="mailto:support@autobacsindia.com" style="color:${GREEN};`);
  });
});

describe('progress strip', () => {
  // "See your order" needs a storefront origin to link to.
  const saved = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'https://autobacsindia.com';
  const { html } = orderProgressEmail({ order, kind: 'preparing', company });
  if (saved === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = saved;

  test('the current step is green with a soft green halo — no gold', () => {
    expect(html).toContain(`background:${GREEN};margin:0 auto 6px;box-shadow:0 0 0 4px ${EMAIL_BRAND.greenSoft};`);
    expect(html).not.toMatch(/#b8892e|#f3e6c9/i);
  });

  test('"See your order" is a green button with white text', () => {
    expect(html).toMatch(new RegExp(`background:${GREEN};color:${EMAIL_BRAND.onGreen};[^"]*">See your order<`));
  });
});
