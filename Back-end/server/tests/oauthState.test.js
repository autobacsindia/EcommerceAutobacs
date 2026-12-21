/**
 * Website Google sign-in belongs to the browser that started it (audit 2026-12-21).
 *
 * Before: a link to our callback carrying the ATTACKER's Google code signed whoever
 * opened it into the attacker's account.
 */
import { jest } from '@jest/globals';

const googleReplies = jest.fn();
jest.unstable_mockModule('node-fetch', () => ({ default: (...args) => googleReplies(...args) }));

process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.GOOGLE_CALLBACK_URL = 'https://api.test/api/v1/auth/google/callback';
process.env.FRONTEND_URL = 'https://shop.test';

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { finishOAuthState, rememberHandoff, isOwnHandoff } = await import('../utils/oauthState.js');

const START = '/api/v1/auth/google';
const CALLBACK = '/api/v1/auth/google/callback';
const EXPIRED = 'https://shop.test/login?error=social_expired';

/** Start a sign-in; returns the state sent to Google and the cookie the browser keeps. */
async function start(query = {}) {
  const res = await request(app).get(START).query(query);
  const state = new URL(res.headers.location).searchParams.get('state');
  const cookie = res.headers['set-cookie'].find((c) => c.startsWith('oauth_state='));
  return { state, cookie: cookie.split(';')[0], attributes: cookie };
}
const callback = (state, cookie) => {
  const r = request(app).get(CALLBACK).query({ code: 'google-code', state });
  return cookie ? r.set('Cookie', cookie) : r;
};

beforeAll(async () => { await dbHandler.connect(); });
beforeEach(() => {
  googleReplies.mockReset();
  googleReplies.mockImplementation(async (url) => ({
    ok: true,
    json: async () => (String(url).includes('tokeninfo')
      ? { email: 'ravi@example.test', name: 'Ravi', email_verified: 'true' }
      : { id_token: 'id-token' }),
  }));
});
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

describe('GET /auth/google/callback', () => {
  it('finishes the sign-in this browser started, and returns to its page', async () => {
    const { state, cookie, attributes } = await start({ redirect: '/cart' });
    expect(attributes).toMatch(/HttpOnly/i);
    expect(attributes).toMatch(/SameSite=Lax/i);
    const res = await callback(state, cookie);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/shop\.test\/auth\/social-callback[#?]/);
    expect(decodeURIComponent(res.headers.location)).toContain('redirect=/cart');
    expect(await User.countDocuments({ email: 'ravi@example.test' })).toBe(1);
  });

  it.each([
    ['a link sent to someone who never started', async () => [(await start()).state, null]],
    ["another browser's sign-in", async () => [(await start()).state, (await start()).cookie]],
    ['an old-style state (a bare path)', async () => ['/cart', (await start()).cookie]],
    ['no state at all', async () => [undefined, (await start()).cookie]],
  ])('refuses %s before asking Google anything', async (_name, make) => {
    const res = await callback(...(await make()));
    expect(res.headers.location).toBe(EXPIRED);
    expect(googleReplies).not.toHaveBeenCalled();
    expect(await User.countDocuments()).toBe(0);
  });

  it('never returns to another website', async () => {
    const { state, cookie } = await start({ redirect: '//evil.test' });
    expect((await callback(state, cookie)).headers.location).not.toContain('evil.test');
  });
});

describe('where the cookie cannot travel (production build, no COOKIE_DOMAIN: the test tier)', () => {
  const env = { NODE_ENV: process.env.NODE_ENV, COOKIE_DOMAIN: process.env.COOKIE_DOMAIN };
  afterEach(() => {
    process.env.NODE_ENV = env.NODE_ENV;
    if (env.COOKIE_DOMAIN === undefined) delete process.env.COOKIE_DOMAIN; else process.env.COOKIE_DOMAIN = env.COOKIE_DOMAIN;
  });
  const res = () => ({ cookie: () => {}, clearCookie: () => {} });
  const req = { query: { state: 'nonce./cart' }, cookies: {} };

  it('lets the sign-in through there, but never on the live domain', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.COOKIE_DOMAIN;
    expect(finishOAuthState(req, res())).toEqual({ ok: true, path: '/cart' });
    process.env.COOKIE_DOMAIN = '.autobacsindia.com';
    expect(finishOAuthState(req, res()).ok).toBe(false);
  });
});

describe('the one-time code handed to the website', () => {
  it('is only good in the browser it was given to', () => {
    const jar = {};
    const res = { cookie: (k, v) => { jar[k] = v; }, clearCookie: () => {} };
    rememberHandoff(res, 'code-a');
    expect(isOwnHandoff({ cookies: jar }, res, 'code-a')).toBe(true);
    expect(isOwnHandoff({ cookies: jar }, res, 'code-b')).toBe(false);
    expect(isOwnHandoff({ cookies: {} }, res, 'code-a')).toBe(false);
  });
});
