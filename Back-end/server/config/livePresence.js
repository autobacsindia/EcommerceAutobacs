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
 * 1 = always shown, even when the only person here is the shopper reading it
 * (owner decision, 2026-12-22). Raise it with the env vars if that looks too quiet.
 */
export const minimumsToShow = () => ({
  site: wholeNumber(process.env.LIVE_VISITORS_MIN_SITE, 1),
  product: wholeNumber(process.env.LIVE_VISITORS_MIN_PRODUCT, 1),
});
