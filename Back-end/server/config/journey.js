/**
 * Customer behaviour (services/journey/*): what a visit is, and every limit.
 *
 * The on/off switch is the storefront feature flag `customer-behaviour` (/team/features),
 * OFF by default. Off = the website sends nothing and the endpoint keeps nothing.
 *
 * Shape: a browser sends small batches; they wait in Redis; when a visit is over it is
 * folded into ONE MongoDB document. Never a database write per event.
 */
export const JOURNEY_FLAG_KEY = 'customer-behaviour';

/** A visit ends after this long without activity. Same as Google Analytics. */
export const VISIT_IDLE_MS = 30 * 60 * 1000;
/** The server waits a little longer, so a browser never adds to a visit already closed. */
export const CLOSE_GRACE_MS = 60 * 1000;
/** An order placed in the visit but not settled yet is waited for, up to this long. */
export const PAYMENT_WAIT_MS = 3 * 60 * 60 * 1000;
/** One person's visits are deleted after this (owner, 2026-12-31). Daily totals stay. */
export const VISIT_KEEP_DAYS = 90;
/** The buffer lives longer than any visit can wait, so a stopped job loses nothing for a day. */
export const BUFFER_TTL_SECONDS = 24 * 60 * 60;

export const MAX_BODY = '16kb';
export const MAX_EVENTS_PER_BATCH = 60;
/** Enough for a very long visit; past it, new events are ignored. */
export const MAX_EVENTS_PER_VISIT = 400;
/** Ceiling on visits waiting in Redis, so a flood cannot grow it without bound. */
export const MAX_OPEN_VISITS = 20_000;
/** Lists kept on one visit. */
export const MAX_PRODUCTS = 30;
export const MAX_SEARCHES = 15;
export const MAX_ERRORS = 10;
export const MAX_TERM_LENGTH = 60;

/** One address can be many phones on a mobile carrier. */
export const MAX_BATCHES_PER_MINUTE_PER_IP = 300;
export const MAX_NEW_VISITS_PER_10_MIN_PER_IP = 150;

/** Visits closed per run of the job, and how often it runs. */
export const CLOSE_BATCH = 500;

/** The page's figures are worked out at most this often per choice of dates and filters. */
export const REPORT_CACHE_SECONDS = 5 * 60;
/** Longest range of daily totals in one go. */
export const MAX_RANGE_DAYS = 400;

/** The funnel, in order. A visit's `stage` is the index of the furthest one it reached. */
export const STAGES = Object.freeze(['visit', 'product', 'cart', 'login', 'checkout', 'payment', 'order']);
export const STAGE = Object.freeze(Object.fromEntries(STAGES.map((key, i) => [key, i])));

/**
 * What kind of visit it was. Each visit has exactly one: the furthest-reaching that fits,
 * so the order matters (its index is stored). A person with several visits counts as the
 * highest of them.
 */
export const VISIT_TYPES = Object.freeze([
  'browsing', 'high_interest', 'repeated_search', 'cart_left', 'login_left', 'checkout_left', 'payment_left', 'converted',
]);
export const VISIT_TYPE = Object.freeze(Object.fromEntries(VISIT_TYPES.map((key, i) => [key, i])));
/** "High interest": this many different products, or one product opened this often. */
export const INTEREST_PRODUCTS = 3;
/** "Repeated search": this many different searches, or this many that found nothing. */
export const REPEAT_SEARCHES = 3;
export const REPEAT_EMPTY_SEARCHES = 2;

/** What a browser may send. Anything else is dropped. */
export const EVENT_KINDS = Object.freeze([
  'page', 'product', 'search', 'cart_add', 'cart_remove', 'checkout',
  'login_away', 'login_ok', 'login_fail', 'signup_ok', 'signup_fail',
  'pay_open', 'pay_close', 'pay_fail', 'order', 'error', 'contact',
  'filter', 'wish_add', 'pay_method', 'hide',
]);

/** What somebody did, for the "Did this" filter. Opening a page is not one of them. */
export const ACTIONS = Object.freeze([
  'product', 'search', 'search_empty', 'filter', 'wish_add', 'cart_add', 'cart_remove', 'login_open', 'login_fail', 'login_ok',
  'login_away', 'signup_ok', 'signup_fail', 'checkout', 'pay_method', 'pay_open', 'pay_fail', 'pay_close', 'contact', 'error',
]);

/** The parts of the website, for "left at" and for the routes people take (services/journey/leaving.js). */
export const AREAS = Object.freeze([
  'home', 'products', 'search', 'category', 'product', 'offers', 'wishlist', 'cart', 'login', 'checkout', 'payment',
  'orders', 'account', 'help', 'installers', 'articles', 'other',
]);

/**
 * Why a visit ended without an order.
 *   recorded  the last thing that happened was this
 *   clue      only what they were doing when they left; they did not say why
 */
export const REASONS = Object.freeze({
  payment_declined: 'recorded', payment_closed: 'recorded', site_error: 'recorded', checkout_refused: 'recorded',
  login_refused: 'recorded', search_empty: 'recorded', contacted: 'recorded',
  social_login: 'clue', login_not_tried: 'clue', checkout_unfinished: 'clue', cart_seen: 'clue', quick_exit: 'clue', one_page: 'clue',
  unknown: 'unknown',
});
/** "Left within seconds": one page, open for less than this. */
export const QUICK_EXIT_SECONDS = 10;
/** Steps kept of one visit: its start, and always its end. */
export const MAX_STEPS = 60;
export const FIRST_STEPS = 15;
/** The first day anything was recorded (from 11:52, so that day is not a full one). */
export const RECORDING_STARTED = '2027-01-01';
/** Product visits: how the chart can be grouped, and the length of its lists. */
export const PRODUCT_VISIT_UNITS = Object.freeze(['day', 'week', 'month']);
export const PRODUCTS_RANKED = 100;
/** "Viewed but not sold" needs this many viewers, or a product seen twice would be on it. */
export const UNSOLD_MIN_VIEWERS = 10;
/** Visits listed at a time. */
export const VISITS_PAGE = 25;

export const DEVICES = Object.freeze(['mobile', 'tablet', 'desktop', 'unknown']);
export const SOURCES = Object.freeze(['direct', 'google', 'google_ads', 'meta', 'meta_ads', 'whatsapp', 'email', 'other_site', 'campaign']);
export const OUTCOMES = Object.freeze(['paid', 'unpaid']);
