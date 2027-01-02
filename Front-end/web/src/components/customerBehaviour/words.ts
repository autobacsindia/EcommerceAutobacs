/** Every label on the Customer behaviour page, in one place. */
import type { Action, Area, Reason, StageKey, Step, VisitType } from './types';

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

export const AREAS: Record<Area, string> = {
  home: 'Home page', products: 'All products', search: 'Search results', category: 'Category, brand or car page', product: 'Product page',
  offers: 'Offers', wishlist: 'Wishlist', cart: 'Cart', login: 'Login or sign-up', checkout: 'Checkout', payment: 'Payment window',
  orders: 'Orders and tracking', account: 'Account', help: 'Help and policies', installers: 'Installers', articles: 'Blog and about us', other: 'Other pages',
};
export const areaName = (area: Area | '…') => (area === '…' ? '…' : AREAS[area] ?? area);

/** recorded = the last thing that happened; clue = only what they were doing. Same as REASONS on the server. */
export const REASONS: Record<Reason, { name: string; sure: 'recorded' | 'clue' | 'unknown' }> = {
  payment_declined: { name: 'Payment was declined', sure: 'recorded' },
  payment_closed: { name: 'Closed the payment window', sure: 'recorded' },
  site_error: { name: 'The website had an error', sure: 'recorded' },
  checkout_refused: { name: 'Checkout said no (sold out, address and so on)', sure: 'recorded' },
  login_refused: { name: 'Login or sign-up was refused', sure: 'recorded' },
  search_empty: { name: 'Search found nothing', sure: 'recorded' },
  contacted: { name: 'Went to WhatsApp, a call or chat', sure: 'recorded' },
  social_login: { name: 'Went to Google or Facebook login, not seen again', sure: 'clue' },
  login_not_tried: { name: 'Saw the login page and did not try', sure: 'clue' },
  checkout_unfinished: { name: 'Did not finish the checkout steps', sure: 'clue' },
  cart_seen: { name: 'Looked at the cart and left', sure: 'clue' },
  quick_exit: { name: 'Left within 10 seconds', sure: 'clue' },
  one_page: { name: 'Looked at one page only', sure: 'clue' },
  unknown: { name: 'Not known', sure: 'unknown' },
};
export const SURE = { recorded: 'Recorded', clue: 'Clue', unknown: 'Not known' } as const;

export const ACTIONS: Record<Action, string> = {
  product: 'Opened a product', search: 'Searched', search_empty: 'Searched and found nothing', filter: 'Used the filters', wish_add: 'Saved to wishlist',
  cart_add: 'Added to cart', cart_remove: 'Removed from cart', login_open: 'Opened login or sign-up', login_fail: 'Login failed', login_ok: 'Logged in',
  login_away: 'Went to Google or Facebook login', signup_ok: 'Created an account', signup_fail: 'Sign-up failed', checkout: 'Opened checkout',
  pay_method: 'Chose how to pay', pay_open: 'Opened the payment window', pay_fail: 'Payment declined', pay_close: 'Closed the payment window',
  contact: 'Used WhatsApp, call or chat', error: 'Hit a website error',
};
const CHECKOUT_STEPS: Record<string, string> = { address: 'address', payment: 'payment choice', review: 'review', confirmation: 'confirmation' };

/** "Product page: alloy wheel 17" from /products/alloy-wheel-17. */
export function pageName(path: string): string {
  if (path === '/') return 'Home page';
  const parts = path.slice(1).split('/');
  const words = (s: string) => s.replace(/[-_]+/g, ' ');
  if (path === '/products/search') return 'Search results';
  if (/^products?$/.test(parts[0]) && parts[1]) return `Product: ${words(parts[1])}`;
  const text = parts.filter((s) => s !== '…').map(words).join(': ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** One step of a visit, in plain words. */
export function stepName(s: Step): string {
  switch (s.k) {
    case 'page': return pageName(s.p ?? '');
    case 'search': return `Searched “${s.q}”${s.n === 0 ? ', found nothing' : ''}`;
    case 'checkout': return s.r && CHECKOUT_STEPS[s.r] ? `Checkout: ${CHECKOUT_STEPS[s.r]}` : 'Checkout';
    case 'gap': return `… ${s.n} more steps …`;
    case 'login_fail': case 'signup_fail': return `${ACTIONS[s.k]}: ${problemName('', s.r ?? 'unknown').slice(2)}`;
    case 'pay_fail': return problemName('payment', s.r ?? 'unknown');
    case 'error': { const [kind, code] = (s.r ?? '').split(':'); return `Error at ${problemName(kind, code || 'unknown')}`; }
    default: {
      const name = ACTIONS[s.k as Action] ?? s.k;
      return s.product ? `${name}: ${s.product}` : name;
    }
  }
}
export const howLong = (sec: number) => (sec < 60 ? `${sec} sec` : `${Math.floor(sec / 60)} min${sec % 60 ? ` ${sec % 60} sec` : ''}`);

const PLACE: Record<string, string> = { login: 'Login', checkout: 'Checkout', payment: 'Payment' };
const CODES: Record<string, string> = {
  wrong_details: 'Wrong email or password', too_many_tries: 'Too many tries, asked to wait', network: 'No connection to our server',
  payment_failed: 'Declined', payment_timeout: 'Timed out', payment_cancelled: 'Cancelled',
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
