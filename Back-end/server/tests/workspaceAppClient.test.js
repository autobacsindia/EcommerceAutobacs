/**
 * RV Workspace app (Mobile/rv-workspace): `X-Client: rv-workspace` gets the same
 * Bearer-in-body login as the Autobacs Team app (utils/teamAppClient.js).
 *
 * What must hold:
 *   - the header only changes where the tokens travel: same password check,
 *     wrong password → 401 with no tokens
 *   - rv-workspace login → pair in the body, no auth cookies; Bearer works on the
 *     staff routes the app reads (/auth/me, /staff/me)
 *   - an unknown client name keeps the website's cookie flow (nothing in the body)
 *   - no token / garbage token on a staff route → 401, never 200
 */
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { isTeamAppClient, WORKSPACE_APP_CLIENT, TEAM_APP_CLIENT } = await import('../utils/teamAppClient.js');

const PW = 'SecurePass123!';
const WS = { 'X-Client': 'rv-workspace' };
const LOGIN = '/api/v1/auth/login';
let n = 0;
const cookieNames = (res) => (res.headers['set-cookie'] || []).map((c) => c.split('=')[0]);

async function makeStaff(team, extra = {}) {
  n += 1;
  const email = `ws${n}@autobacs.test`;
  await User.create({
    name: `Workspace ${n}`, email, role: 'staff', phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4),
    staff: { team, active: true, ...extra },
  });
  return email;
}

beforeAll(async () => { await dbHandler.connect(); });
afterAll(async () => {
  await new Promise((resolve) => { server.close(resolve); });
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});
beforeEach(async () => {
  const cols = await mongoose.connection.db.collections();
  await Promise.all(cols.map((c) => c.deleteMany({})));
});

describe('isTeamAppClient', () => {
  test('both staff apps, any case or padding; nothing else', () => {
    const r = (v) => ({ headers: { 'x-client': v } });
    expect(WORKSPACE_APP_CLIENT).toBe('rv-workspace');
    expect(isTeamAppClient(r('rv-workspace'))).toBe(true);
    expect(isTeamAppClient(r(' RV-Workspace '))).toBe(true);
    expect(isTeamAppClient(r(TEAM_APP_CLIENT))).toBe(true);
    for (const v of ['rv-workspace2', 'rv', '', 'autobacs-partner']) expect(isTeamAppClient(r(v))).toBe(false);
    expect(isTeamAppClient({ headers: { 'x-client': ['rv-workspace'] } })).toBe(false);
    expect(isTeamAppClient({ headers: {} })).toBe(false);
    expect(isTeamAppClient(undefined)).toBe(false);
  });
});

describe('RV Workspace login', () => {
  test('pair in the body, no auth cookies; Bearer reads /auth/me and /staff/me', async () => {
    const email = await makeStaff('sales', { isHead: true });
    const res = await request(server).post(LOGIN).set(WS).send({ email, password: PW });
    expect(res.status).toBe(200);
    expect(cookieNames(res)).not.toContain('accessToken');
    expect(cookieNames(res)).not.toContain('refreshToken');
    expect(res.body).toMatchObject({ tokenType: 'Bearer', accessToken: expect.any(String), refreshToken: expect.any(String) });
    const auth = { ...WS, Authorization: `Bearer ${res.body.accessToken}` };
    const me = await request(server).get('/api/v1/auth/me').set(auth);
    expect(me.status).toBe(200);
    expect(me.body.user.staff).toMatchObject({ team: 'sales', isHead: true, canSell: true });
    const staffMe = await request(server).get('/api/v1/staff/me').set(auth);
    expect(staffMe.status).toBe(200);
    expect(staffMe.body.staff.team).toBe('sales');
  });

  test('wrong password → 401, no tokens', async () => {
    const email = await makeStaff('accounts');
    const res = await request(server).post(LOGIN).set(WS).send({ email, password: 'Wrong12345!' });
    expect(res.status).toBe(401);
    expect(res.body.accessToken).toBeUndefined();
  });

  test('an unknown client name keeps the cookie flow', async () => {
    const email = await makeStaff('operations');
    const res = await request(server).post(LOGIN).set({ 'X-Client': 'rv-something' }).send({ email, password: PW });
    expect(res.status).toBe(200);
    expect(cookieNames(res)).toEqual(expect.arrayContaining(['accessToken', 'refreshToken']));
    expect(res.body.accessToken).toBeUndefined();
  });

  test('no token or a garbage token on a staff route → 401, never 200', async () => {
    expect((await request(server).get('/api/v1/staff/me').set(WS)).status).toBe(401);
    expect((await request(server).get('/api/v1/staff/me').set({ ...WS, Authorization: 'Bearer nope' })).status).toBe(401);
  });
});
