/**
 * Festival theme — public read + admin switch.
 *
 * Every write purges all three layers in one place (Redis, Cloudflare via
 * invalidateCache's CDN step, and the Next.js Data Cache tag). An "off" that
 * only reached Mongo would keep fireworks going for the rest of the TTL.
 */

import {
  resolvePublicFestivalTheme,
  toPublicEvents,
  getFestivalThemeConfig,
  updateFestivalThemeConfig,
  isFestivalThemeLive,
  themeAt,
  FESTIVAL_THEME_CACHE_TAG,
} from '../services/festivalThemeService.js';
import { invalidateCache } from '../middleware/cacheMiddleware.js';
import { revalidateFrontendTags } from '../services/frontendRevalidator.js';
import { festivalThemeTags } from '../utils/nextTags.js';
import AppError from '../utils/AppError.js';

const purgeFestivalThemeCaches = () => {
  invalidateCache(FESTIVAL_THEME_CACHE_TAG);
  revalidateFrontendTags(festivalThemeTags());
};

// Once the queued theme has taken over, the admin sees it as the current one.
const adminShape = (stored, now = new Date()) => {
  const doc = themeAt(stored, now);
  return {
    enabled: Boolean(doc.enabled),
    themeKey: doc.themeKey,
    startsAt: doc.startsAt ? new Date(doc.startsAt).toISOString() : null,
    endsAt: doc.endsAt ? new Date(doc.endsAt).toISOString() : null,
    live: isFestivalThemeLive(doc, now),
    next: doc.next?.themeKey ? {
      themeKey: doc.next.themeKey,
      startsAt: new Date(doc.next.startsAt).toISOString(),
      endsAt: doc.next.endsAt ? new Date(doc.next.endsAt).toISOString() : null,
    } : null,
    updatedAt: doc.updatedAt || null,
  };
};

// @route GET /festival-theme/active  (public, shared cache)
// `events.blackFriday.active` is the public Black Friday flag. The edge may hold
// this response for a few minutes, so a client that acts on it re-checks
// startsAt/endsAt on its own clock; anything money-related asks the server
// (festivalThemeService.isBlackFridayActive) instead.
export const getActiveFestivalTheme = async (_req, res) => {
  const theme = await resolvePublicFestivalTheme();
  res.json({ success: true, theme, events: toPublicEvents(theme) });
};

// @route GET /festival-theme/admin  (admin/marketing)
export const getFestivalThemeAdmin = async (_req, res) => {
  const doc = await getFestivalThemeConfig();
  res.json({ success: true, theme: adminShape(doc) });
};

// @route PUT /festival-theme/admin  (admin/marketing)
export const updateFestivalThemeAdmin = async (req, res) => {
  const has = (k) => Object.prototype.hasOwnProperty.call(req.body, k);
  const set = { enabled: Boolean(req.body.enabled), updatedBy: req.user?._id || null };
  if (has('themeKey')) set.themeKey = req.body.themeKey;
  if (has('startsAt')) set.startsAt = req.body.startsAt ? new Date(req.body.startsAt) : null;
  if (has('endsAt')) set.endsAt = req.body.endsAt ? new Date(req.body.endsAt) : null;

  const stored = await getFestivalThemeConfig();
  const current = themeAt(stored);
  // The queued theme has already taken over: this save edits THAT theme, so its values
  // become the main ones and the queue empties. Fields not sent keep the live values.
  if (current !== stored) {
    set.next = null;
    for (const k of ['themeKey', 'startsAt', 'endsAt']) if (!has(k)) set[k] = current[k];
  }
  if (has('next')) {
    const n = req.body.next;
    set.next = n ? { themeKey: n.themeKey, startsAt: new Date(n.startsAt), endsAt: n.endsAt ? new Date(n.endsAt) : null } : null;
    if (set.next?.endsAt && set.next.endsAt <= set.next.startsAt) {
      throw new AppError('The next theme must end after it starts', 400);
    }
  }
  const startsAt = has('startsAt') ? set.startsAt : current.startsAt;
  const endsAt = has('endsAt') ? set.endsAt : current.endsAt;
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    throw new AppError('The end date must be after the start date', 400);
  }

  const doc = await updateFestivalThemeConfig(set);
  purgeFestivalThemeCaches();
  res.json({ success: true, theme: adminShape(doc) });
};
