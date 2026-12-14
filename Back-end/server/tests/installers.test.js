/**
 * Installer Finder — input normalisation (the edge cases a click-through misses:
 * swapped lat/lng, a non-Google "maps" link, a landline in the WhatsApp field),
 * the public list (active-only, filters, bounded keyset paging that neither skips
 * nor repeats), the detail 404s, staff-only writes, slug clashes, and the Redis
 * cache being purged by every write.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import Installer from '../models/Installer.js';
import cacheService from '../services/cacheService.js';
import {
  normalizeInstallerInput,
  normalizePhone,
  isGoogleMapsUrl,
  slugify,
  tagList,
  withLinks,
  InstallerInputError,
  INSTALLER_CACHE_TAG,
  MAX_PAGE,
} from '../services/installerService.js';
import { installerTags } from '../utils/nextTags.js';
import { demoInstallers, refuseInProduction } from '../scripts/seed-demo-installers.js';
import * as dbHandler from './db-handler.js';

const BASE = '/api/v1';

const VALID = {
  name: 'Test Fitters',
  address: '12 Test Road',
  city: 'Kochi',
  state: 'Kerala',
  pincode: '682016',
  lat: 9.98,
  lng: 76.3,
};

const errorsOf = (body, opts) => {
  try {
    normalizeInstallerInput(body, opts);
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(InstallerInputError);
    return err.errors;
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Pure
// ─────────────────────────────────────────────────────────────────────────────
describe('normalizeInstallerInput', () => {
  it('accepts a minimal valid installer', () => {
    expect(normalizeInstallerInput(VALID)).toMatchObject({ ...VALID, lat: 9.98, lng: 76.3 });
  });

  it('requires name, address, city, state, pincode and a location on create', () => {
    const errors = errorsOf({});
    expect(Object.keys(errors).sort()).toEqual(['address', 'city', 'location', 'name', 'pincode', 'state']);
  });

  it('only checks the sent fields on a partial update', () => {
    expect(normalizeInstallerInput({ phone: '98470 12345' }, { partial: true })).toEqual({ phone: '+919847012345' });
  });

  it('says so when latitude and longitude are swapped', () => {
    expect(errorsOf({ ...VALID, lat: 76.3, lng: 9.98 }).location).toMatch(/swapped/);
  });

  it('rejects a location outside India', () => {
    expect(errorsOf({ ...VALID, lat: 51.5, lng: -0.12 }).location).toMatch(/inside India/);
  });

  it('rejects a blank or non-numeric location rather than storing 0,0', () => {
    expect(errorsOf({ ...VALID, lat: '', lng: '' }).location).toBeTruthy();
    expect(errorsOf({ ...VALID, lat: 'abc', lng: 76 }).location).toBeTruthy();
  });

  it.each(['68201', '012345', '6820166', 'abcdef'])('rejects the pincode %s', (pincode) => {
    expect(errorsOf({ ...VALID, pincode }).pincode).toBeTruthy();
  });

  it('strips angle brackets from text (it is rendered on a public page)', () => {
    expect(normalizeInstallerInput({ ...VALID, name: '<b>Fitters</b>' }).name).toBe('bFitters/b');
  });

  it('dedupes and caps services / brands, from an array or a comma list', () => {
    expect(tagList('Wiring, wiring ,Lights,,')).toEqual(['Wiring', 'Lights']);
    expect(tagList(Array.from({ length: 50 }, (_, i) => `S${i}`))).toHaveLength(30);
  });

  it('keeps only https photos and caps them at 8', () => {
    expect(errorsOf({ ...VALID, photos: ['http://x.com/a.jpg'] }).photos).toBeTruthy();
    const many = Array.from({ length: 9 }, (_, i) => ({ url: `https://img.example.com/${i}.jpg` }));
    expect(errorsOf({ ...VALID, photos: many }).photos).toMatch(/At most 8/);
  });

  it('validates opening hours and orders them Monday→Sunday', () => {
    const out = normalizeInstallerInput({
      ...VALID,
      openingHours: [{ day: 'sunday', opens: '10:00', closes: '14:00' }, { day: 'Monday', opens: '09:30', closes: '19:00' }],
    });
    expect(out.openingHours.map((h) => h.day)).toEqual(['Monday', 'Sunday']);
    expect(errorsOf({ ...VALID, openingHours: [{ day: 'Monday', opens: '19:00', closes: '09:00' }] }).openingHours).toMatch(/after/);
    expect(errorsOf({ ...VALID, openingHours: [{ day: 'Funday', opens: '09:00', closes: '10:00' }] }).openingHours).toBeTruthy();
    expect(errorsOf({ ...VALID, openingHours: [{ day: 'Monday', opens: '9am', closes: '10:00' }] }).openingHours).toBeTruthy();
  });

  it('turns an slug override into a clean slug', () => {
    expect(normalizeInstallerInput({ ...VALID, slug: '  Kochi Fitters!! ' }).slug).toBe('kochi-fitters');
  });

  it('rejects a bad email', () => {
    expect(errorsOf({ ...VALID, email: 'not-an-email' }).email).toBeTruthy();
    expect(normalizeInstallerInput({ ...VALID, email: '' }).email).toBe('');
  });
});

describe('normalizePhone', () => {
  it.each([
    ['9847012345', '+919847012345'],
    ['+91 98470-12345', '+919847012345'],
    ['09847012345', '+919847012345'],
    ['0484 2345678', '04842345678'],
    ['', ''],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it('rejects junk and a landline in the WhatsApp field', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('0484 2345678', { mobileOnly: true })).toBeNull();
    expect(errorsOf({ ...VALID, whatsapp: '0484 2345678' }).whatsapp).toBeTruthy();
  });
});

describe('isGoogleMapsUrl', () => {
  it.each([
    'https://maps.app.goo.gl/abc123',
    'https://www.google.com/maps/place/Kochi',
    'https://www.google.co.in/maps/@9.98,76.3,15z',
    'https://maps.google.com/?q=9.98,76.3',
    'https://goo.gl/maps/abc',
  ])('accepts %s', (url) => expect(isGoogleMapsUrl(url)).toBe(true));

  it.each([
    'http://www.google.com/maps/place/Kochi',
    'https://evil.com/maps',
    'https://www.google.com.evil.com/maps',
    'https://www.google.com/search?q=x',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %s', (url) => expect(isGoogleMapsUrl(url)).toBe(false));
});

describe('links and tags', () => {
  it('builds a directions link from lat/lng, and falls back to a search link', () => {
    const out = withLinks({ lat: 9.98, lng: 76.3, googleMapsUrl: '' });
    expect(out.directionsUrl).toBe('https://www.google.com/maps/dir/?api=1&destination=9.98%2C76.3');
    expect(out.mapsUrl).toBe('https://www.google.com/maps/search/?api=1&query=9.98%2C76.3');
    expect(withLinks({ lat: 1, lng: 2, googleMapsUrl: 'https://maps.app.goo.gl/x' }).mapsUrl).toBe('https://maps.app.goo.gl/x');
  });

  it('emits revalidation tags the frontend allowlist accepts, once per slug', () => {
    expect(installerTags(['a', 'a', '', 'b'])).toEqual(['installer:list', 'installer:a', 'installer:b']);
  });

  it('slugify is url-safe', () => {
    expect(slugify('Śrī Fitters & Co. — Kochi')).toBe('sri-fitters-co-kochi');
  });
});

describe('demo seed', () => {
  it('is obviously fake, inside India and valid', () => {
    const rows = demoInstallers();
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      expect(row.isDemo).toBe(true);
      expect(row.name).toMatch(/^Demo installer/);
      expect(row.email).toMatch(/@example\.com$/);
      const { isDemo: _d, slug: _s, ...input } = row;
      expect(() => normalizeInstallerInput(input)).not.toThrow();
    }
    expect(new Set(rows.map((r) => r.slug)).size).toBe(rows.length);
  });

  it('refuses to run in production', () => {
    const prev = process.env.RAILWAY_ENVIRONMENT_NAME;
    process.env.RAILWAY_ENVIRONMENT_NAME = 'production';
    try {
      expect(() => refuseInProduction()).toThrow(/production/);
    } finally {
      if (prev === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
      else process.env.RAILWAY_ENVIRONMENT_NAME = prev;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// HTTP
// ─────────────────────────────────────────────────────────────────────────────
function extractCsrf(setCookie = []) {
  const xsrf = setCookie.find((c) => c.startsWith('XSRF-TOKEN='));
  return xsrf ? xsrf.split(';')[0].split('=')[1] : '';
}

describe('Installer API', () => {
  const password = 'SecurePass123!';

  beforeAll(async () => { await dbHandler.connect(); await Installer.init(); });
  afterEach(async () => {
    await dbHandler.clearDatabase();
    await cacheService.invalidatePattern(INSTALLER_CACHE_TAG);
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const loginAs = async (role, staff) => {
    const email = `${role}-${staff?.team ?? 'x'}-installers@example.com`;
    await User.create({ name: role, email, passwordHash: await bcrypt.hash(password, 4), role, ...(staff ? { staff } : {}) });
    const agent = request.agent(app);
    const res = await agent.post(`${BASE}/auth/login`).send({ email, password });
    const csrf = extractCsrf(res.headers['set-cookie']);
    return {
      get: (url) => agent.get(`${BASE}${url}`),
      post: (url, body) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
      put: (url, body) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
      del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
    };
  };

  const seed = (over = {}) => Installer.create({ ...VALID, slug: slugify(over.name || VALID.name), ...over });
  const pub = (url) => request(app).get(`${BASE}${url}`);

  it('lists only active installers, A→Z, with links and no internal fields', async () => {
    await seed({ name: 'Bravo Fitters' });
    await seed({ name: 'Alpha Fitters' });
    await seed({ name: 'Hidden Fitters', isActive: false });
    const res = await pub('/installers');
    expect(res.status).toBe(200);
    expect(res.body.items.map((i) => i.name)).toEqual(['Alpha Fitters', 'Bravo Fitters']);
    expect(res.body.items[0].directionsUrl).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\//);
    expect(res.body.items[0]).not.toHaveProperty('cityKey');
    expect(res.body.items[0]).not.toHaveProperty('isDemo');
    expect(res.body.nextCursor).toBeNull();
  });

  it('pages with a cursor without skipping or repeating, and caps the page size', async () => {
    const names = Array.from({ length: 7 }, (_, i) => `Fitter ${String.fromCharCode(65 + i)}`);
    for (const name of names) await seed({ name });
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await pub(`/installers?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...res.body.items.map((i) => i.name));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(seen).toEqual(names);
    expect(pages).toBe(3);
    expect(MAX_PAGE).toBe(500);
  });

  it('filters by state, city (any case) and pincode', async () => {
    await seed({ name: 'Kochi One' });
    await seed({ name: 'Blr One', city: 'Bengaluru', state: 'Karnataka', pincode: '560001', lat: 12.97, lng: 77.59 });
    expect((await pub('/installers?state=KERALA')).body.items.map((i) => i.name)).toEqual(['Kochi One']);
    expect((await pub('/installers?city=bengaluru')).body.items.map((i) => i.name)).toEqual(['Blr One']);
    expect((await pub('/installers?pincode=560001')).body.items.map((i) => i.name)).toEqual(['Blr One']);
    expect((await pub('/installers?pincode=56')).body.items).toEqual([]);
    expect((await pub('/installers?q=blr')).body.items.map((i) => i.name)).toEqual(['Blr One']);
  });

  it('treats a regex in the search box as text', async () => {
    await seed({ name: 'Kochi One' });
    expect((await pub('/installers?q=.*')).body.items).toEqual([]);
  });

  it('serves the detail page by slug, and 404s an inactive or unknown one', async () => {
    await seed({ name: 'Kochi One', phone: '+919847012345' });
    await seed({ name: 'Off One', isActive: false });
    const ok = await pub('/installers/kochi-one');
    expect(ok.status).toBe(200);
    expect(ok.body.installer).toMatchObject({ name: 'Kochi One', phone: '+919847012345' });
    expect((await pub('/installers/off-one')).status).toBe(404);
    expect((await pub('/installers/nope')).status).toBe(404);
  });

  it('lists the sitemap without noindex, inactive or demo installers', async () => {
    await seed({ name: 'Listed' });
    await seed({ name: 'No Index', seo: { noindex: true } });
    await seed({ name: 'Off', isActive: false });
    await seed({ name: 'Demo', isDemo: true });
    const res = await pub('/installers/sitemap');
    expect(res.body.installers.map((i) => i.slug)).toEqual(['listed']);
  });

  it('keeps staff routes closed to guests and customers', async () => {
    expect((await pub('/installers/admin')).status).toBe(401);
    const customer = await loginAs('customer');
    expect((await customer.get('/installers/admin')).status).toBe(403);
    expect((await customer.post('/installers/admin', VALID)).status).toBe(403);
    expect(await Installer.countDocuments()).toBe(0);
  });

  it('lets Operations staff add and edit installers, but not delete them', async () => {
    const ops = await loginAs('staff', { team: 'operations', active: true });
    const created = await ops.post('/installers/admin', VALID);
    expect(created.status).toBe(201);
    const id = created.body.installer._id;
    expect((await ops.get('/installers/admin')).status).toBe(200);
    expect((await ops.put(`/installers/admin/${id}`, { city: 'Thrissur' })).status).toBe(200);
    expect((await ops.del(`/installers/admin/${id}`)).status).toBe(403);
    expect(await Installer.countDocuments()).toBe(1);
  });

  it('keeps other teams and former Operations staff out', async () => {
    const marketing = await loginAs('staff', { team: 'marketing', active: true });
    expect((await marketing.get('/installers/admin')).status).toBe(403);
    expect((await marketing.post('/installers/admin', VALID)).status).toBe(403);
    const former = await loginAs('staff', { team: 'operations', active: false });
    expect((await former.post('/installers/admin', VALID)).status).toBe(403);
    expect(await Installer.countDocuments()).toBe(0);
  });

  it('lets an admin create, edit and delete — and every write purges the cached list', async () => {
    const admin = await loginAs('admin');

    // Warm the cache with an empty list.
    expect((await pub('/installers')).body.items).toEqual([]);

    const created = await admin.post('/installers/admin', { ...VALID, services: 'Wiring, Lights' });
    expect(created.status).toBe(201);
    expect(created.body.installer).toMatchObject({ slug: 'test-fitters-kochi', services: ['Wiring', 'Lights'] });
    const id = created.body.installer._id;

    // The write purged the cache: the public list shows it at once.
    await new Promise((r) => setTimeout(r, 50));
    expect((await pub('/installers')).body.items.map((i) => i.name)).toEqual(['Test Fitters']);

    const edited = await admin.put(`/installers/admin/${id}`, { city: 'Thrissur', name: 'Test Fitters 2' });
    expect(edited.status).toBe(200);
    expect(edited.body.installer.cityKey).toBe('thrissur');
    await new Promise((r) => setTimeout(r, 50));
    expect((await pub('/installers?city=thrissur')).body.items.map((i) => i.name)).toEqual(['Test Fitters 2']);

    const deleted = await admin.del(`/installers/admin/${id}`);
    expect(deleted.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect((await pub('/installers')).body.items).toEqual([]);
  });

  it('returns field errors and refuses a slug another installer uses', async () => {
    const admin = await loginAs('admin');
    const bad = await admin.post('/installers/admin', { ...VALID, lat: 76.3, lng: 9.98 });
    expect(bad.status).toBe(400);
    expect(bad.body.errors.location).toMatch(/swapped/);

    await seed({ name: 'Taken', slug: 'taken' });
    const clash = await admin.post('/installers/admin', { ...VALID, slug: 'taken' });
    expect(clash.status).toBe(400);
    expect(clash.body.errors.slug).toMatch(/already uses/);

    const other = await seed({ name: 'Other', slug: 'other' });
    const renameClash = await admin.put(`/installers/admin/${other._id}`, { slug: 'taken' });
    expect(renameClash.status).toBe(400);
  });

  it('404s an edit or delete of an unknown or malformed id', async () => {
    const admin = await loginAs('admin');
    expect((await admin.put('/installers/admin/64b000000000000000000000', { name: 'X' })).status).toBe(404);
    expect((await admin.put('/installers/admin/not-an-id', { name: 'X' })).status).toBe(404);
    expect((await admin.del('/installers/admin/64b000000000000000000000')).status).toBe(404);
  });

  it('hides demo installers from the public list in production', async () => {
    await seed({ name: 'Real One' });
    await seed({ name: 'Demo One', isDemo: true });
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await cacheService.invalidatePattern(INSTALLER_CACHE_TAG);
      const { listPublic } = await import('../services/installerService.js');
      expect((await listPublic({})).items.map((i) => i.name)).toEqual(['Real One']);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
