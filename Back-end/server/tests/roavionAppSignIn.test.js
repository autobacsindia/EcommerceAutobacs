/**
 * The customer app (Mobile/roavion) signs in as `X-Client: roavion`.
 *
 * What must hold:
 *   - login, sign-up and refresh answer with the token pair in the BODY and set
 *     no auth cookies; the website (no header) keeps its cookie flow unchanged
 *   - a refresh token renews the session (this is what stops the 30-minute sign-out)
 *   - Google sign-in: a new Google email gets ONE customer account (same rule
 *     as the website), an existing one is reused, never duplicated
 *   - an unverified Google email is refused and creates nothing
 *   - a company username login cannot come in through the customer app
 *   - the staff rule is untouched: the staff app still refuses a stranger and
 *     still creates nothing
 *   - a code made for one app cannot be spent by the other
 *   - an account removed between the callback and the exchange → 403, no session
 *   - auth failure never returns 200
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
const { overrideAppGoogleSignIn } = await import('../services/auth/appGoogleSignIn.js');
const { isTeamAppClient, ROAVION_APP_CLIENT } = await import('../utils/teamAppClient.js');

const APP = { 'X-Client': 'roavion' };
const STAFF_APP = { 'X-Client': 'autobacs-team' };
const START = '/api/v1/auth/google/app/start';
const CALLBACK = '/api/v1/auth/google/callback';
const EXCHANGE = '/api/v1/auth/google/app/exchange';
const BACK = 'roavion://auth/google';
const PASSWORD = 'SecurePass123!';

const newVerifier = () => crypto.randomBytes(48).toString('base64url');
const challengeOf = (v) => crypto.createHash('sha256').update(v).digest('base64url');
const authCookies = (res) => (res.headers['set-cookie'] || []).join(';');

let google = { email: 'nobody@example.test', emailVerified: true, name: '' };
let restore;
let n = 0;

async function makeUser(role = 'customer', extra = {}) {
  n += 1;
  const email = `r${n}@example.test`;
  const user = await User.create({ name: `R ${n}`, email, role, phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4), ...extra });
  return { user, email, id: String(user._id) };
}

async function start(verifier, client = 'roavion') {
  const res = await request(server).get(START).query({ client, challenge: challengeOf(verifier) });
  expect(res.status).toBe(302);
  return new URL(res.headers.location).searchParams.get('state');
}
async function callback(state, code = 'google-code') {
  const res = await request(server).get(CALLBACK).query({ state, ...(code ? { code } : {}) });
  return { res, back: res.headers.location ? new URL(res.headers.location) : null };
}
async function reachCode(profile, client = 'roavion') {
  google = { emailVerified: true, name: '', ...profile };
  const verifier = newVerifier();
  const { res, back } = await callback(await start(verifier, client));
  expect(res.status).toBe(302);
  return { verifier, code: back.searchParams.get('code'), back };
}
const exchange = (code, verifier, headers = APP) => request(server).post(EXCHANGE).set(headers).send({ code, verifier });

beforeAll(async () => {
  await dbHandler.connect();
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

describe('the customer app is a body-token client', () => {
  test('the name, any case or padding', () => {
    const r = (v) => ({ headers: { 'x-client': v } });
    expect(ROAVION_APP_CLIENT).toBe('roavion');
    expect(isTeamAppClient(r('roavion'))).toBe(true);
    expect(isTeamAppClient(r(' Roavion '))).toBe(true);
    for (const v of ['roavion2', 'roavion-shop', 'shop']) expect(isTeamAppClient(r(v))).toBe(false);
  });

  test('login: pair in the body, no auth cookies; Bearer reads /auth/me', async () => {
    const u = await makeUser();
    const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email: u.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(authCookies(res)).not.toMatch(/accessToken|refreshToken/);

    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(u.email);
  });

  test('sign-in and /auth/me carry the customer\'s own mobile number (it looked lost on Edit profile)', async () => {
    const { email } = await makeUser();
    const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email, password: PASSWORD });
    expect(res.body.user.phone).toBe('9876543210');
    const me = await request(server).get('/api/v1/auth/me').set(APP).set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(me.body.user.phone).toBe('9876543210');
  });

  test('refresh: the body token renews the session, and the old one stops working', async () => {
    const u = await makeUser();
    const login = await request(server).post('/api/v1/auth/login').set(APP).send({ email: u.email, password: PASSWORD });
    const res = await request(server).post('/api/v1/auth/refresh').set(APP).send({ refreshToken: login.body.refreshToken });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(res.body.refreshToken).not.toBe(login.body.refreshToken);
    expect(authCookies(res)).not.toMatch(/accessToken|refreshToken/);

    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
  });

  test('a made-up refresh token → 401, no tokens', async () => {
    const res = await request(server).post('/api/v1/auth/refresh').set(APP).send({ refreshToken: crypto.randomBytes(40).toString('hex') });
    expect(res.status).toBe(401);
    expect(res.body.accessToken).toBeUndefined();
  });

  test('wrong password → 401, no tokens', async () => {
    const u = await makeUser();
    const res = await request(server).post('/api/v1/auth/login').set(APP).send({ email: u.email, password: 'WrongPass123!' });
    expect(res.status).toBe(401);
    expect(res.body.accessToken).toBeUndefined();
  });

  test('sign-up: pair in the body, no auth cookies', async () => {
    const res = await request(server).post('/api/v1/auth/register').set(APP)
      .send({ name: 'New Shopper', email: 'new.shopper@example.test', password: PASSWORD });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(authCookies(res)).not.toMatch(/accessToken|refreshToken/);
    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
  });

  test('the website (no header) is unchanged: cookies, and no token in the body', async () => {
    const reg = await request(server).post('/api/v1/auth/register')
      .send({ name: 'Web Shopper', email: 'web.shopper@example.test', password: PASSWORD });
    expect(reg.status).toBe(201);
    expect(reg.body.accessToken).toBeUndefined();
    expect(reg.body.refreshToken).toBeUndefined();
    expect(authCookies(reg)).toMatch(/refreshToken/);

    const login = await request(server).post('/api/v1/auth/login').send({ email: 'web.shopper@example.test', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.accessToken).toBeUndefined();
    expect(authCookies(login)).toMatch(/refreshToken/);
  });
});

describe('Google sign-in for the customer app', () => {
  test('a new Google email → one verified customer account, back in the app with a code, tokens in the body', async () => {
    const { verifier, code, back } = await reachCode({ email: 'New.Person@gmail.com', name: 'New Person' });
    expect(`${back.protocol}//${back.host}${back.pathname}`).toBe(BACK);
    expect(code).toMatch(/^[a-f0-9]{64}$/);
    expect([...back.searchParams.keys()]).toEqual(['code']);

    const made = await User.find({}).lean();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ email: 'new.person@gmail.com', name: 'New Person', role: 'customer', isVerified: true });

    const res = await exchange(code, verifier);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(res.body.user.email).toBe('new.person@gmail.com');
    expect(authCookies(res)).not.toMatch(/accessToken|refreshToken/);

    const me = await request(server).get('/api/v1/auth/me').set({ ...APP, Authorization: `Bearer ${res.body.accessToken}` });
    expect(me.status).toBe(200);
  });

  test('an existing customer is reused, never duplicated (twice, any capitals)', async () => {
    const u = await makeUser();
    for (const email of [u.email, u.email.toUpperCase()]) {
      const { verifier, code } = await reachCode({ email });
      const res = await exchange(code, verifier);
      expect(res.status).toBe(200);
      expect(String(res.body.user.id)).toBe(u.id);
    }
    expect(await User.countDocuments({})).toBe(1);
  });

  test('an unverified Google email → error=not_verified, nothing created', async () => {
    google = { email: 'unverified@gmail.com', emailVerified: false, name: 'X' };
    const { back } = await callback(await start(newVerifier()));
    expect(back.href).toBe(`${BACK}?error=not_verified`);
    expect(await User.countDocuments({})).toBe(0);
  });

  test('Google refuses → error=google_failed; cancelled → error=cancelled; nothing created', async () => {
    const undo = overrideAppGoogleSignIn({ fetchProfile: async () => null });
    try {
      expect((await callback(await start(newVerifier()))).back.href).toBe(`${BACK}?error=google_failed`);
    } finally {
      undo();
    }
    expect((await callback(await start(newVerifier()), null)).back.href).toBe(`${BACK}?error=cancelled`);
    expect(await User.countDocuments({})).toBe(0);
  });

  test('a company username login → error=not_allowed', async () => {
    const c = await makeUser('staff', { staff: { team: 'sales', active: true }, companyAccount: true, username: 'frontdesk' });
    google = { email: c.email, emailVerified: true, name: '' };
    const { back } = await callback(await start(newVerifier()));
    expect(back.href).toBe(`${BACK}?error=not_allowed`);
  });

  test('the code works once, and only with the right secret', async () => {
    const u = await makeUser();
    const first = await reachCode({ email: u.email });
    expect((await exchange(first.code, first.verifier)).status).toBe(200);
    const again = await exchange(first.code, first.verifier);
    expect(again.status).toBe(400);
    expect(again.body.accessToken).toBeUndefined();

    const second = await reachCode({ email: u.email });
    expect((await exchange(second.code, newVerifier())).status).toBe(400);
    // The wrong guess burned it.
    expect((await exchange(second.code, second.verifier)).status).toBe(400);
  });

  test('a code made for one app cannot be spent by the other', async () => {
    const admin = await makeUser('admin');
    const mine = await reachCode({ email: admin.email });
    const asStaffApp = await exchange(mine.code, mine.verifier, STAFF_APP);
    expect(asStaffApp.status).toBe(400);
    expect(asStaffApp.body.accessToken).toBeUndefined();

    const theirs = await reachCode({ email: admin.email }, 'autobacs-team');
    const asCustomerApp = await exchange(theirs.code, theirs.verifier);
    expect(asCustomerApp.status).toBe(400);
    expect(asCustomerApp.body.accessToken).toBeUndefined();
  });

  test('the website cannot exchange an app code', async () => {
    const u = await makeUser();
    const { verifier, code } = await reachCode({ email: u.email });
    const web = await exchange(code, verifier, {});
    expect(web.status).toBe(400);
    expect(web.body.code).toBe('BAD_CLIENT');
  });

  test('account removed between the callback and the exchange → 403, no session', async () => {
    const u = await makeUser();
    const { verifier, code } = await reachCode({ email: u.email });
    await User.deleteOne({ _id: u.id });
    const res = await exchange(code, verifier);
    expect(res.status).toBe(403);
    expect(res.body.accessToken).toBeUndefined();
  });

  test('the staff app keeps its own rule: a stranger is refused and no account is created', async () => {
    google = { email: 'stranger@gmail.com', emailVerified: true, name: 'S' };
    const { back } = await callback(await start(newVerifier(), 'autobacs-team'));
    expect(back.href).toBe('autobacsteam://auth/google?error=not_staff');
    expect(await User.countDocuments({})).toBe(0);
  });
});
