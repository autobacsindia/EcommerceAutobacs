/**
 * HR links a profile to a staff login (services/hr/employeeLogin.js).
 *
 * What must hold:
 *   - only HR/admin may search logins or link/unlink; a plain employee gets 403/404
 *   - only an active staff login (or admin) can be linked — never a customer or a removed staffer
 *   - one login ↔ one profile: linking a login another profile has → 409 naming that profile
 *   - linking makes /hr/me work for that login at once; unlinking stops it at once
 *   - CAS on rev (stale → 409), exited profile read-only, ticks "Login created" in the same write
 *   - linking the same login twice is a no-op (no rev bump, no second audit row)
 *   - every link and unlink is audit-logged
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');

const PW = 'SecurePass123!';
let n = 0;
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
    put: (u) => agent.put(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff, extra = {}) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4), ...extra });
  return { user, email, id: String(user._id), agent: () => signIn(email) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });

describe('HR links a profile to a staff login', () => {
  beforeAll(async () => {
    await dbHandler.connect();
    await Promise.all((await loadHrModels()).map((M) => M.init()));
  });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  let hr; let vys; let ravi; let customer; let gone; let vysProfile;
  beforeEach(async () => {
    await dbHandler.clearDatabase();
    const hrUser = await makeUser('Hema HR', 'staff', team('hr'));
    hr = await hrUser.agent();
    vys = await makeUser('Vyshnav K', 'staff', team('sales'));
    ravi = await makeUser('Ravi', 'staff', team('procurement'));
    customer = await makeUser('Shopper', 'customer');
    gone = await makeUser('Former', 'staff', team('sales', { active: false }));
    // The profile HR made before the login was linked (exactly the reported case).
    vysProfile = (await hr.post('/api/v1/hr/employees').send({ name: 'Vyshnav', status: 'active' })).body.employee;
  });

  const link = (agent, profile, user, rev = profile.rev) => agent.put(`/api/v1/hr/employees/${profile.id}/login`).send({ user, rev });

  test('search lists active staff by name / email, not customers or removed staff, and shows who is taken', async () => {
    await link(hr, vysProfile, vys.id);
    const all = await hr.get('/api/v1/hr/logins');
    expect(all.status).toBe(200);
    const names = all.body.items.map((i) => i.name);
    expect(names).toEqual(expect.arrayContaining(['Hema HR', 'Vyshnav K', 'Ravi']));
    expect(names).not.toContain('Shopper');
    expect(names).not.toContain('Former');

    const found = await hr.get('/api/v1/hr/logins?q=vysh');
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0]).toMatchObject({ id: vys.id, team: 'sales', linkedTo: { id: vysProfile.id, employeeCode: vysProfile.employeeCode } });
    expect(JSON.stringify(found.body)).not.toMatch(/passwordHash|refreshTokens/);

    // A regex metacharacter is searched literally, not run as a pattern.
    expect((await hr.get('/api/v1/hr/logins?q=.*')).body.items).toEqual([]);
  });

  test('linking lets that login open the app at once; unlinking stops it at once', async () => {
    const vysAgent = await vys.agent();
    expect((await vysAgent.get('/api/v1/hr/me')).status).toBe(404);

    const r = await link(hr, vysProfile, vys.id);
    expect(r.status).toBe(200);
    expect(r.body.employee).toMatchObject({ user: vys.id, team: 'sales', rev: vysProfile.rev + 1 });
    expect(r.body.employee.onboarding.find((i) => i.key === 'login').done).toBe(true);
    expect(r.body.login).toMatchObject({ id: vys.id, name: 'Vyshnav K', email: vys.email });

    const me = await vysAgent.get('/api/v1/hr/me');
    expect(me.status).toBe(200);
    expect(me.body.employee.id).toBe(vysProfile.id);
    expect((await hr.get(`/api/v1/hr/employees/${vysProfile.id}/login`)).body.login).toMatchObject({ id: vys.id });

    const off = await link(hr, r.body.employee, null);
    expect(off.status).toBe(200);
    expect(off.body.employee.user).toBeNull();
    expect((await vysAgent.get('/api/v1/hr/me')).status).toBe(404);
    expect((await hr.get(`/api/v1/hr/employees/${vysProfile.id}/login`)).body.login).toBeNull();

    const audit = await HrAuditLog.find({ entityId: vysProfile.id, action: /login/ }).sort({ _id: 1 }).lean();
    expect(audit.map((a) => a.action)).toEqual(['employee.login_linked', 'employee.login_unlinked']);
  });

  test('a customer, a removed staffer or a bad id cannot be linked', async () => {
    expect((await link(hr, vysProfile, customer.id)).status).toBe(400);
    expect((await link(hr, vysProfile, gone.id)).status).toBe(400);
    expect((await link(hr, vysProfile, 'not-an-id')).status).toBe(400);
    expect((await link(hr, vysProfile, undefined)).status).toBe(400);
    expect((await EmployeeProfile.findById(vysProfile.id).lean()).user).toBeNull();
  });

  test('one login, one profile: a login another profile has → 409 naming it', async () => {
    await link(hr, vysProfile, vys.id);
    const other = (await hr.post('/api/v1/hr/employees').send({ name: 'Someone else' })).body.employee;
    const r = await link(hr, other, vys.id);
    expect(r.status).toBe(409);
    expect(r.body.message).toContain(vysProfile.employeeCode);
  });

  test('adding an existing staffer: created already linked, "Login created" ticked, app works; a used login → 409', async () => {
    const r = await hr.post('/api/v1/hr/employees').send({ name: 'Ravi', user: ravi.id });
    expect(r.status).toBe(201);
    expect(r.body.employee).toMatchObject({ user: ravi.id, team: 'procurement' });
    expect(r.body.employee.onboarding.find((i) => i.key === 'login')).toMatchObject({ done: true });
    expect((await (await ravi.agent()).get('/api/v1/hr/me')).status).toBe(200);

    // The same login cannot get a second profile — clear message, no profile created.
    const again = await hr.post('/api/v1/hr/employees').send({ name: 'Ravi again', user: ravi.id });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain(r.body.employee.employeeCode);
    expect(await EmployeeProfile.countDocuments({ user: ravi.user._id })).toBe(1);

    // A customer login is refused.
    expect((await hr.post('/api/v1/hr/employees').send({ name: 'Shopper', user: customer.id })).status).toBe(400);
  });

  test('CAS: a stale rev → 409 and nothing changes', async () => {
    const r = await link(hr, vysProfile, vys.id, vysProfile.rev - 1);
    expect(r.status).toBe(409);
    expect((await EmployeeProfile.findById(vysProfile.id).lean()).user).toBeNull();
  });

  test('linking the same login again is a no-op; unlinking with nothing linked → 400', async () => {
    const first = (await link(hr, vysProfile, vys.id)).body.employee;
    const again = await link(hr, first, vys.id);
    expect(again.status).toBe(200);
    expect(again.body.employee.rev).toBe(first.rev);
    expect(await HrAuditLog.countDocuments({ entityId: vysProfile.id, action: 'employee.login_linked' })).toBe(1);

    const blank = (await hr.post('/api/v1/hr/employees').send({ name: 'No login' })).body.employee;
    expect((await link(hr, blank, null)).status).toBe(400);
  });

  test('changing to another login keeps a team HR already set', async () => {
    const first = (await link(hr, vysProfile, vys.id)).body.employee;
    const r = await link(hr, first, ravi.id);
    expect(r.status).toBe(200);
    expect(r.body.employee).toMatchObject({ user: ravi.id, team: 'sales' });
  });

  test('only HR/admin: a plain employee cannot search or link', async () => {
    const raviAgent = await ravi.agent();
    expect([403, 404]).toContain((await raviAgent.get('/api/v1/hr/logins')).status);
    expect([403, 404]).toContain((await link(raviAgent, vysProfile, ravi.id)).status);
    expect((await request(app).get('/api/v1/hr/logins')).status).toBe(401);
    expect((await EmployeeProfile.findById(vysProfile.id).lean()).user).toBeNull();
  });

  test('an exited profile is read-only', async () => {
    await EmployeeProfile.updateOne({ _id: vysProfile.id }, { $set: { status: 'exited' } });
    expect((await link(hr, vysProfile, vys.id)).status).toBe(409);
  });
});
