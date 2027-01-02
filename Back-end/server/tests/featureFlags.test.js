/**
 * Feature switches (routes/features.js, services/featureFlagService.js).
 *
 * Invariants:
 *   - only the active Developer head may CHANGE a switch; admin may VIEW only; every
 *     other role is refused with 403, no session with 401 — never 200;
 *   - an app's read sees a change straight away (the cache is purged on write);
 *   - staff apps' switches need a staff session, public apps' do not;
 *   - a risky switch needs its label typed to turn off;
 *   - with the database down, apps get the coded defaults, not an error;
 *   - no money / access path is ever listed as a switch;
 *   - every change is audited and pushed to open staff-panel tabs.
 */
import { jest } from '@jest/globals';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import User from '../models/User.js';
import FeatureFlag from '../models/FeatureFlag.js';
import AuditLog from '../models/AuditLog.js';
import cacheService from '../services/cacheService.js';
import { onChatEvent } from '../services/chatEvents.js';
import * as dbHandler from './db-handler.js';
import {
  FEATURE_APPS, FEATURE_FLAGS, FORBIDDEN_FLAG_WORDS, defaultFlagsFor, featureCacheKey,
} from '../config/featureFlags.js';
import { getAppFlags } from '../services/featureFlagService.js';
import featureFlagRepository from '../repositories/featureFlagRepository.js';
import { buildIndexes } from '../scripts/create-feature-flag-indexes.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

let csrfPair, csrfToken;
const withCsrf = (r) => r.set('Cookie', csrfPair).set('x-xsrf-token', csrfToken);
const bearer = (r, token) => (token ? r.set('Authorization', `Bearer ${token}`) : r);

let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `ff${n}@autobacs.test`;
  const user = await User.create({
    name: `Person ${n}`, email, role, phone: '9000000000', passwordHash: await bcrypt.hash(PASSWORD, 4),
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { user, token: cookie.split(';')[0].slice('accessToken='.length) };
}
const devHead = () => login('staff', { team: 'developer', isHead: true });

const patch = (appKey, key, body, token) =>
  bearer(withCsrf(request(app).patch(`${BASE}/features/manage/${appKey}/${key}`)), token).send(body);
const read = (appKey, token) => bearer(request(app).get(`${BASE}/features/${appKey}`), token);

beforeAll(async () => {
  await dbHandler.connect();
  await FeatureFlag.syncIndexes();
  const seed = await request(app).get(`${BASE}/csrf-token`);
  csrfPair = (seed.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN=')).split(';')[0];
  csrfToken = csrfPair.split('=')[1];
});
afterEach(async () => {
  jest.restoreAllMocks();
  await dbHandler.clearDatabase();
  for (const a of Object.keys(FEATURE_APPS)) await cacheService.delete(featureCacheKey(a));
});
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

describe('the switch list', () => {
  test('no money or access path is switchable', () => {
    for (const [appKey, defs] of Object.entries(FEATURE_FLAGS)) {
      for (const d of defs) {
        const parts = d.key.split('-');
        for (const word of FORBIDDEN_FLAG_WORDS) {
          expect({ app: appKey, key: d.key, hit: parts.includes(word) }).toEqual({ app: appKey, key: d.key, hit: false });
        }
      }
    }
  });

  test('every app is listed, keys are unique; all default on except the few that wait for a go-ahead', () => {
    // The unfinished 3D garage; price drop alerts, the live visitor count, customer behaviour and the company calendar until the owner says go.
    const startOff = ['customer-app:garage-3d', 'customer-app:price-drop-alerts', 'storefront:live-visitors', 'storefront:customer-behaviour', 'storefront:ships-from', 'storefront:advance-booking', 'team-panel:company-calendar', 'team-panel:google-services', 'team-panel:installer-journey', 'team-panel:installer-customer-messages', 'team-panel:life-cycle', 'rv-team:company-calendar'];
    expect(Object.keys(FEATURE_FLAGS).sort()).toEqual(Object.keys(FEATURE_APPS).sort());
    for (const [appKey, defs] of Object.entries(FEATURE_FLAGS)) {
      const keys = defs.map((d) => d.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const d of defs) expect({ appKey, key: d.key, on: d.defaultEnabled }).toEqual({ appKey, key: d.key, on: !startOff.includes(`${appKey}:${d.key}`) });
    }
  });

  test('clock-in is risky', () => {
    expect(FEATURE_FLAGS['rv-team'].find((d) => d.key === 'clock-in').risky).toBe(true);
  });

  // Regression 2026-12-21: the customer app had a "Showroom" switch beside "Garage (3D car)",
  // but the showroom screen IS the 3D garage — flipping it did nothing. One screen, one switch.
  test('the customer app has one switch for the 3D garage, none for "showroom"', () => {
    const keys = FEATURE_FLAGS['customer-app'].map((d) => d.key);
    expect(keys).toContain('garage-3d');
    expect(keys).not.toContain('showroom');
  });
});

describe('who may change and view switches', () => {
  test('no session → 401 on view and change', async () => {
    expect((await request(app).get(`${BASE}/features/manage`)).status).toBe(401);
    expect((await patch('customer-app', 'garage-3d', { enabled: false })).status).toBe(401);
  });

  test.each([
    ['a developer who is not head', 'staff', { team: 'developer' }],
    ['the head of another team', 'staff', { team: 'sales', isHead: true }],
    ['an HR member', 'staff', { team: 'hr' }],
    ['a customer', 'customer', null],
    ['an inactive developer head', 'staff', { team: 'developer', isHead: true, active: false }],
  ])('%s → 403 on view and change, nothing saved', async (_label, role, staff) => {
    const { token } = await login(role, staff);
    expect((await bearer(request(app).get(`${BASE}/features/manage`), token)).status).toBe(403);
    expect((await patch('customer-app', 'garage-3d', { enabled: false }, token)).status).toBe(403);
    expect(await FeatureFlag.countDocuments()).toBe(0);
  });

  test('an admin can view but not change', async () => {
    const { token } = await login('admin');
    const view = await bearer(request(app).get(`${BASE}/features/manage`), token);
    expect(view.status).toBe(200);
    expect(view.body.apps.map((a) => a.app)).toEqual(Object.keys(FEATURE_APPS));
    expect((await patch('customer-app', 'garage-3d', { enabled: false }, token)).status).toBe(403);
    expect(await FeatureFlag.countDocuments()).toBe(0);
  });

  test('the Developer head can view and change', async () => {
    const { token, user } = await devHead();
    const view = await bearer(request(app).get(`${BASE}/features/manage`), token);
    expect(view.status).toBe(200);
    const res = await patch('customer-app', 'garage-3d', { enabled: true }, token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ app: 'customer-app', key: 'garage-3d', enabled: true, changed: true });

    const after = await bearer(request(app).get(`${BASE}/features/manage`), token);
    const garage = after.body.apps.find((a) => a.app === 'customer-app').flags.find((f) => f.key === 'garage-3d');
    expect(garage).toMatchObject({ enabled: true, defaultEnabled: false, updatedBy: user.name });
  });
});

describe('changing a switch', () => {
  test('the app sees the change at once — the cache is purged on write', async () => {
    const { token } = await devHead();
    const first = await read('customer-app');
    expect(first.body.flags['garage-3d']).toBe(false);
    expect(await cacheService.get(featureCacheKey('customer-app'))).toBeTruthy(); // now cached

    await patch('customer-app', 'garage-3d', { enabled: true }, token);
    const second = await read('customer-app');
    expect(second.body.flags['garage-3d']).toBe(true);
    expect(second.body.version).toBeGreaterThan(0);

    await patch('customer-app', 'garage-3d', { enabled: false }, token);
    expect((await read('customer-app')).body.flags['garage-3d']).toBe(false);
  });

  test('the write deletes the cached answer before refilling it', async () => {
    const { token } = await devHead();
    await read('storefront');
    const del = jest.spyOn(cacheService, 'delete');
    await patch('storefront', 'blog', { enabled: false }, token);
    expect(del).toHaveBeenCalledWith(featureCacheKey('storefront'));
  });

  test('every change is audited with from → to', async () => {
    const { token } = await devHead();
    await patch('storefront', 'blog', { enabled: false }, token);
    let row;
    for (let i = 0; i < 40 && !row; i += 1) {
      row = await AuditLog.findOne({ resource: 'FeatureFlag' }).lean();
      if (!row) await new Promise((r) => setTimeout(r, 25));
    }
    expect(row).toMatchObject({ action: 'UPDATE', resourceId: 'storefront:blog' });
    expect(row.details).toMatchObject({ from: true, to: false });
  });

  test('open staff-panel tabs get a live event', async () => {
    const { token } = await devHead();
    const seen = [];
    const off = onChatEvent((e) => seen.push(e));
    await patch('team-panel', 'sprocket', { enabled: false }, token);
    for (let i = 0; i < 40 && !seen.some((e) => e.type === 'features'); i += 1) await new Promise((r) => setTimeout(r, 25));
    off();
    expect(seen.find((e) => e.type === 'features')).toMatchObject({ app: 'team-panel' });
  });

  test('a risky switch needs its label typed to turn off', async () => {
    const { token } = await devHead();
    expect((await patch('rv-team', 'clock-in', { enabled: false }, token)).status).toBe(400);
    expect((await patch('rv-team', 'clock-in', { enabled: false, confirm: 'yes' }, token)).status).toBe(400);
    expect(await FeatureFlag.countDocuments()).toBe(0);
    const ok = await patch('rv-team', 'clock-in', { enabled: false, confirm: '  clock-in (FACE check) ' }, token);
    expect(ok.status).toBe(200);
    // Turning it back ON needs no confirm.
    expect((await patch('rv-team', 'clock-in', { enabled: true }, token)).status).toBe(200);
  });

  test('unknown app or switch → 404; a non-boolean → 400', async () => {
    const { token } = await devHead();
    expect((await patch('nope', 'garage-3d', { enabled: false }, token)).status).toBe(404);
    expect((await patch('customer-app', 'checkout', { enabled: false }, token)).status).toBe(404);
    expect((await patch('customer-app', 'garage-3d', { enabled: 'false' }, token)).status).toBe(400);
    expect(await FeatureFlag.countDocuments()).toBe(0);
  });

  test('setting the same value twice keeps one row', async () => {
    const { token } = await devHead();
    await patch('storefront', 'blog', { enabled: false }, token);
    const again = await patch('storefront', 'blog', { enabled: false }, token);
    expect(again.body.changed).toBe(false);
    expect(await FeatureFlag.countDocuments({ app: 'storefront', key: 'blog' })).toBe(1);
  });
});

describe('reading switches', () => {
  test('a public app reads without a session, with no-store', async () => {
    const res = await read('storefront');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.flags).toEqual(defaultFlagsFor('storefront'));
    expect(res.body.version).toBe(0);
  });

  test('a staff app needs a staff session', async () => {
    expect((await read('rv-team')).status).toBe(401);
    const customer = await login('customer');
    expect((await read('rv-team', customer.token)).status).toBe(403);
    const staff = await login('staff', { team: 'sales' });
    const res = await read('rv-team', staff.token);
    expect(res.status).toBe(200);
    expect(res.body.flags['clock-in']).toBe(true);
  });

  test('an unknown app → 404', async () => {
    expect((await read('nope')).status).toBe(404);
  });

  test('a stored row for a switch no longer listed is ignored', async () => {
    await FeatureFlag.create({ app: 'storefront', key: 'removed-feature', enabled: false });
    const res = await read('storefront');
    expect(res.body.flags).toEqual(defaultFlagsFor('storefront'));
  });

  test('with the database down, the coded defaults are served (not cached)', async () => {
    jest.spyOn(featureFlagRepository, 'find').mockImplementation(() => { throw new Error('db down'); });
    const out = await getAppFlags('customer-app');
    expect(out).toMatchObject({ flags: defaultFlagsFor('customer-app'), version: 0, degraded: true });
    expect(await cacheService.get(featureCacheKey('customer-app'))).toBeNull();
    const res = await read('customer-app');
    expect(res.status).toBe(200);
    expect(res.body.degraded).toBe(true);
  });
});

test('the index script builds the unique (app, key) index', async () => {
  const logs = [];
  const out = await buildIndexes({ apply: true, log: (l) => logs.push(l) });
  expect(out.map(([name]) => name)).toContain('app_1_key_1');
});
