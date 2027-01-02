/**
 * Department Google accounts (routes/googleConnections.js). What must hold:
 *   - only admins manage them; no answer, log line or audit row ever holds a pass;
 *   - who may use one follows the person's CURRENT team, the block list, the switch and their last day;
 *   - a connect works once, for the admin who started it, for the right account and permission only;
 *   - a disconnect wins over anything still under way;
 *   - a pass Google refuses shows as broken and tells the admins once; Google being down does neither.
 * Google is a stand-in here: nothing leaves the machine.
 */
import { jest } from '@jest/globals';
import crypto from 'crypto';

const web = [];
const push = { pushConfigured: () => false, publicKey: () => null, sendToUsers: async (to, message) => { web.push({ to: to.map((r) => String(r.userId)), ...message }); return to.length; } };
jest.unstable_mockModule('../services/pushService.js', () => ({ ...push, cleanSubscription: (x) => x, subscribe: async () => ({}), unsubscribe: async () => ({}), sendTest: async () => ({ sent: 0 }), default: push }));

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: GoogleConnection } = await import('../models/GoogleConnection.js');
const { default: StaffDeparture } = await import('../models/StaffDeparture.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { forgetLeftStaff } = await import('../services/chatAdminAccess.js');
const { forgetTokens, tokenFor, tokenForUser } = await import('../services/googleConnections/tokens.js');
const { checkGoogleConnections } = await import('../services/googleConnections/health.js');
const { isEncrypted } = await import('../utils/fieldEncryption.js');
const { helpers, dayFrom } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const BASE = '/api/v1/google-connections';
const SALES = 'calendar:sales@autobacsindia.com';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned';
const PASS = 'test-lasting-pass';
const ENV = { GOOGLE_WORKSPACE_CLIENT_ID: 'test-client', GOOGLE_WORKSPACE_CLIENT_SECRET: 'test-only', FRONTEND_URL: 'https://shop.test', FIELD_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
const before = { fetch: global.fetch, env: Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]])) };

/** What Google answers. Each test changes what it needs. */
let google;
const calls = [];
const idToken = (over = {}) => `x.${Buffer.from(JSON.stringify({ aud: 'test-client', email: 'sales@autobacsindia.com', email_verified: true, hd: 'autobacsindia.com', ...over })).toString('base64url')}.x`;
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const fakeGoogle = async (url, init) => {
  const fields = Object.fromEntries(new URLSearchParams(init?.body));
  calls.push({ url: String(url), ...fields });
  if (String(url).endsWith('/revoke')) return reply(google.revoke ?? 200, {});
  if (fields.grant_type === 'authorization_code') { await google.during?.(); return reply(200, { access_token: 'a', expires_in: 3600, refresh_token: PASS, scope: `openid ${SCOPE}`, id_token: idToken(), ...google.exchange }); }
  if (google.down) throw new Error('network');
  return google.refresh ? reply(...google.refresh) : reply(200, { access_token: `short-${calls.length}`, expires_in: 3600 });
};

const setSwitch = async (enabled) => {
  await FeatureFlag.updateOne({ app: 'team-panel', key: 'google-services' }, { $set: { enabled } }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel'));
};
const add = (who, over = {}) => h.call(who, 'post', BASE, { account: 'sales@autobacsindia.com', service: 'calendar', teams: ['sales'], ...over });
const start = async (who, id = SALES) => new URL((await h.call(who, 'post', `${BASE}/${id}/connect`, {})).body.url).searchParams;
const finish = (who, state, code = 'one-time-code') => h.call(who, 'post', `${BASE}/finish`, { state, code });
const connect = async (who) => { await add(who); return finish(who, (await start(who)).get('state')); };
const patch = async (who, body) => h.call(who, 'patch', `${BASE}/${SALES}`, { rev: (await GoogleConnection.findById(SALES)).rev, ...body });
const mine = async (who) => (await h.call(who, 'get', `${BASE}/mine`)).body.connections;

jest.setTimeout(120000);
beforeAll(async () => { Object.assign(process.env, ENV); await dbHandler.connect(); });
beforeEach(async () => {
  google = {}; calls.length = 0; web.length = 0; global.fetch = fakeGoogle;
  forgetTokens(); forgetLeftStaff(); await setSwitch(true);
});
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  global.fetch = before.fetch;
  for (const [k, v] of Object.entries(before.env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  cronService.stopAll?.(); adaptiveThrottlingService.stop?.();
  await dbHandler.closeDatabase();
});

describe('who manages them', () => {
  it('admins only; everyone else is refused on every address', async () => {
    const admin = await h.admin();
    await add(admin);
    const others = [await h.head(), await h.seller(), await h.member('hr'), await h.member('developer'), await h.customer()];
    for (const who of others) {
      for (const [method, path] of [['get', ''], ['post', ''], ['post', '/finish'], ['patch', `/${SALES}`], ['post', `/${SALES}/connect`], ['post', `/${SALES}/disconnect`], ['delete', `/${SALES}`]]) {
        expect((await h.call(who, method, `${BASE}${path}`, method === 'get' ? undefined : {})).status).toBe(403);
      }
    }
    expect((await h.call(null, 'get', BASE)).status).toBe(401);
    expect((await h.call(null, 'get', `${BASE}/mine`)).status).toBe(401);
    expect((await h.call(others[4], 'get', `${BASE}/mine`)).status).toBe(403);
  });

  it('takes company addresses only, and each one once', async () => {
    const admin = await h.admin();
    for (const account of ['sales@gmail.com', 'a@b@autobacsindia.com', 'sales@autobacsindia.com.evil.test', '', { $gt: '' }]) expect((await add(admin, { account })).status).toBe(400);
    expect((await add(admin, { service: 'gmail' })).status).toBe(400);
    expect((await add(admin, { teams: ['nobody'] })).status).toBe(400);
    expect((await add(admin, { account: ' Sales@AutobacsIndia.com ' })).body.connection.account).toBe('sales@autobacsindia.com');
    expect((await add(admin)).status).toBe(409);
  });
});

describe('who may use one', () => {
  it('each team sees its own account only', async () => {
    const admin = await h.admin();
    const teams = ['sales', 'procurement', 'accounts', 'marketing', 'operations', 'developer', 'hr'];
    for (const t of teams) expect((await add(admin, { account: `${t}@autobacsindia.com`, teams: [t] })).status).toBe(201);
    for (const t of teams) expect((await mine(await h.member(t))).map((c) => c.account)).toEqual([`${t}@autobacsindia.com`]);
    expect(await mine(admin)).toHaveLength(teams.length);
  });

  it('follows a move, a removal, the block list, the switch and the last day at once', async () => {
    const admin = await h.admin();
    await connect(admin);
    const [one, two, hr] = [await h.seller(), await h.seller(), await h.member('hr')];
    expect(await mine(one)).toHaveLength(1);
    expect(await mine(two)).toHaveLength(1);
    await expect(tokenForUser(hr.user, SALES)).rejects.toMatchObject({ statusCode: 404 });

    expect((await patch(admin, { deny: [one.id], allow: [hr.id] })).status).toBe(200);
    expect(await mine(one)).toEqual([]);
    expect(await mine(hr)).toHaveLength(1);
    await expect(tokenForUser(hr.user, SALES)).resolves.toMatch(/^short-/);

    await setSwitch(false);
    expect(await mine(two)).toEqual([]);
    expect(await mine(admin)).toHaveLength(1);
    await setSwitch(true);

    await User.updateOne({ _id: two.id }, { 'staff.team': 'accounts' });
    expect(await mine(two)).toEqual([]);

    await StaffDeparture.collection.insertOne({ user: hr.user._id, active: true, lastDay: dayFrom(-1), createdAt: new Date() });
    forgetLeftStaff();
    expect(await mine(hr)).toEqual([]);
  });

  it('refuses a stale edit, a shopper, and someone both added and blocked', async () => {
    const admin = await h.admin();
    await add(admin);
    const [seller, shopper] = [await h.seller(), await h.customer()];
    expect((await patch(admin, { allow: [shopper.id] })).status).toBe(400);
    expect((await patch(admin, { allow: [seller.id], deny: [seller.id] })).status).toBe(400);
    expect((await patch(admin, { teams: ['hr'] })).status).toBe(200);
    expect((await patch(admin, { rev: 0, teams: ['sales'] })).status).toBe(409);
    expect((await GoogleConnection.findById(SALES)).teams).toEqual(['hr']);
  });
});

describe('connecting', () => {
  it('asks for the calendar only, and keeps the pass encrypted and out of every answer and log', async () => {
    const admin = await h.admin();
    await add(admin);
    const q = await start(admin);
    expect(q.get('scope')).toBe(`openid email ${SCOPE}`);
    expect(q.has('include_granted_scopes')).toBe(false);
    expect(q.get('redirect_uri')).toBe('https://shop.test/admin/google-accounts/return');
    const res = await finish(admin, q.get('state'));
    expect(res.body.connection).toMatchObject({ status: 'connected', account: 'sales@autobacsindia.com' });
    expect(crypto.createHash('sha256').update(calls[0].code_verifier).digest('base64url')).toBe(q.get('code_challenge'));

    const saved = await GoogleConnection.findById(SALES).select('+token').lean();
    expect(isEncrypted(saved.token)).toBe(true);
    const list = await h.call(admin, 'get', BASE);
    for (const text of [res.text, list.text, JSON.stringify(saved), JSON.stringify(await AuditLog.find().lean())]) expect(text).not.toContain(PASS);
    expect(list.text).not.toMatch(/token|pending|enc:v1/);
    // The audit log really has both steps (its writes fail silently).
    expect((await AuditLog.find({ resource: 'GoogleConnection', resourceId: SALES }).lean()).map((r) => r.action).sort()).toEqual(['CREATE', 'UPDATE']);
  });

  it('works once, and only for the admin who started it', async () => {
    const [admin, other] = [await h.admin(), await h.admin()];
    await add(admin);
    const state = (await start(admin)).get('state');
    expect((await finish(other, state)).status).toBe(409);
    expect((await finish(admin, `${state}x`)).status).toBe(409);
    const both = await Promise.all([finish(admin, state), finish(admin, state)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(calls.filter((c) => c.grant_type === 'authorization_code')).toHaveLength(1);
  });

  it('refuses a link that is too old', async () => {
    const admin = await h.admin();
    await add(admin);
    const state = (await start(admin)).get('state');
    await GoogleConnection.updateOne({ _id: SALES }, { 'pending.until': new Date(Date.now() - 1) });
    expect((await finish(admin, state)).status).toBe(409);
    expect(calls).toEqual([]);
  });

  it.each([
    ['another account', { id_token: idToken({ email: 'hr@autobacsindia.com' }) }],
    ['an account outside the company', { id_token: idToken({ hd: undefined }) }],
    ['an answer meant for another app', { id_token: idToken({ aud: 'other' }) }],
    ['the permission left unticked', { scope: 'openid email' }],
    ['no lasting permission', { refresh_token: undefined }],
  ])('refuses %s', async (_, exchange) => {
    const admin = await h.admin();
    await add(admin);
    google.exchange = exchange;
    expect((await finish(admin, (await start(admin)).get('state'))).status).toBeGreaterThanOrEqual(400);
    expect(await GoogleConnection.findById(SALES).select('+token').lean()).toMatchObject({ status: 'off', token: null });
  });

  it('choosing the wrong account never cancels that account\'s own working connection', async () => {
    const admin = await h.admin();
    await connect(admin);
    await add(admin, { account: 'hr@autobacsindia.com', teams: ['hr'] });
    expect((await finish(admin, (await start(admin, 'calendar:hr@autobacsindia.com')).get('state'))).status).toBe(409);
    expect(calls.some((c) => c.url.endsWith('/revoke'))).toBe(false);
  });

  it('says so when the server has no Google settings', async () => {
    const admin = await h.admin();
    await add(admin);
    delete process.env.GOOGLE_WORKSPACE_CLIENT_ID;
    try {
      expect((await h.call(admin, 'get', BASE)).body.ready).toBe(false);
      expect((await h.call(admin, 'post', `${BASE}/${SALES}/connect`, {})).status).toBe(503);
    } finally { process.env.GOOGLE_WORKSPACE_CLIENT_ID = ENV.GOOGLE_WORKSPACE_CLIENT_ID; }
  });
});

describe('disconnecting', () => {
  it('stops the next call at once, also when Google cannot be told', async () => {
    const admin = await h.admin();
    await connect(admin);
    await tokenFor(SALES);
    google.revoke = 500;
    expect((await h.call(admin, 'delete', `${BASE}/${SALES}`)).status).toBe(409);
    const res = await h.call(admin, 'post', `${BASE}/${SALES}/disconnect`, {});
    expect(res.body).toMatchObject({ cancelledAtGoogle: false, connection: { status: 'off' } });
    await expect(tokenFor(SALES)).rejects.toMatchObject({ statusCode: 409 });
    expect((await GoogleConnection.findById(SALES).select('+token')).token).toBeNull();
    expect((await h.call(admin, 'delete', `${BASE}/${SALES}`)).status).toBe(200);
  });

  it('wins over a connect that is still under way', async () => {
    const admin = await h.admin();
    await add(admin);
    const state = (await start(admin)).get('state');
    google.during = () => h.call(admin, 'post', `${BASE}/${SALES}/disconnect`, {});
    expect((await finish(admin, state)).status).toBe(409);
    expect((await GoogleConnection.findById(SALES)).status).toBe('off');
  });
});

describe('when Google says no', () => {
  it('a refused pass shows as broken and tells every admin once', async () => {
    const [admin, other] = [await h.admin(), await h.admin()];
    const seller = await h.seller();
    await connect(admin);
    google.refresh = [400, { error: 'invalid_grant' }];
    expect(await checkGoogleConnections()).toEqual({ ok: 0, failed: 1 });
    expect(await checkGoogleConnections()).toEqual({ ok: 0, failed: 0 });
    expect(web).toHaveLength(1);
    expect(web[0].to.sort()).toEqual([admin.id, other.id].sort());
    expect(await mine(seller)).toMatchObject([{ connected: false }]);
    // Connecting again mends it.
    google.refresh = null;
    expect((await finish(admin, (await start(admin)).get('state'))).status).toBe(200);
    await expect(tokenFor(SALES)).resolves.toBeTruthy();
  });

  it.each([['Google is down', { down: true }], ['our own settings are wrong', { refresh: [401, { error: 'invalid_client' }] }]])('%s: still connected, and reported after a day', async (_, state) => {
    await connect(await h.admin());
    Object.assign(google, state);
    await checkGoogleConnections();
    expect((await GoogleConnection.findById(SALES)).status).toBe('connected');
    expect(web).toHaveLength(0);
    await checkGoogleConnections(Date.now() + 25 * 3600_000);
    await checkGoogleConnections(Date.now() + 25 * 3600_000);
    expect(web).toHaveLength(1);
  });

  it('asks Google once while a token is still good', async () => {
    await connect(await h.admin());
    const first = await tokenFor(SALES);
    expect(await tokenFor(SALES)).toBe(first);
    expect(calls.filter((c) => c.grant_type === 'refresh_token')).toHaveLength(1);
  });
});
