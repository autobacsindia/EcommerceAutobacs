/**
 * Live visitor counts ("6 people on the site now", "3 people viewing this now").
 *
 * The on/off switch is the storefront feature flag `live-visitors` (/team/features),
 * OFF by default. The numbers below have working defaults; an env var of the same
 * name on the backend overrides one (restart, no deploy). None is required.
 *
 * Timing: an open, visible page says "I'm here" every BEAT seconds.
 *   - someone arrives:  others see it on their own next beat (up to BEAT s);
 *   - someone leaves or hides the tab: they stay counted for LEAVE_GRACE s, so another
 *     tab of theirs or the next page of a reload keeps them counted without a dip;
 *   - a crash / lost connection: dropped TTL s after the last beat.
 * So LEAVE_GRACE and TTL must both be longer than BEAT, or a present visitor flickers.
 */
export const LIVE_FLAG_KEY = 'live-visitors';

export const BEAT_SECONDS = 20;
export const LEAVE_GRACE_SECONDS = 25;
export const TTL_SECONDS = 50;

/** A visitor's random id is replaced after this long: it is for counting, not for following people. */
export const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** Ceiling on members of one count, so a flood cannot grow Redis without bound. */
export const MAX_MEMBERS = 20_000;

/** Beats + leaves per minute from one address: ~100 people behind one mobile-carrier IP. */
export const MAX_BEATS_PER_MINUTE_PER_IP = 400;
/** New visitor ids per 10 minutes from one address. */
export const MAX_NEW_IDS_PER_10_MIN_PER_IP = 150;

const wholeNumber = (value, fallback) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isInteger(n) && n >= 1 ? n : fallback;
};

/**
 * Smallest number shown. Below it the count is withheld — never rounded up or padded.
 * Small numbers ("1 person viewing this now", "6 people on the site") made the shop look
 * empty (owner, 2026-12-23), so each starts where it says something good:
 *   site: people on the site now; product: people on this product now;
 *   viewers: people who viewed this product in the last 28 days.
 */
export const minimumsToShow = () => ({
  site: wholeNumber(process.env.LIVE_VISITORS_MIN_SITE, 25),
  product: wholeNumber(process.env.LIVE_VISITORS_MIN_PRODUCT, 10),
  viewers: wholeNumber(process.env.PRODUCT_VIEWERS_MIN, 25),
});

/** Days a figure from Google Analytics may be shown after the last day it covers. */
export const FIGURE_VALID_DAYS = 8;

/** The figure we fetch ourselves every hour is dropped sooner: two missed days is a fault, not a week off. */
export const AUTO_FIGURE_VALID_DAYS = 3;

/** Is a figure whose last day is `day` (YYYY-MM-DD, India) still true to say today? */
export const isCurrentFigure = (day, now = Date.now(), validDays = FIGURE_VALID_DAYS) => {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') ? Date.parse(`${day}T00:00:00+05:30`) : NaN;
  const ageDays = (Number(now) - start) / (24 * 60 * 60 * 1000);
  return ageDays >= 0 && ageDays < validDays + 1; // NaN: false
};

/**
 * Used when services/presence/weeklyVisitors.js has no current figure of its own.
 * "12,912 people visited in the last 7 days" — a REAL figure, copied from Google Analytics
 * (Active users, last 7 days) into WEEKLY_VISITORS as `<people>@<last day covered>`, e.g.
 * `12912@2026-12-22`. Anything else, a future day, or a figure too old to still be "the
 * last 7 days" gives null: the badge then falls back to the live count, never to a guess.
 */
export const weeklyVisitors = (now = new Date()) => {
  const [, people, day] = /^(\d{1,9})@(\d{4}-\d{2}-\d{2})$/.exec((process.env.WEEKLY_VISITORS || '').trim()) || [];
  return Number(people) >= 1 && isCurrentFigure(day, now) ? Number(people) : null;
};
