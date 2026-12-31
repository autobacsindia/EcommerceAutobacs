/**
 * Signed-in and private-link pages for the contrast audit. LOCAL COPIES ONLY.
 * Every reply about a person, cart or order is made up here and served inside the
 * browser: nothing is written, no real customer data is read. JWT_SECRET must equal
 * the one the local website was started with (it only opens the page shells).
 */
import { createHmac } from 'crypto';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const secret = process.env.JWT_SECRET || 'forms-check-only-not-a-real-secret';
const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ id: 'qa', role: 'user', exp: Math.floor(Date.now() / 1000) + 7200 })}`;
const jwt = `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
const ID = (n) => `65000000000000000000000${n}`;
const address = { _id: ID(8), fullName: 'Test Person', name: 'Test Person', phone: '9876543210', houseName: 'Test House', street: 'Test road 1', addressLine1: 'Test House, Test road 1', addressLine2: 'Opp. Lulu Mall', landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682030', country: 'India', isDefault: true };
const user = { _id: ID(1), name: 'Test Person', email: 'test@example.com', phone: '9876543210', role: 'user', isVerified: true, isEmailVerified: true, accountType: 'personal', addresses: [address] };
const product = (n) => ({ _id: ID(n), name: `Test part ${n}`, slug: `test-part-${n}`, price: 1000 * n, originalPrice: 1400 * n, images: [], stock: n === 5 ? 'out' : 'in', stockStatus: n === 5 ? 'out' : 'in', brand: { name: 'Test' }, isActive: true });
const cart = { _id: ID(7), items: [3, 4].map((n) => ({ product: product(n), price: 1000 * n, quantity: n - 2, variantId: null, variantLabel: n === 4 ? 'Black' : null, priceChange: n === 4 ? { from: 3800, to: 4000 } : null })), subtotal: 11000, total: 11000, discount: 0, couponCode: null };
const quote = { items: [3, 4].map((n) => ({ product: ID(n), variantId: null, quantity: n - 2, unitPrice: 1000 * n, lineTotal: 1000 * n * (n - 2) })), subtotal: 11000, couponDiscount: 0, karmaDiscount: 0, discount: 0, shippingCost: 250, tax: 1678, totalAmount: 11250, appliedCoupon: null, savings: { catalog: 1200, coupon: 0, karma: 0, total: 1200 }, couponError: 'This code has expired.', couponErrorCode: 'EXPIRED', suggestedCoupon: null, karmaPointsUsed: 0, karmaPointValue: 1, maxRedeemablePoints: 0 };
const order = (status, i = 2) => ({
  _id: ID(i), orderNumber: `AB-QA-${i}`, status, createdAt: day(4), updatedAt: day(1), deliveredAt: status === 'delivered' ? day(1) : undefined, user,
  total: 1000, totalAmount: 1000, subtotal: 1000, tax: 0, shipping: 0, shippingCost: 0, discount: 0, shipments: [], cancellations: [], statusHistory: [{ status: 'pending', timestamp: day(4) }, { status, timestamp: day(1) }],
  items: [{ _id: ID(3), name: 'Test part', quantity: 1, price: 1000, product: product(4) }],
  payment: { status: 'completed', method: 'razorpay', amount: 1000 }, paymentStatus: 'completed', paymentMethod: 'razorpay', shippingAddress: address,
});
const STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'];

/** `api`: [pattern, reply] pairs tried first; `signedIn: false` for private links. */
function fake({ api = [], signedIn = true } = {}) {
  return async (page, ctx, base) => {
    if (signedIn) await ctx.addCookies(['token', 'accessToken'].map((name) => ({ name, value: jwt, url: base })));
    await page.route('**/api/**', (r) => {
      const q = r.request(); const path = new URL(q.url()).pathname; const json = (body, status = 200) => r.fulfill({ status, json: body });
      for (const [re, body] of api) if (re.test(path)) return json(body);
      if (/\/auth\/me$/.test(path)) return signedIn ? json({ success: true, user, data: user }) : json({ success: false }, 401);
      if (/\/profile$/.test(path)) return json({ success: true, user, data: user, profile: user, addresses: [address] });
      if (/\/cart\/validate(-checkout)?$/.test(path)) return json({ success: true, valid: true, isValid: true, issues: [], priceChanges: [], cart });
      if (/\/cart$/.test(path)) return json({ success: true, cart });
      if (/\/checkout\/quote$/.test(path)) return json({ success: true, quote });
      if (/\/wishlist$/.test(path)) return json({ success: true, wishlist: { _id: ID(6), items: [3, 4, 5].map((n) => ({ product: product(n), addedAt: day(n) })) } });
      if (/\/orders$/.test(path)) { const orders = STATUSES.map((s, i) => order(s, i + 1)); return json({ success: true, orders, data: orders, count: 6, total: 6, pages: 1, currentPage: 1 }); }
      if (/\/(products|categories|brands|vehicles|festival-theme|festival-offer|features|settings|faqs?)/.test(path) && q.method() === 'GET') return r.fallback();
      return json({ success: true, data: [], items: [], returns: [], reviews: [], questions: [] });
    });
  };
}
const orderPage = (status) => ({ name: `order-${status}`, path: `/orders/${ID(2)}`, setup: fake({ api: [[new RegExp(`/orders/${ID(2)}$`), { success: true, order: order(status), data: order(status) }]] }) });
const tap = async (p, re, wait = 900) => { await p.getByRole('button', { name: re }).first().click({ timeout: 8000 }); await p.waitForTimeout(wait); };
const toAddress = (p) => tap(p, /proceed|continue|next/i, 1500);
const toPayment = async (p) => { await toAddress(p); await p.locator('main form button[type=submit]:visible, main button:has-text("Continue")').last().click({ timeout: 8000 }); await p.waitForTimeout(1200); };

export const ACCOUNT = [
  { name: 'profile', path: '/profile', setup: fake() },
  { name: 'orders', path: '/orders', setup: fake() },
  ...STATUSES.map(orderPage),
  { ...orderPage('processing'), name: 'order-cancel-form', open: (p) => tap(p, /cancel/i) },
  { ...orderPage('delivered'), name: 'order-return-form', open: (p) => tap(p, /return/i) },
  { ...orderPage('delivered'), name: 'order-review-form', open: (p) => tap(p, /review/i) },
  { name: 'order-success', path: `/order/${ID(2)}/success`, setup: fake({ api: [[new RegExp(`/orders/${ID(2)}`), { success: true, order: order('processing'), data: order('processing') }]] }) },
  { name: 'wishlist-items', path: '/wishlist', setup: fake() },
  { name: 'cart', path: '/cart', setup: fake() },
  { name: 'cart-guest', path: '/cart', setup: fake({ signedIn: false }) },
  { name: 'checkout-cart', path: '/checkout', setup: fake() },
  { name: 'checkout-address', path: '/checkout', setup: fake(), open: toAddress },
  { name: 'checkout-payment', path: '/checkout', setup: fake(), open: toPayment },
  { name: 'checkout-review', path: '/checkout', setup: fake(), open: async (p) => { await toPayment(p); await tap(p, /review|continue/i, 1500); } },
  { name: 'affiliate', path: '/account/affiliate', setup: fake({ api: [[/affiliates\/me$/, { success: true, affiliate: { _id: ID(9), code: 'TEST10', status: 'approved', name: 'Test Person', commissionRate: 5, createdAt: day(30) }, balance: { pending: 100, approved: 200, paid: 300, available: 200 } }], [/affiliates\/me\/commissions/, { success: true, commissions: [] }]] }) },
  { name: 'reset-password', path: '/reset-password?token=qa', setup: fake({ signedIn: false, api: [[/verify-reset-token/, { success: true, valid: true }]] }) },
  { name: 'verify-email', path: '/verify-email?token=qa', setup: fake({ signedIn: false, api: [[/verify-email/, { success: false, message: 'This link has expired.' }]] }) },
  { name: 'review-link', path: '/review/qa', setup: fake({ signedIn: false, api: [[/reviews\/link\//, { success: true, suggestedName: 'Test', product: { name: 'Test part', slug: 'test-part', image: '' } }]] }) },
  { name: 'rate-link', path: '/rate/qa', setup: fake({ signedIn: false, api: [[/order-ratings\/link\//, { success: true, orderRef: 'AB-QA', rating: null }]] }) },
];
