/** Every label on the Customer behaviour page, in one place. */
import type { StageKey, VisitType } from './types';

export const STAGES: Record<StageKey, { name: string; left: string }> = {
  visit: { name: 'Visited the website', left: 'left without opening a product' },
  product: { name: 'Opened a product', left: 'left without adding to cart' },
  cart: { name: 'Added to cart', left: 'left before logging in' },
  login: { name: 'Logged in', left: 'left before checkout' },
  checkout: { name: 'Started checkout', left: 'left before payment' },
  payment: { name: 'Opened payment', left: 'left without paying' },
  order: { name: 'Order completed', left: '' },
};

export const TYPES: Record<VisitType, { name: string; means: string }> = {
  browsing: { name: 'Browsing only', means: 'Looked around. No cart, and fewer than 3 products.' },
  high_interest: { name: 'High product interest', means: 'Opened 3 or more products, or the same product 3 times.' },
  repeated_search: { name: 'Repeated searches', means: '3 or more different searches, or 2 that found nothing.' },
  cart_left: { name: 'Added to cart, did not buy', means: 'Put something in the cart and did not start checkout.' },
  login_left: { name: 'Left at login', means: 'Had something in the cart, opened the login page and did not log in.' },
  checkout_left: { name: 'Left at checkout', means: 'Started checkout and never opened the payment window.' },
  payment_left: { name: 'Payment not completed', means: 'Opened the payment window and the order was not paid.' },
  converted: { name: 'Bought', means: 'Paid for a website order.' },
};

export const DEVICES: Record<string, string> = { mobile: 'Phone', tablet: 'Tablet', desktop: 'Computer', unknown: 'Unknown' };
export const SOURCES: Record<string, string> = {
  direct: 'Typed the address or unknown', google: 'Google search', google_ads: 'Google Ads', meta: 'Facebook / Instagram',
  meta_ads: 'Facebook / Instagram ads', whatsapp: 'WhatsApp', email: 'Email', other_site: 'Another website', campaign: 'Other campaign link',
};

const PLACE: Record<string, string> = { login: 'Login', checkout: 'Checkout', payment: 'Payment' };
const CODES: Record<string, string> = {
  wrong_details: 'Wrong email or password', too_many_tries: 'Too many tries, asked to wait', network: 'No connection to our server',
  payment_failed: 'Payment declined', payment_timeout: 'Payment timed out', payment_cancelled: 'Payment cancelled',
  'place-order': 'Placing the order failed', 'page-crash': 'The page crashed', open: 'The payment window did not open',
  'gateway-load': 'Razorpay did not load', verify: 'Payment made but not confirmed at once', unknown: 'No reason given',
};
/** `place-order.409` → "Placing the order failed (409)". Unknown codes are shown as they are. */
export function problemName(kind: string, code: string): string {
  const [base, status] = code.split('.');
  const known = CODES[code] ?? CODES[base];
  const text = known ? `${known}${status ? ` (${status})` : ''}` : code.replace(/[_-]/g, ' ');
  return `${PLACE[kind] ?? kind}: ${text}`;
}

const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const dayName = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));
export const num = (n: number) => n.toLocaleString('en-IN');
export const share = (n: number | null) => (n === null ? '–' : `${n}%`);
/** The Indian day a moment falls on. */
export const istDayOf = (iso: string) => istToday(0, Date.parse(iso));
/** Today in India, and n days before it: '2026-12-31'. */
export const istToday = (back = 0, now = Date.now()) => new Date(now + 330 * 60_000 - back * 86_400_000).toISOString().slice(0, 10);
