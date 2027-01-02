/**
 * The route somebody took, where they left, and why as far as that was recorded. Pure.
 *
 * The browser cannot tell us why a person leaves. So a reason is either something the
 * website RECORDED last (a declined payment, a search with no results), a CLUE (what they
 * were doing), or `unknown`. config/journey.js REASONS says which; the page shows it.
 */
import { ACTIONS, FIRST_STEPS, MAX_STEPS, QUICK_EXIT_SECONDS, STAGE } from '../../config/journey.js';

const AREA_OF = [
  ['home', /^\/$/],
  ['search', /^\/products\/search(\/|$)/],
  ['product', /^\/(products?|pre-order|on-order)\/[^/]/],
  ['products', /^\/(products|shop)$/],
  ['category', /^\/(categories|brands|vehicles|model|super-cars|hilux-owners)(\/|$)/],
  ['offers', /^\/(offers|festive|gift)(\/|$)/],
  ['wishlist', /^\/wishlist$/],
  ['cart', /^\/cart$/],
  ['login', /^\/(login|register|forgot-password|reset-password|verify-email|auth)(\/|$)/],
  ['checkout', /^\/checkout(\/|$)/],
  ['orders', /^\/(orders?|track|returns|claim-order)(\/|$)/],
  ['account', /^\/(profile|account|affiliates)(\/|$)/],
  ['help', /^\/(help|faq|contact|support|shipping|warranty|privacy|terms|pre-order-terms)(\/|$)/],
  ['installers', /^\/(installers|consultation)(\/|$)/],
  ['articles', /^\/(blog|media|about|about-us|careers)(\/|$)/],
];
export const areaOf = (path) => AREA_OF.find(([, pattern]) => pattern.test(path))?.[0] ?? 'other';

const KNOWN_ACTIONS = new Set(ACTIONS);
const TECHNICAL_LOGIN = /^(network|server_|timeout)/;

/**
 * Pages and actions in order. Seconds count only while the page was in front: the time
 * between leaving a tab and coming back to it belongs to nobody.
 */
export function stepsOf(events) {
  const steps = [];
  let page = null;
  let before = null; // time of the last event while the page was in front
  const spend = (until) => { if (page && before !== null) page.ms += until - before; };
  for (const e of events) {
    spend(e.at);
    before = e.k === 'hide' ? null : e.at;
    if (e.k === 'page') {
      // The same page again (a changed filter, a reload) is still that page.
      if (steps.at(-1)?.k !== 'page' || steps.at(-1).p !== e.p) { page = { k: 'page', p: e.p, ms: 0 }; steps.push(page); }
    } else if (e.k === 'checkout') {
      if (steps.findLast((s) => s.k === 'checkout')?.r !== e.s) steps.push({ k: 'checkout', r: e.s });
    } else if (e.k === 'search') {
      if (steps.findLast((s) => s.k === 'search')?.q !== e.q) steps.push({ k: 'search', q: e.q, n: e.n });
    } else if (e.k === 'filter') {
      if (steps.at(-1)?.k !== 'filter') steps.push({ k: 'filter' });
    } else if (e.k === 'error') {
      steps.push({ k: 'error', r: [e.f, e.r].filter(Boolean).join(':') });
    } else if (e.k !== 'product' && e.k !== 'hide' && e.k !== 'order') {
      steps.push({ k: e.k, ...(e.r ? { r: e.r } : {}), ...(e.id ? { id: e.id } : {}) });
    }
  }
  return steps.map(({ ms, ...s }) => (ms === undefined ? s : { ...s, sec: Math.round(ms / 1000) }));
}

/** A very long visit keeps how it started and how it ended. */
export const trimSteps = (steps) => (steps.length <= MAX_STEPS ? steps
  : [...steps.slice(0, FIRST_STEPS), { k: 'gap', n: steps.length - MAX_STEPS + 1 }, ...steps.slice(FIRST_STEPS - MAX_STEPS + 1)]);

/** home>product>home>login. Long ones keep both ends, so similar visits still group. */
export function routeOf(pages) {
  const areas = pages.map((e) => areaOf(e.p)).filter((a, i, all) => a !== all[i - 1]);
  return (areas.length <= 7 ? areas : [...areas.slice(0, 3), '…', ...areas.slice(-3)]).join('>');
}

/** Everything they did, once each. */
export function actionsOf(events) {
  const did = new Set();
  for (const e of events) {
    if (KNOWN_ACTIONS.has(e.k)) did.add(e.k);
    if (e.k === 'search' && e.n === 0) did.add('search_empty');
    if (e.k === 'page' && areaOf(e.p) === 'login') did.add('login_open');
  }
  return ACTIONS.filter((a) => did.has(a));
}

/** The last thing that went wrong, unless they carried on shopping after it. */
function lastSignal(events) {
  let closed = false;
  for (const e of [...events].reverse()) {
    switch (e.k) {
      case 'page': case 'hide': case 'order': case 'checkout': break; // where they were, not what happened
      case 'contact': return closed ? 'payment_closed' : 'contacted';
      case 'pay_fail': return 'payment_declined';
      case 'pay_close': closed = true; break; // closed after a decline: the decline is the reason
      case 'error': return closed ? 'payment_closed' : e.technical ? 'site_error' : 'checkout_refused';
      case 'login_fail': case 'signup_fail': return TECHNICAL_LOGIN.test(e.r) ? 'site_error' : 'login_refused';
      case 'login_away': return 'social_login';
      case 'search': return e.n === 0 ? 'search_empty' : null;
      default: return closed ? 'payment_closed' : null;
    }
  }
  return closed ? 'payment_closed' : null;
}

/** @returns {{ exitArea: string, reason: string|null }} reason is null when they bought. */
export function leavingOf({ events, stage, signedIn, seconds }) {
  const pages = events.filter((e) => e.k === 'page');
  const last = pages.length ? areaOf(pages.at(-1).p) : 'other';
  const exitArea = last === 'checkout' && stage >= STAGE.payment ? 'payment' : last;
  if (stage === STAGE.order) return { exitArea, reason: null };
  const signal = lastSignal(events);
  if (signal) return { exitArea, reason: signal };
  let reason = 'unknown';
  if (last === 'login' && !signedIn) reason = 'login_not_tried';
  else if (last === 'checkout') reason = 'checkout_unfinished';
  else if (last === 'cart') reason = 'cart_seen';
  else if (pages.length === 1 && !events.some((e) => e.k !== 'page' && e.k !== 'product' && e.k !== 'hide')) {
    // Without a `hide` the time on the page is not known, so it is not called quick.
    reason = seconds < QUICK_EXIT_SECONDS && events.some((e) => e.k === 'hide') ? 'quick_exit' : 'one_page';
  }
  return { exitArea, reason };
}
