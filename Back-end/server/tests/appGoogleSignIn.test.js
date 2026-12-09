/**
 * "Sign in with Google" for the staff phone app (owner decision 2026-12-07).
 *
 * What must hold:
 *   - it never creates an account: an unknown Google email goes back to the
 *     app with error=not_staff and NO user row appears
 *   - only staff get in: admin, active staff, or a login linked to an HR
 *     employee who has not left; a customer, a removed staff member, an exited
 *     employee and a company username account are all refused
 *   - an unverified Google email is refused
 *   - the one-time code works ONCE, only with the secret (verifier) the app
 *     started with, only for the same app, and a wrong guess burns it
 *   - a state is single-use; an unknown or replayed state sends nobody anywhere
 *   - cancelling at Google returns to the app with error=cancelled
 *   - no token ever appears in a link; the tokens come in the exchange body
 *   - the website's Google callback is untouched (a path `state` is not ours)
 *   - access removed between the callback and the exchange is honoured
 */
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.GOOGLE_CALLBACK_URL = 'https://api.test/api/v1/auth/google/callback';

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const {
  overrideAppGoogleSignIn, findStaffUser, startAppSignIn, finishAppCallback, exchangeAppCode, isAppState, AppSignInError,
} = await import('../services/auth/appGoogleSignIn.js');

const APP = { 'X-Client': 'autobacs-team' };
const START = '/api/v1/auth/google/app/start';
const CALLBACK = '/api/v1/auth/google/callback';
const EXCHANGE = '/api/v1/auth/google/app/exchange';
const BACK = 'autobacsteam://auth/google';
const CREATOR = new mongoose.Types.ObjectId();

const newVerifier = () => crypto.randomBytes(48).toString('base64url');
const challengeOf = (v) => crypto.createHash('sha256').update(v).digest('base64url');

/** What "Google" answers for the next callback. */
let google = { email: 'nobody@autobacs.test', emailVerified: true };
let restore;
let n = 0;

async function makeUser(role, extra = {}) {
  n += 1;
  const email = `g${n}@autobacs.test`;
  const user = await User.create({ name: `G ${n}`, email, role, phone: '9876543210', passwordHash: await bcrypt.hash('SecurePass123!', 4), ...extra });
  return { user, email, id: String(user._id) };
}

/** Step 1 → the `state` we sent to Google. */
async function start(verifier, client = 'autobacs-team') {
  const res = await request(server).get(START).query({ client, challenge: challengeOf(verifier) });
  expect(res.status).toBe(302);
  const url = new URL(res.headers.location);
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  return url.searchParams.get('state');
}
/** Step 2 → the link back into the app, parsed. */
async function callback(state, code = 'google-code') {
  const res = await request(server).get(CALLBACK).query({ state, ...(code ? { code } : {}) });
  return { res, back: res.headers.location ? new URL(res.headers.location) : null };
}
/** Steps 1+2 for `email` → { verifier, code }. */
async function reachCode(email, client = 'autobacs-team') {
  google = { email, emailVerified: true };
  const verifier = newVerifier();
  const { res, back } = await callback(await start(verifier, client));
  expect(res.status).toBe(302);
  return { verifier, code: back.searchParams.get('code'), back };
}
const exchange = (code, verifier, headers = APP) => request(server).post(EXCHANGE).set(headers).send({ code, verifier });

beforeAll(async () => {
  await dbHandler.connect();
  await Promise.all((await loadHrModels()).map((M) => M.init()));
  restore = overrideAppGoogleSignIn({ fetchProfile: async () => google });
});
afterAll(async () => {
  restore?.();
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
});

describe('who may sign in with Google', () => {
  test('admin, active staff and a linked employee: yes', async () => {
    const admin = await makeUser('admin');
    const staff = await makeUser('staff', { staff: { team: 'sales', active: true } });
    const emp = await makeUser('customer');
    await EmployeeProfile.create({ name: 'Emp', user: emp.id, employeeCode: 'G-1', status: 'onboarding', createdBy: CREATOR });
    for (const u of [admin, staff, emp]) {
      expect(String((await findStaffUser(u.email))?._id)).toBe(u.id);
      expect(String((await findStaffUser(u.email.toUpperCase()))?._id)).toBe(u.id);
    }
  });

  test('customer, removed staff, exited employee, company username account, unknown, junk: no', async () => {
    const customer = await makeUser('customer');
    const removed = await makeUser('customer', { staff: { team: 'sales', active: false } });
    const exited = await makeUser('customer');
    await EmployeeProfile.create({ name: 'Left', user: exited.id, employeeCode: 'G-2', status: 'exited', createdBy: CREATOR });
    const company = await makeUser('staff', { staff: { team: 'sales', active: true }, companyAccount: true, username: 'frontdesk' });
    for (const email of [customer.email, removed.email, exited.email, company.email, 'stranger@gmail.com', '', null, 'no-at-sign', 42]) {
      expect(await findStaffUser(email)).toBeNull();
    }
  });
});

describe('the full sign-in', () => {
  test('staff member: Google → back to the app with a code → tokens in the body, Bearer works', async () => {
    const u = await makeUser('staff', { staff: { team: 'sales', active: true } });
    const { verifier, code, back } = await reachCode(u.email);
    expect(`${back.protocol}//${back.host}${back.pathname}`).toBe(BACK);
    expect(code).toMatch(/^[a-f0-9]{64}$/);
    // Nothing but the one-time code travels in the link.
    expect([...back.searchParams.keys()]).toEqual(['code']);

    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(res.body.user.email).toBe(u.email);
    expect((res.headers['set-cookie'] || []).join(';')).not.toMatch(/accessToken|refreshToken/);

    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(u.email);
  });

  test('the Google email is matched without caring about capital letters', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email.toUpperCase());
    expect((await exchange(code, verifier)).status).toBe(200);
  });

  test('unknown Google email → error=not_staff, and NO account is created', async () => {
    google = { email: 'stranger@gmail.com', emailVerified: true };
    const { res, back } = await callback(await start(newVerifier()));
    expect(res.status).toBe(302);
    expect(back.href).toBe(`${BACK}?error=not_staff`);
    expect(await User.countDocuments({})).toBe(0);
  });

  test('a customer account → error=not_staff', async () => {
    const u = await makeUser('customer');
    google = { email: u.email, emailVerified: true };
    const { back } = await callback(await start(newVerifier()));
    expect(back.href).toBe(`${BACK}?error=not_staff`);
  });

  test('an unverified Google email → error=not_verified', async () => {
    const u = await makeUser('admin');
    google = { email: u.email, emailVerified: false };
    const { back } = await callback(await start(newVerifier()));
    expect(back.href).toBe(`${BACK}?error=not_verified`);
  });

  test('Google refuses or breaks → error=google_failed', async () => {
    const undo = overrideAppGoogleSignIn({ fetchProfile: async () => null });
    expect((await callback(await start(newVerifier()))).back.href).toBe(`${BACK}?error=google_failed`);
    undo();
    const undo2 = overrideAppGoogleSignIn({ fetchProfile: async () => { throw new Error('network'); } });
    expect((await callback(await start(newVerifier()))).back.href).toBe(`${BACK}?error=google_failed`);
    undo2();
  });

  test('cancelled at Google (no code) → error=cancelled', async () => {
    const { back } = await callback(await start(newVerifier()), null);
    expect(back.href).toBe(`${BACK}?error=cancelled`);
  });
});

describe('the one-time code', () => {
  test('works once: the second exchange is refused', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email);
    expect((await exchange(code, verifier)).status).toBe(200);
    const again = await exchange(code, verifier);
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('BAD_CODE');
    expect(again.body.accessToken).toBeUndefined();
  });

  test('a wrong secret is refused AND burns the code (the right one no longer works)', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email);
    const stolen = await exchange(code, newVerifier());
    expect(stolen.status).toBe(400);
    expect(stolen.body.accessToken).toBeUndefined();
    expect((await exchange(code, verifier)).status).toBe(400);
  });

  test('missing or junk code / secret → 400, never a session', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email);
    for (const [c, v] of [[undefined, verifier], ['abc', verifier], [{ $ne: '' }, verifier], [code, undefined], [code, 'short'], [code, { $gt: '' }]]) {
      const res = await exchange(c, v);
      expect(res.status).toBe(400);
      expect(res.body.accessToken).toBeUndefined();
    }
  });

  test('only an app that takes tokens in the body may exchange; the website cannot', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email);
    const web = await exchange(code, verifier, {});
    expect(web.status).toBe(400);
    expect(web.body.code).toBe('BAD_CLIENT');
    // The code was not spent by the refused website call.
    expect((await exchange(code, verifier)).status).toBe(200);
  });

  test('a different app cannot spend this app\'s code', async () => {
    const u = await makeUser('admin');
    const { verifier, code } = await reachCode(u.email);
    const other = await exchange(code, verifier, { 'X-Client': 'rv-chats' });
    expect(other.status).toBe(400);
    expect(other.body.accessToken).toBeUndefined();
  });

  // RV Chats uses the same staff-only sign-in, through its own link scheme.
  test.each([
    ['rv-chats', 'rvchats://auth/google'],
  ])('%s: staff sign in and come back to that app only', async (client, back) => {
    const u = await makeUser('staff', { staff: { team: 'sales', active: true } });
    const { verifier, code, back: link } = await reachCode(u.email, client);
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe(back);

    // Another staff app cannot spend it, and that wrong try burns the code.
    const { verifier: v2, code: c2 } = await reachCode(u.email, client);
    expect((await exchange(c2, v2, APP)).status).toBe(400);
    expect((await exchange(c2, v2, { 'X-Client': client })).status).toBe(400);

    const ok = await exchange(code, verifier, { 'X-Client': client });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.body.refreshToken).toBeTruthy();
    // Tokens travel in the body only: no sign-in cookie is set for an app.
    expect((ok.headers['set-cookie'] || []).filter((c) => /token/i.test(c) && !/^XSRF-TOKEN=/.test(c))).toEqual([]);
    expect(String(ok.body.user.id)).toBe(u.id);
  });

  test.each(['rv-chats'])('%s: a customer is refused and no account is created', async (client) => {
    google = { email: 'stranger@gmail.com', emailVerified: true };
    const { back } = await callback(await start(newVerifier(), client));
    expect(back.searchParams.get('error')).toBe('not_staff');
    expect(back.searchParams.get('code')).toBeNull();
    expect(await User.countDocuments({})).toBe(0);
  });

  test('access removed between the callback and the exchange → 403, no session', async () => {
    const u = await makeUser('staff', { staff: { team: 'sales', active: true } });
    const { verifier, code } = await reachCode(u.email);
    await User.updateOne({ _id: u.id }, { $set: { role: 'customer', 'staff.active': false } });
    const res = await exchange(code, verifier);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('NOT_STAFF');
    expect(res.body.accessToken).toBeUndefined();
  });
});

describe('the state', () => {
  test('single use: replaying the callback sends nobody anywhere', async () => {
    const u = await makeUser('admin');
    google = { email: u.email, emailVerified: true };
    const state = await start(newVerifier());
    expect((await callback(state)).res.status).toBe(302);
    const replay = await callback(state);
    expect(replay.res.status).toBe(400);
    expect(replay.res.headers.location).toBeUndefined();
  });

  test('unknown, malformed or made-up app states → 400, no redirect', async () => {
    for (const state of ['app.', 'app.zz', `app.${'a'.repeat(64)}`, `app.${'a'.repeat(63)}/`]) {
      const { res } = await callback(state);
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    }
  });

  test('a website state (a path) is not treated as an app sign-in', () => {
    for (const s of ['/account', '', undefined, null, ['app.x'], '/app.x']) expect(isAppState(s)).toBe(false);
    expect(isAppState('app.abc')).toBe(true);
  });
});

describe('starting', () => {
  test('sends our client, the registered callback, the account chooser and an app state', async () => {
    const res = await request(server).get(START).query({ client: 'autobacs-team', challenge: challengeOf(newVerifier()) });
    const url = new URL(res.headers.location);
    expect(url.searchParams.get('client_id')).toBe(process.env.GOOGLE_CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(process.env.GOOGLE_CALLBACK_URL);
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('state')).toMatch(/^app\.[a-f0-9]{64}$/);
  });

  test('an unknown app or a bad challenge → 400, no trip to Google', async () => {
    const good = challengeOf(newVerifier());
    for (const q of [{ client: 'evil', challenge: good }, { challenge: good }, { client: 'autobacs-team' }, { client: 'autobacs-team', challenge: 'short' }, { client: 'autobacs-partner', challenge: good }]) {
      const res = await request(server).get(START).query(q);
      expect(res.status).toBe(400);
      expect(res.headers.location).toBeUndefined();
    }
  });

  test('Google not set up → 503 with a plain message', async () => {
    const keep = process.env.GOOGLE_CALLBACK_URL;
    delete process.env.GOOGLE_CALLBACK_URL;
    await expect(startAppSignIn({ client: 'autobacs-team', challenge: challengeOf(newVerifier()) })).rejects.toMatchObject({ status: 503 });
    process.env.GOOGLE_CALLBACK_URL = keep;
  });

  test('service functions refuse junk without touching the database', async () => {
    expect(await finishAppCallback({ state: '/account', code: 'x' })).toBeNull();
    await expect(exchangeAppCode({ code: 'x', verifier: 'y', client: 'autobacs-team' })).rejects.toBeInstanceOf(AppSignInError);
  });
});

describe('RV Workspace uses the same sign-in', () => {
  const WS = { 'X-Client': 'rv-workspace' };
  const WS_BACK = 'rvworkspace://auth/google';

  /** Steps 1+2 started by `client` for `email`. */
  async function reachCodeFrom(client, email) {
    google = { email, emailVerified: true };
    const verifier = newVerifier();
    const { back } = await callback(await start(verifier, client));
    return { verifier, back, code: back.searchParams.get('code') };
  }

  test('a staff member lands back in RV Workspace and gets a session that works', async () => {
    const u = await makeUser('staff', { staff: { team: 'sales', active: true } });
    const { verifier, code, back } = await reachCodeFrom('rv-workspace', u.email);
    expect(`${back.protocol}//${back.host}${back.pathname}`).toBe(WS_BACK);
    expect([...back.searchParams.keys()]).toEqual(['code']);

    const res = await exchange(code, verifier, WS);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect((res.headers['set-cookie'] || []).join(';')).not.toMatch(/accessToken|refreshToken/);

    const me = await request(server).get('/api/v1/auth/me').set({ ...WS, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(u.email);
  });

  test('an unknown Google email goes back to RV Workspace with not_staff and creates nobody', async () => {
    const { back, code } = await reachCodeFrom('rv-workspace', 'stranger@autobacs.test');
    expect(`${back.protocol}//${back.host}${back.pathname}`).toBe(WS_BACK);
    expect(back.searchParams.get('error')).toBe('not_staff');
    expect(code).toBeNull();
    expect(await User.countDocuments({ email: 'stranger@autobacs.test' })).toBe(0);
  });

  test('a code belongs to the app that started it: neither app can spend the other one\'s', async () => {
    const u = await makeUser('admin');

    const fromWorkspace = await reachCodeFrom('rv-workspace', u.email);
    const asTeam = await exchange(fromWorkspace.code, fromWorkspace.verifier, APP);
    expect(asTeam.status).toBe(400);
    expect(asTeam.body.accessToken).toBeUndefined();
    // …and the attempt burnt it.
    expect((await exchange(fromWorkspace.code, fromWorkspace.verifier, WS)).status).toBe(400);

    const fromTeam = await reachCodeFrom('autobacs-team', u.email);
    const asWorkspace = await exchange(fromTeam.code, fromTeam.verifier, WS);
    expect(asWorkspace.status).toBe(400);
    expect(asWorkspace.body.accessToken).toBeUndefined();
  });

  test('cancelling at Google goes back to RV Workspace, not the website', async () => {
    const { res, back } = await callback(await start(newVerifier(), 'rv-workspace'), null);
    expect(res.status).toBe(302);
    expect(`${back.protocol}//${back.host}${back.pathname}`).toBe(WS_BACK);
    expect(back.searchParams.get('error')).toBe('cancelled');
  });
});
