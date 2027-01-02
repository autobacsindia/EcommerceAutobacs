/**
 * One finished visit → one document. Pure: events and facts in, summary out.
 *
 * `stage` is the furthest funnel stage reached, so reaching a later one always counts
 * the earlier ones: "Buy now" from a list, or a shopper who was already logged in, is
 * never shown as having dropped off at the step they did not need.
 *
 * Payment and order come from the order itself (`order`, read by closeVisits.js), never
 * from the browser.
 */
import {
  INTEREST_PRODUCTS, MAX_ERRORS, MAX_PRODUCTS, MAX_SEARCHES, STAGE, VISIT_KEEP_DAYS,
} from '../../config/journey.js';
import { istDay } from './istDay.js';
import { actionsOf, leavingOf, routeOf, stepsOf, trimSteps } from './leaving.js';
import { visitType } from './visitType.js';

const DAY_MS = 86_400_000;
const push = (list, value, max) => { if (value && !list.includes(value) && list.length < max) list.push(value); };

/** Our fault, or a passing fault: evidence of a technical problem. */
const TECHNICAL_LOGIN = /^(network|server_|timeout)/;
/** `place-order.409`: our server refused for a reason it explained (sold out, bad address). */
const REFUSED = /\.4(?!08|29)\d\d$/;

export function foldVisit({ visit, events: raw, meta, order = null }) {
  // The same event twice (a retried batch) is one event.
  const seen = new Set();
  const events = raw
    .filter((e) => !seen.has(e.i) && seen.add(e.i))
    .sort((a, b) => a.at - b.at);
  // Only a tab being closed, long after the visit it belonged to: not a visit.
  if (!events.some((e) => e.k !== 'hide')) return null;

  const pages = events.filter((e) => e.k === 'page');
  const views = {};
  const carted = [];
  const cart = new Set();
  const searches = [];
  const problems = [];
  const problem = (kind, code, technical) => {
    if (problems.length < MAX_ERRORS && !problems.some((x) => x.kind === kind && x.code === code)) {
      problems.push({ kind, code, technical });
    }
  };
  let signedIn = meta.signedIn === '1';
  let sawLogin = false; // on the login or sign-up page with something in the cart
  let loggedInHere = false;
  let wentAway = false; // left to log in with Google or Facebook, and has not come back
  let checkoutStep = null;
  let payOpened = false;
  let payClosed = false;
  let contacted = null;

  for (const e of events) {
    switch (e.k) {
      case 'page':
        if (/^\/(login|register)$/.test(e.p) && carted.length) sawLogin = true;
        break;
      case 'product': views[e.id] = (views[e.id] ?? 0) + 1; break;
      case 'cart_add': push(carted, e.id, MAX_PRODUCTS); cart.add(e.id); break;
      case 'cart_remove': cart.delete(e.id); break;
      case 'search': {
        const same = searches.find((s) => s.q === e.q);
        // A refined page of the same search is one search; the first answer stands.
        if (!same && searches.length < MAX_SEARCHES) searches.push({ q: e.q, n: e.n });
        break;
      }
      case 'login_ok': case 'signup_ok': signedIn = true; loggedInHere = true; wentAway = false; break;
      case 'login_away': wentAway = true; break;
      case 'login_fail': case 'signup_fail':
        problem('login', e.r, TECHNICAL_LOGIN.test(e.r)); break;
      case 'checkout': checkoutStep = e.s || checkoutStep || 'cart'; break;
      case 'pay_open': case 'order': payOpened = true; break;
      case 'pay_close': payClosed = true; break;
      case 'pay_fail': payOpened = true; problem('payment', e.r, false); break;
      case 'error': problem(e.f, e.r || 'unknown', !REFUSED.test(e.r)); break;
      case 'contact': contacted = e.r || 'other'; break;
      default:
    }
  }

  const viewed = Object.keys(views).slice(0, MAX_PRODUCTS);
  const paid = order?.paid === true;
  let stage = STAGE.visit;
  if (viewed.length) stage = STAGE.product;
  if (carted.length) stage = STAGE.cart;
  // Being logged in only matters to the funnel once there is something to buy.
  if (signedIn && stage >= STAGE.cart) stage = STAGE.login;
  // The website lets nobody into checkout without a login.
  if (checkoutStep) stage = signedIn ? STAGE.checkout : Math.max(stage, STAGE.cart);
  if (order || payOpened) stage = STAGE.payment;
  if (paid) stage = STAGE.order;

  const start = events[0].at;
  const end = events.at(-1).at;
  const visitor = meta.visitor || null;
  const steps = stepsOf(events);
  const seconds = steps.reduce((sum, s) => sum + (s.sec ?? 0), 0);
  const judged = events.map((e) => (e.k === 'error' ? { ...e, technical: !REFUSED.test(e.r) } : e));
  const doc = {
    _id: visit,
    day: istDay(start),
    start: new Date(start),
    end: new Date(end),
    // Kept only for someone who agreed to be remembered.
    visitor,
    user: visitor && meta.user ? meta.user : null,
    returning: !!visitor && meta.returning === '1',
    device: meta.device || 'unknown',
    source: meta.source || 'direct',
    campaign: meta.campaign || '',
    landing: pages[0]?.p ?? '',
    exit: pages.at(-1)?.p ?? '',
    pages: pages.length,
    steps: trimSteps(steps),
    seconds,
    route: routeOf(pages),
    did: actionsOf(events),
    ...leavingOf({ events: judged, stage, signedIn, seconds }),
    pageList: [...new Set(pages.map((e) => e.p))].slice(0, MAX_PRODUCTS),
    products: viewed,
    // Times each of `products` was opened, in the same order. Left out when all are 1.
    ...(viewed.some((id) => views[id] > 1) ? { viewCounts: viewed.map((id) => views[id]) } : {}),
    views: Object.values(views).reduce((sum, n) => sum + n, 0),
    repeatViews: Object.values(views).some((n) => n >= INTEREST_PRODUCTS),
    carted,
    leftInCart: paid ? [] : [...cart].filter((id) => carted.includes(id)),
    searches,
    stage,
    loginSeen: sawLogin,
    // 'away': without a yes we cannot see whether they came back, so nothing is claimed.
    login: loggedInHere ? 'here' : signedIn ? 'already' : wentAway ? 'away' : 'no',
    checkoutStep: stage >= STAGE.checkout ? checkoutStep : null,
    payClosed,
    outcome: paid ? 'paid' : order ? 'unpaid' : null,
    contacted,
    problems,
    expireAt: new Date(start + VISIT_KEEP_DAYS * DAY_MS),
  };
  return { ...doc, type: visitType(doc) };
}
