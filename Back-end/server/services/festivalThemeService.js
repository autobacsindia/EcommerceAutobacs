/**
 * Festival theme resolution — the one place that decides whether the festive
 * decoration is on.
 *
 * The public answer is cached (Redis, 60s) and shared by every visitor. It
 * carries the window itself, not just a yes/no, so the storefront can also
 * switch itself off at `endsAt` on the visitor's clock — a cached "on" from
 * 59 seconds ago, or an edge copy, can never keep Diwali running past the end
 * date. No deploy, no cron.
 */

import festivalThemeRepository from '../repositories/festivalThemeRepository.js';
import cacheService, { CACHE_VERSION } from './cacheService.js';
import { SALE_EVENT_THEME_KEYS } from '../config/festivalThemes.js';

export const FESTIVAL_THEME_CACHE_TAG = 'public:festival-theme';
const CACHE_KEY = `${CACHE_VERSION}:${FESTIVAL_THEME_CACHE_TAG}`;
const CACHE_TTL_SECONDS = 60;

const toIso = (d) => (d ? new Date(d).toISOString() : null);

/**
 * Pure: is this config live at `now`? Start inclusive, end exclusive — the same
 * rule as promo banners, so "ends 23:59" means it is gone at 23:59.
 */
export function isFestivalThemeLive(cfg, now = new Date()) {
  if (!cfg || !cfg.enabled) return false;
  const t = now.getTime();
  if (cfg.startsAt && new Date(cfg.startsAt).getTime() > t) return false;
  if (cfg.endsAt && new Date(cfg.endsAt).getTime() <= t) return false;
  return true;
}

/**
 * Pure: the theme in charge at `now`. A queued `next` theme takes over at its own
 * start time, whatever the first theme's end date says; until then the first theme
 * is in charge. Works on the stored config and on the cached public shape, so a
 * cache entry written at 23:59:30 already answers "New Year" at midnight.
 */
export function themeAt(cfg, now = new Date()) {
  const next = cfg?.next;
  if (!next?.themeKey || !next.startsAt || new Date(next.startsAt).getTime() > now.getTime()) return cfg;
  return { ...cfg, themeKey: next.themeKey, startsAt: next.startsAt, endsAt: next.endsAt ?? null, next: null };
}

/**
 * Pure: what the storefront receives, or null.
 *
 * A theme that is switched on but has not STARTED yet is still returned (with
 * `live: false`) so a page cached before the start can turn itself on at the
 * start time. Off, or already ended, is null — there is nothing to wait for.
 * A queued theme travels along as `next` (absent when there is none), so the page
 * can swap at midnight on the visitor's clock; if the first theme has already
 * ended, the queued one is what the storefront waits for.
 */
export function toPublicTheme(stored, now = new Date()) {
  if (!stored || !stored.enabled) return null;
  const cfg = themeAt(stored, now);
  const shape = (t) => ({
    themeKey: t.themeKey,
    startsAt: toIso(t.startsAt),
    endsAt: toIso(t.endsAt),
    live: isFestivalThemeLive({ enabled: true, startsAt: t.startsAt, endsAt: t.endsAt }, now),
  });
  const next = cfg.next?.themeKey && cfg.next.startsAt ? shape(cfg.next) : null;
  if (cfg.endsAt && new Date(cfg.endsAt).getTime() <= now.getTime()) return next;
  if (!next) return shape(cfg);
  const { live: _live, ...queued } = next;
  return { ...shape(cfg), next: queued };
}

/**
 * Cached public read. Stores `{ theme }` rather than a bare null because
 * cacheService.wrap() treats a falsy hit as a miss — "no festival" (most of the
 * year) must be the cheap case, not a Mongo read per page view.
 */
export async function resolvePublicFestivalTheme() {
  const { theme } = await cacheService.wrap(
    CACHE_KEY,
    async () => ({ theme: toPublicTheme(await festivalThemeRepository.getSingleton(), new Date()) }),
    { ttl: CACHE_TTL_SECONDS, tags: [FESTIVAL_THEME_CACHE_TAG] },
  );
  return theme;
}

/**
 * Pure: the named events the rest of the platform can switch on, derived from
 * the public theme. Re-evaluated against `now` rather than trusting the cached
 * `live`, so a 60-second-old cache entry cannot report an event that has ended.
 *
 * Shape (stable — the checkout reads it):
 *   { blackFriday: { active: boolean, key: string|null, startsAt: ISO|null, endsAt: ISO|null } }
 *
 * `blackFriday` is the ₹0-delivery-fee SALE EVENT, whichever sale theme runs it
 * (SALE_EVENT_THEME_KEYS — Black Friday, then Christmas); `key` says which.
 */
export function toPublicEvents(publicTheme, now = new Date()) {
  const theme = themeAt(publicTheme, now);
  const isBf = !!theme && SALE_EVENT_THEME_KEYS.includes(theme.themeKey);
  return {
    blackFriday: {
      active: isBf && isFestivalThemeLive({ enabled: true, startsAt: theme.startsAt, endsAt: theme.endsAt }, now),
      key: isBf ? theme.themeKey : null,
      startsAt: isBf ? theme.startsAt : null,
      endsAt: isBf ? theme.endsAt : null,
    },
  };
}

/**
 * Server-side answer to "is Black Friday on right now?" — for any code that must
 * act on it (e.g. a checkout fee rule). Same cached read the storefront gets
 * (purged on every admin save), re-checked against the clock. Never throws: a
 * cache or database failure answers false, so an outage can only turn an event
 * OFF, never leave it on.
 */
export async function isBlackFridayActive(now = new Date()) {
  try {
    return toPublicEvents(await resolvePublicFestivalTheme(), now).blackFriday.active;
  } catch {
    return false;
  }
}

/**
 * Which sale event is live right now ('blackfriday' | 'christmas'), or null. Same
 * cached read and clock re-check as isBlackFridayActive; never throws (null).
 * Used only to NAME the offer on the order snapshot — never to decide money.
 */
export async function activeSaleEventKey(now = new Date()) {
  try {
    const ev = toPublicEvents(await resolvePublicFestivalTheme(), now).blackFriday;
    return ev.active ? ev.key : null;
  } catch {
    return null;
  }
}

/** Uncached admin read — an admin who just saved must see their own edit. */
export async function getFestivalThemeConfig() {
  return festivalThemeRepository.getSingleton();
}

export async function updateFestivalThemeConfig(set) {
  return festivalThemeRepository.update(set);
}

export default {
  themeAt,
  isFestivalThemeLive,
  toPublicTheme,
  toPublicEvents,
  isBlackFridayActive,
  activeSaleEventKey,
  resolvePublicFestivalTheme,
  getFestivalThemeConfig,
  updateFestivalThemeConfig,
  FESTIVAL_THEME_CACHE_TAG,
};
