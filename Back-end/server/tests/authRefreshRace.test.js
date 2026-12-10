/**
 * Concurrent refresh for ONE account must not log anyone out.
 *
 * Production 2026-12-10: "[Auth] Token refresh error: VersionError: No matching
 * document found ... modifiedPaths "refreshTokens"" — two refreshes for the same
 * user (two devices / tabs) each load the user, each rewrite `refreshTokens`, and
 * the second save loses Mongoose's optimistic-concurrency check. The route caught
 * it as a generic error and answered 401, so the loser was signed out.
 */
import { jest } from '@jest/globals';
import request from 'supertest';
import { app } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import sessionStore from '../services/sessionStore.js';

beforeAll(async () => { await dbHandler.connect(); }, 120000);
afterAll(async () => { await dbHandler.closeDatabase(); });
afterEach(async () => { await dbHandler.clearDatabase(); });

const BASE = '/api/v1/auth';
const USER = { name: 'Race User', email: 'race@example.com', password: 'SecurePass123!' };

// A signed-in device: its own cookie jar, refresh token and CSRF token.
async function signIn() {
  const agent = request.agent(app);
  const ping = await agent.get('/ping');
  const xsrf = (ping.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrfToken = xsrf ? xsrf.split(';')[0].split('=')[1] : '';
  const res = await agent.post(`${BASE}/login`).send({ email: USER.email, password: USER.password });
  expect(res.status).toBe(200);
  return { agent, csrfToken };
}

const refresh = ({ agent, csrfToken }) => agent.post(`${BASE}/refresh`).set('X-XSRF-TOKEN', csrfToken);

describe('POST /auth/refresh — concurrent refreshes for one account', () => {
  beforeEach(async () => {
    await request(app).post(`${BASE}/register`).send(USER);
    // Registration signs the user in too; start every test with no sessions.
    await User.updateOne({ email: USER.email }, { $set: { isVerified: true, refreshTokens: [] } });
  });

  it('two devices refreshing at the same moment both stay signed in', async () => {
    const devices = [await signIn(), await signIn(), await signIn()];

    for (let round = 0; round < 3; round += 1) {
      const results = await Promise.all(devices.map(refresh));
      expect(results.map((r) => r.status)).toEqual(devices.map(() => 200));
    }

    // Every device still holds exactly one live session (old tokens rotated away).
    const user = await User.findOne({ email: USER.email }).lean();
    expect(user.refreshTokens).toHaveLength(devices.length);
  });

  it('the same token presented twice at once (two tabs) keeps the user signed in', async () => {
    // Tests run without Redis, where the grace cache is a no-op; stand in a Map so
    // the loser of the rotation can pick up the winner's successor, as in prod.
    const grace = new Map();
    jest.spyOn(sessionStore, 'storeRotationGrace').mockImplementation(async (h, t) => { grace.set(h, t); });
    jest.spyOn(sessionStore, 'getRotationGrace').mockImplementation(async (h) => grace.get(h) ?? null);

    const device = await signIn();
    const results = await Promise.all([refresh(device), refresh(device)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);

    // One rotation happened, not two: the old token is gone and exactly one
    // successor was stored (no resurrected or duplicated session).
    const user = await User.findOne({ email: USER.email }).lean();
    expect(user.refreshTokens).toHaveLength(1);
  });

  it('a rotated-away token is never written back by a racing request', async () => {
    const devices = [await signIn(), await signIn()];
    const before = (await User.findOne({ email: USER.email }).lean()).refreshTokens.map((t) => t.token);

    await Promise.all(devices.map(refresh));

    const after = (await User.findOne({ email: USER.email }).lean()).refreshTokens.map((t) => t.token);
    expect(after).toHaveLength(2);
    expect(after.filter((t) => before.includes(t))).toEqual([]);
  });

  it('still caps sessions per user, keeping the newest', async () => {
    const max = Number(process.env.MAX_SESSIONS_PER_USER) || 5;
    for (let i = 0; i < max + 2; i += 1) await signIn();
    const user = await User.findOne({ email: USER.email }).lean();
    expect(user.refreshTokens).toHaveLength(max);
    const times = user.refreshTokens.map((t) => new Date(t.createdAt).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});
