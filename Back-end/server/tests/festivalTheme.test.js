/**
 * Festival theme switch — date window, public shape, admin auth, and the cache
 * purge that makes "off" mean off straight away.
 */

import request from 'supertest';
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import FestivalTheme from '../models/FestivalTheme.js';
import cacheService from '../services/cacheService.js';
import {
  isFestivalThemeLive,
  toPublicTheme,
  themeAt,
  toPublicEvents,
  isBlackFridayActive,
  activeSaleEventKey,
  FESTIVAL_THEME_CACHE_TAG,
} from '../services/festivalThemeService.js';
import { FESTIVAL_THEME_KEYS, BLACK_FRIDAY_THEME_KEY, SALE_EVENT_THEME_KEYS, saleEventName } from '../config/festivalThemes.js';
import { festivalThemeTags } from '../utils/nextTags.js';
import { pathsForPatterns } from '../config/cdnPurgeUrls.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';
const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-06T12:00:00Z');
const at = (ms) => new Date(NOW.getTime() + ms);

function extractCsrfFromSetCookie(setCookieHeader = []) {
  const xsrf = setCookieHeader.find((c) => c.startsWith('XSRF-TOKEN='));
  return xsrf ? xsrf.split(';')[0].split('=')[1] : '';
}

// ── Pure window logic ────────────────────────────────────────────────────────
describe('isFestivalThemeLive', () => {
  it('is off when disabled, whatever the dates', () => {
    expect(isFestivalThemeLive({ enabled: false }, NOW)).toBe(false);
    expect(isFestivalThemeLive({ enabled: false, startsAt: at(-HOUR), endsAt: at(HOUR) }, NOW)).toBe(false);
  });
  it('is on when enabled with an open window', () => {
    expect(isFestivalThemeLive({ enabled: true }, NOW)).toBe(true);
  });
  it('is off before the start and on exactly at the start', () => {
    expect(isFestivalThemeLive({ enabled: true, startsAt: at(1) }, NOW)).toBe(false);
    expect(isFestivalThemeLive({ enabled: true, startsAt: NOW }, NOW)).toBe(true);
  });
  it('is off exactly at the end (end is exclusive) and after it', () => {
    expect(isFestivalThemeLive({ enabled: true, endsAt: at(1) }, NOW)).toBe(true);
    expect(isFestivalThemeLive({ enabled: true, endsAt: NOW }, NOW)).toBe(false);
    expect(isFestivalThemeLive({ enabled: true, endsAt: at(-HOUR) }, NOW)).toBe(false);
  });
  it('treats null/undefined config as off', () => {
    expect(isFestivalThemeLive(null, NOW)).toBe(false);
    expect(isFestivalThemeLive(undefined, NOW)).toBe(false);
  });
});

describe('toPublicTheme', () => {
  it('is null when off or already ended', () => {
    expect(toPublicTheme({ enabled: false, themeKey: 'diwali' }, NOW)).toBeNull();
    expect(toPublicTheme({ enabled: true, themeKey: 'diwali', endsAt: at(-1) }, NOW)).toBeNull();
  });
  it('returns a not-yet-started theme with live:false so a cached page can switch on at the start', () => {
    expect(toPublicTheme({ enabled: true, themeKey: 'diwali', startsAt: at(HOUR), endsAt: at(2 * HOUR) }, NOW))
      .toEqual({ themeKey: 'diwali', startsAt: at(HOUR).toISOString(), endsAt: at(2 * HOUR).toISOString(), live: false });
  });
  it('exposes only the four public fields', () => {
    const out = toPublicTheme({ enabled: true, themeKey: 'diwali', updatedBy: 'x', _id: 'y' }, NOW);
    expect(Object.keys(out).sort()).toEqual(['endsAt', 'live', 'startsAt', 'themeKey']);
  });
});

describe('toPublicEvents (the Black Friday flag)', () => {
  const bf = (startsAt, endsAt) => ({ themeKey: 'blackfriday', startsAt, endsAt, live: true });

  it('blackfriday is an allowed theme key', () => {
    expect(FESTIVAL_THEME_KEYS).toContain(BLACK_FRIDAY_THEME_KEY);
    expect(BLACK_FRIDAY_THEME_KEY).toBe('blackfriday');
  });
  it('is inactive with no theme (off all year)', () => {
    expect(toPublicEvents(null, NOW)).toEqual({ blackFriday: { active: false, key: null, startsAt: null, endsAt: null } });
  });
  it('is inactive while a DIFFERENT festival is on', () => {
    const diwali = { themeKey: 'diwali', startsAt: null, endsAt: null, live: true };
    expect(toPublicEvents(diwali, NOW).blackFriday).toEqual({ active: false, key: null, startsAt: null, endsAt: null });
  });
  it('is active inside the window and carries the window', () => {
    const s = at(-HOUR).toISOString();
    const e = at(HOUR).toISOString();
    expect(toPublicEvents(bf(s, e), NOW).blackFriday).toEqual({ active: true, key: 'blackfriday', startsAt: s, endsAt: e });
  });
  it('re-checks the clock instead of trusting a cached live:true (not started / ended)', () => {
    expect(toPublicEvents(bf(at(1).toISOString(), null), NOW).blackFriday.active).toBe(false);
    expect(toPublicEvents(bf(null, NOW.toISOString()), NOW).blackFriday.active).toBe(false);
    expect(toPublicEvents(bf(null, null), NOW).blackFriday.active).toBe(true);
  });
  // Christmas 2026 keeps Black Friday's offers (owner, 2026-12-01): the same event flag.
  it('Christmas is an allowed key and runs the same sale event; Diwali does not', () => {
    expect(FESTIVAL_THEME_KEYS).toContain('christmas');
    expect(SALE_EVENT_THEME_KEYS).toEqual(['blackfriday', 'christmas', 'newyear']);
    const xmas = { themeKey: 'christmas', startsAt: null, endsAt: null, live: true };
    expect(toPublicEvents(xmas, NOW).blackFriday).toEqual({ active: true, key: 'christmas', startsAt: null, endsAt: null });
    expect(toPublicEvents({ ...xmas, endsAt: NOW.toISOString() }, NOW).blackFriday.active).toBe(false);
  });
  it('names the event from the order snapshot code', () => {
    expect(saleEventName('blackfriday')).toBe('Black Friday');
    expect(saleEventName('christmas')).toBe('Christmas');
    expect(saleEventName('newyear')).toBe('New Year');
    expect(saleEventName(undefined)).toBe('Festive');
    expect(saleEventName('diwali')).toBe('Festive');
  });
});

// Christmas hands over to New Year at midnight by itself (owner, 2026-12-31).
describe('queued next theme', () => {
  const MIDNIGHT = at(HOUR);
  const JAN10 = at(240 * HOUR);
  const cfg = {
    enabled: true, themeKey: 'christmas', startsAt: at(-HOUR), endsAt: MIDNIGHT,
    next: { themeKey: 'newyear', startsAt: MIDNIGHT, endsAt: JAN10 },
  };
  const justBefore = new Date(MIDNIGHT.getTime() - 1);

  it('before midnight Christmas is live and carries New Year along', () => {
    expect(toPublicTheme(cfg, justBefore)).toEqual({
      themeKey: 'christmas', startsAt: at(-HOUR).toISOString(), endsAt: MIDNIGHT.toISOString(), live: true,
      next: { themeKey: 'newyear', startsAt: MIDNIGHT.toISOString(), endsAt: JAN10.toISOString() },
    });
  });
  it('exactly at midnight New Year is live, with nothing queued', () => {
    expect(toPublicTheme(cfg, MIDNIGHT)).toEqual({
      themeKey: 'newyear', startsAt: MIDNIGHT.toISOString(), endsAt: JAN10.toISOString(), live: true,
    });
  });
  it('the ₹0 offer never drops: an answer cached before midnight still says active after it', () => {
    const cached = JSON.parse(JSON.stringify(toPublicTheme(cfg, justBefore)));
    expect(toPublicEvents(cached, justBefore).blackFriday).toMatchObject({ active: true, key: 'christmas' });
    expect(toPublicEvents(cached, MIDNIGHT).blackFriday).toMatchObject({ active: true, key: 'newyear', endsAt: JAN10.toISOString() });
    expect(toPublicEvents(cached, JAN10).blackFriday.active).toBe(false);
  });
  it('ends on 10 January and does not fall back to Christmas', () => {
    expect(toPublicTheme(cfg, JAN10)).toBeNull();
    expect(toPublicTheme({ ...cfg, endsAt: null }, JAN10)).toBeNull();
  });
  it('takes over even if the first theme has a later end date', () => {
    expect(toPublicTheme({ ...cfg, endsAt: JAN10 }, MIDNIGHT).themeKey).toBe('newyear');
  });
  it('a gap between the two: the storefront waits for the queued theme, nothing is live', () => {
    const gap = { ...cfg, endsAt: at(-1) };
    expect(toPublicTheme(gap, NOW)).toMatchObject({ themeKey: 'newyear', live: false });
    expect(toPublicEvents(toPublicTheme(gap, NOW), NOW).blackFriday.active).toBe(false);
  });
  it('one switch turns both off', () => {
    expect(toPublicTheme({ ...cfg, enabled: false }, MIDNIGHT)).toBeNull();
  });
  it('themeAt leaves a config with no queue alone', () => {
    const plain = { themeKey: 'diwali', next: null };
    expect(themeAt(plain, NOW)).toBe(plain);
    expect(themeAt(null, NOW)).toBeNull();
  });
});

describe('festival theme cache wiring', () => {
  it('uses a frontend tag the revalidator allowlist forwards', () => {
    expect(festivalThemeTags()).toEqual(['promo:festival-theme']);
  });
  it('purges the exact public URL at the edge', () => {
    expect(pathsForPatterns([FESTIVAL_THEME_CACHE_TAG])).toEqual(['/festival-theme/active']);
  });
});

// ── HTTP ─────────────────────────────────────────────────────────────────────
describe('Festival theme API', () => {
  let agent;
  let csrfToken;
  const password = 'SecurePass123!';

  beforeAll(async () => { await dbHandler.connect(); });
  afterEach(async () => {
    await dbHandler.clearDatabase();
    await cacheService.invalidatePattern(FESTIVAL_THEME_CACHE_TAG);
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const login = async (email, role, extra = {}) => {
    const passwordHash = await bcrypt.hash(password, await bcrypt.genSalt(10));
    await User.create({ name: `T ${role}`, email, passwordHash, role, ...extra });
    const a = request.agent(app);
    const res = await a.post(`${BASE}/auth/login`).send({ email, password });
    return { a, csrf: extractCsrfFromSetCookie(res.headers['set-cookie']) };
  };

  beforeEach(async () => {
    ({ a: agent, csrf: csrfToken } = await login('festadmin@example.com', 'admin'));
  });

  const put = (body, as = { a: agent, csrf: csrfToken }) =>
    as.a.put(`${BASE}/festival-theme/admin`).set('X-XSRF-TOKEN', as.csrf).send(body);
  const getActive = () => request(app).get(`${BASE}/festival-theme/active`);

  it('is null by default (off all year)', async () => {
    const res = await getActive();
    expect(res.status).toBe(200);
    expect(res.body.theme).toBeNull();
  });

  it('turns on with a window and is served live', async () => {
    const startsAt = new Date(Date.now() - HOUR).toISOString();
    const endsAt = new Date(Date.now() + HOUR).toISOString();
    const save = await put({ enabled: true, themeKey: 'diwali', startsAt, endsAt });
    expect(save.status).toBe(200);
    expect(save.body.theme).toMatchObject({ enabled: true, live: true, startsAt, endsAt });

    const res = await getActive();
    expect(res.body.theme).toEqual({ themeKey: 'diwali', startsAt, endsAt, live: true });
  });

  it('hides itself after the end date with no admin action', async () => {
    await FestivalTheme.create({ key: 'default', enabled: true, endsAt: new Date(Date.now() - 1000) });
    expect((await getActive()).body.theme).toBeNull();
  });

  it('switching off purges the cache — the next read is off, not the cached "on"', async () => {
    await put({ enabled: true });
    expect((await getActive()).body.theme).not.toBeNull(); // warm the cache

    await put({ enabled: false });
    // invalidateCache is fire-and-forget; let its promise settle.
    await new Promise((r) => setTimeout(r, 50));
    expect((await getActive()).body.theme).toBeNull();
  });

  it('caches the quiet "off" case instead of reading Mongo every request', async () => {
    await getActive();
    const spy = jest.spyOn(FestivalTheme, 'findOne');
    await getActive();
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects an end before the start', async () => {
    const res = await put({
      enabled: true,
      startsAt: new Date(Date.now() + 2 * HOUR).toISOString(),
      endsAt: new Date(Date.now() + HOUR).toISOString(),
    });
    expect(res.status).toBe(400);
    expect(await FestivalTheme.countDocuments({ enabled: true })).toBe(0);
  });

  it('queues a next theme, keeps it across an unrelated save, and clears it on null', async () => {
    const midnight = new Date(Date.now() + HOUR).toISOString();
    const end = new Date(Date.now() + 9 * HOUR).toISOString();
    const next = { themeKey: 'newyear', startsAt: midnight, endsAt: end };
    const res = await put({ enabled: true, themeKey: 'christmas', endsAt: midnight, next });
    expect(res.status).toBe(200);
    expect(res.body.theme.next).toEqual(next);
    expect((await put({ enabled: true })).body.theme.next).toEqual(next);
    await new Promise((r) => setTimeout(r, 50));
    expect((await getActive()).body.theme).toMatchObject({ themeKey: 'christmas', live: true, next });
    expect((await put({ enabled: true, next: null })).body.theme.next).toBeNull();
  });

  it('after the hand-over the admin sees and edits the new theme', async () => {
    const endsAt = new Date(Date.now() + HOUR);
    await FestivalTheme.create({
      key: 'default', enabled: true, themeKey: 'christmas', endsAt: new Date(Date.now() - HOUR),
      next: { themeKey: 'newyear', startsAt: new Date(Date.now() - HOUR), endsAt },
    });
    expect(await activeSaleEventKey()).toBe('newyear');
    const read = await agent.get(`${BASE}/festival-theme/admin`);
    expect(read.body.theme).toMatchObject({ themeKey: 'newyear', live: true, next: null, endsAt: endsAt.toISOString() });
    // A save that sends only the switch keeps New Year, and does not bring Christmas back.
    const saved = await put({ enabled: true });
    expect(saved.body.theme).toMatchObject({ themeKey: 'newyear', live: true, next: null, endsAt: endsAt.toISOString() });
    expect((await FestivalTheme.findOne().lean()).themeKey).toBe('newyear');
  });

  it('rejects a bad next theme', async () => {
    const startsAt = new Date(Date.now() + HOUR).toISOString();
    expect((await put({ enabled: true, next: { themeKey: 'halloween', startsAt } })).status).toBe(400);
    expect((await put({ enabled: true, next: { themeKey: 'newyear' } })).status).toBe(400);
    expect((await put({ enabled: true, next: { themeKey: 'newyear', startsAt, endsAt: new Date().toISOString() } })).status).toBe(400);
  });

  it('rejects an unknown theme key and a bad date', async () => {
    expect((await put({ enabled: true, themeKey: 'halloween' })).status).toBe(400);
    expect((await put({ enabled: true, startsAt: 'not-a-date' })).status).toBe(400);
    expect((await put({ startsAt: null })).status).toBe(400); // enabled is required
  });

  it('clears a date when sent null', async () => {
    await put({ enabled: true, endsAt: new Date(Date.now() + HOUR).toISOString() });
    const res = await put({ enabled: true, endsAt: null });
    expect(res.body.theme.endsAt).toBeNull();
  });

  it('refuses customers and anonymous callers (never a 200)', async () => {
    const shopper = await login('festshopper@example.com', 'customer');
    expect((await put({ enabled: true }, shopper)).status).toBe(403);
    expect((await shopper.a.get(`${BASE}/festival-theme/admin`)).status).toBe(403);
    const anon = await request(app).get(`${BASE}/festival-theme/admin`);
    expect(anon.status).toBe(401);
    expect(await FestivalTheme.countDocuments({ enabled: true })).toBe(0);
  });

  it('exposes events.blackFriday on the public read', async () => {
    expect((await getActive()).body.events).toEqual({ blackFriday: { active: false, key: null, startsAt: null, endsAt: null } });

    const startsAt = new Date(Date.now() - HOUR).toISOString();
    const endsAt = new Date(Date.now() + HOUR).toISOString();
    expect((await put({ enabled: true, themeKey: 'blackfriday', startsAt, endsAt })).status).toBe(200);
    const res = await getActive();
    expect(res.body.theme).toMatchObject({ themeKey: 'blackfriday', live: true });
    expect(res.body.events).toEqual({ blackFriday: { active: true, key: 'blackfriday', startsAt, endsAt } });
    expect(await isBlackFridayActive()).toBe(true);
  });

  it('Black Friday is off for the server when Diwali is the theme, or the switch is off', async () => {
    await put({ enabled: true, themeKey: 'diwali' });
    expect(await isBlackFridayActive()).toBe(false);
    expect((await getActive()).body.events.blackFriday.active).toBe(false);

    await put({ enabled: true, themeKey: 'blackfriday' });
    await new Promise((r) => setTimeout(r, 50));
    expect(await isBlackFridayActive()).toBe(true);

    await put({ enabled: false });
    await new Promise((r) => setTimeout(r, 50));
    expect(await isBlackFridayActive()).toBe(false);
    expect((await getActive()).body.events.blackFriday.active).toBe(false);
  });

  it('Christmas switches the sale event on for the server, and names it', async () => {
    await put({ enabled: true, themeKey: 'christmas' });
    await new Promise((r) => setTimeout(r, 50));
    expect(await isBlackFridayActive()).toBe(true);
    expect(await activeSaleEventKey()).toBe('christmas');
    expect((await getActive()).body.events.blackFriday).toMatchObject({ active: true, key: 'christmas' });

    await put({ enabled: true, themeKey: 'diwali' });
    await new Promise((r) => setTimeout(r, 50));
    expect(await isBlackFridayActive()).toBe(false);
    expect(await activeSaleEventKey()).toBeNull();
  });

  it('isBlackFridayActive answers false (never throws) when the read fails', async () => {
    jest.spyOn(cacheService, 'wrap').mockRejectedValueOnce(new Error('redis down'));
    await expect(isBlackFridayActive()).resolves.toBe(false);
    jest.spyOn(cacheService, 'wrap').mockRejectedValueOnce(new Error('redis down'));
    await expect(activeSaleEventKey()).resolves.toBeNull();
  });

  it('lets the admin read the current settings uncached', async () => {
    await put({ enabled: true });
    const res = await agent.get(`${BASE}/festival-theme/admin`);
    expect(res.status).toBe(200);
    expect(res.body.theme).toMatchObject({ enabled: true, themeKey: 'diwali', live: true });
  });
});
