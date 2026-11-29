/**
 * Procurement makes / resets the supplier's Autobacs Partner login
 * (services/procurementPartners/logins.js) and the supplier then picks their own
 * password (POST /partner/auth/change-password).
 *
 * What must hold:
 *   - procurement / admin only (signed out 401, other team 403)
 *   - "new" makes ONE Supplier + an APPROVED, verified login; "link" reuses an active
 *     Supplier that has no login yet; nothing is created when a check fails
 *   - the temporary password is in that one response only (no-store), stored as a hash,
 *     never in the audit log, never in the account list / detail
 *   - email already a login → 409 EMAIL_TAKEN; supplier already linked → 409 SUPPLIER_LINKED
 *   - reset: old password dead, every phone signed out, lock cleared, status unchanged
 *   - mustChangePassword: sign-in works and /me shows it, every data route says
 *     403 PASSWORD_CHANGE_REQUIRED until the supplier sets their own
 *   - change-password: wrong current → 400, same as current → 400, success clears
 *     the flag, signs out the other phones and returns a working session
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const sentEmails = [];
const emailMock = { sendEmail: async (m) => { sentEmails.push(m); return { success: true }; }, getStatus: () => ({ enabled: true }) };
jest.unstable_mockModule('../services/emailHandler.js', () => ({ default: emailMock }));
const audits = [];
const auditMock = { logAction: (...a) => { audits.push(a); } };
jest.unstable_mockModule('../services/auditLogger.js', () => ({ default: auditMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { temporaryPassword, TEMP_PASSWORD_LENGTH } = await import('../services/procurementPartners/logins.js');

const BASE = '/api/v1';
const P = '/procurement/partners';
const PARTNER = '/api/v1/partner';
const PW = 'SecurePass123!';
const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${P}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${P}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return signIn(email);
};
const team = (t, active = true) => ({ team: t, isHead: false, active });
const form = (over = {}) => {
  n += 1;
  return { mode: 'new', companyName: `Sharma Auto ${n}`, contactName: 'Ravi Sharma', email: `ravi${n}@sharma.test`, phone: '+91 98765 43210', city: 'Kochi', ...over };
};
/** Signed out, like the app: fetch the CSRF token first, then sign in. */
async function partnerLogin(email, password) {
  const agent = request.agent(app);
  const token = (await agent.get(`${BASE}/csrf-token`)).body.csrfToken;
  return agent.post(`${PARTNER}/auth/login`).set('X-XSRF-TOKEN', token).send({ email, password });
}
const bearer = (token) => ({
  get: (url) => request(app).get(`${PARTNER}${url}`).set('Authorization', `Bearer ${token}`),
  post: (url, body = {}) => request(app).post(`${PARTNER}${url}`).set('Authorization', `Bearer ${token}`).send(body),
});

describe('procurement makes supplier logins', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); audits.length = 0; sentEmails.length = 0; });

  let proc;
  beforeEach(async () => { proc = await makeUser('Priya', 'staff', team('procurement')); });

  test('temporaryPassword: 10 chars, letters + digits, no look-alikes, not repeated', () => {
    const seen = new Set();
    for (let i = 0; i < 200; i += 1) {
      const p = temporaryPassword();
      expect(p).toHaveLength(TEMP_PASSWORD_LENGTH);
      expect(p).not.toMatch(/[01OlI]/);
      expect((p.match(/[0-9]/g) || []).length).toBeGreaterThanOrEqual(2);
      expect((p.match(/[A-Za-z]/g) || []).length).toBeGreaterThanOrEqual(2);
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });

  test('access: signed out 401, another team 403, admin allowed', async () => {
    expect((await request(app).get(`${BASE}${P}/accounts`)).status).toBe(401);
    const acc = await makeUser('Acc', 'staff', team('accounts'));
    expect((await acc.post('/accounts', form())).status).toBe(403);
    const admin = await makeUser('Owner', 'admin');
    expect((await admin.post('/accounts', form())).status).toBe(201);
    expect(await SupplierAccount.countDocuments()).toBe(1);
  });

  test('new supplier: one Supplier + an approved login; the password works once shown and is never stored or logged', async () => {
    const body = form();
    const res = await proc.post('/accounts', body);
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toContain('no-store');
    const { account, credentials } = res.body;
    expect(account).toMatchObject({ companyName: body.companyName, email: body.email, phone: '9876543210', status: 'approved', mustChangePassword: true });
    expect(credentials.email).toBe(body.email);
    expect(credentials.temporaryPassword).toHaveLength(TEMP_PASSWORD_LENGTH);

    const suppliers = await Supplier.find().lean();
    expect(suppliers).toHaveLength(1);
    expect(String(suppliers[0]._id)).toBe(account.supplierId);
    const stored = await SupplierAccount.findById(account.id).select('+passwordHash').lean();
    expect(stored.emailVerifiedAt).toBeTruthy();
    expect(stored.passwordHash).not.toContain(credentials.temporaryPassword);
    expect(await bcrypt.compare(credentials.temporaryPassword, stored.passwordHash)).toBe(true);
    expect(stored.createdByStaffName).toBe('Priya');

    // We send nothing; the password is not in the audit log, the list or the detail.
    expect(sentEmails).toHaveLength(0);
    expect(JSON.stringify(audits.map((a) => a.slice(1)))).not.toContain(credentials.temporaryPassword);
    const list = await proc.get('/accounts?status=approved');
    const detail = await proc.get(`/accounts/${account.id}`);
    for (const r of [list, detail]) {
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(credentials.temporaryPassword);
      expect(JSON.stringify(r.body)).not.toContain('passwordHash');
    }

    const login = await partnerLogin(body.email, credentials.temporaryPassword);
    expect(login.status).toBe(200);
    expect(login.body.account.mustChangePassword).toBe(true);
  });

  test('link: reuses an active Supplier without a login; refuses linked / inactive ones and creates nothing', async () => {
    const s = await Supplier.create({ name: 'Kerala Tyres', nameKey: 'kerala tyres', payment: { method: 'none' } });
    const ok = await proc.post('/accounts', form({ mode: 'link', supplierId: String(s._id) }));
    expect(ok.status).toBe(201);
    expect(ok.body.account.supplierId).toBe(String(s._id));
    expect(await Supplier.countDocuments()).toBe(1);

    const again = await proc.post('/accounts', form({ mode: 'link', supplierId: String(s._id) }));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('SUPPLIER_LINKED');

    const off = await Supplier.create({ name: 'Old Co', nameKey: 'old co', active: false, payment: { method: 'none' } });
    expect((await proc.post('/accounts', form({ mode: 'link', supplierId: String(off._id) }))).status).toBe(409);
    expect((await proc.post('/accounts', form({ mode: 'link', supplierId: 'nope' }))).status).toBe(404);
    expect(await SupplierAccount.countDocuments()).toBe(1);
  });

  test('email already a login → 409 and no new Supplier; bad input → 400', async () => {
    const body = form();
    expect((await proc.post('/accounts', body)).status).toBe(201);
    const dup = await proc.post('/accounts', { ...form(), email: body.email.toUpperCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('EMAIL_TAKEN');
    expect(await Supplier.countDocuments()).toBe(1);

    for (const bad of [{ mode: 'x' }, { email: 'nope' }, { phone: '12345' }, { companyName: '' }, { contactName: 'R' }]) {
      const r = await proc.post('/accounts', form(bad));
      expect(r.status).toBe(400);
    }
    expect(await Supplier.countDocuments()).toBe(1);
  });

  test('until the supplier sets their own password, every data route is shut', async () => {
    const body = form();
    const { credentials } = (await proc.post('/accounts', body)).body;
    const { token } = (await partnerLogin(body.email, credentials.temporaryPassword)).body;
    const api = bearer(token);
    expect((await api.get('/me')).status).toBe(200);
    for (const url of ['/listings', '/enquiries', '/payments/summary', '/notifications']) {
      const r = await api.get(url);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    }
  });

  test('change-password: wrong / same refused; success clears the flag, signs other phones out, new session works', async () => {
    const body = form();
    const { credentials } = (await proc.post('/accounts', body)).body;
    const temp = credentials.temporaryPassword;
    const phoneA = bearer((await partnerLogin(body.email, temp)).body.token);
    const phoneB = bearer((await partnerLogin(body.email, temp)).body.token);

    const wrong = await phoneA.post('/auth/change-password', { currentPassword: 'nope-nope', newPassword: 'MyOwnPass99!' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('WRONG_PASSWORD');
    const same = await phoneA.post('/auth/change-password', { currentPassword: temp, newPassword: temp });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('SAME_PASSWORD');
    expect((await phoneA.post('/auth/change-password', { currentPassword: temp, newPassword: 'short' })).status).toBe(400);

    const done = await phoneA.post('/auth/change-password', { currentPassword: temp, newPassword: 'MyOwnPass99!' });
    expect(done.status).toBe(200);
    expect(done.body.account.mustChangePassword).toBe(false);
    expect((await bearer(done.body.token).get('/notifications')).status).toBe(200);
    expect((await phoneB.get('/me')).status).toBe(401);
    expect((await phoneA.get('/me')).status).toBe(401);
    expect((await partnerLogin(body.email, temp)).status).toBe(401);
    expect((await partnerLogin(body.email, 'MyOwnPass99!')).status).toBe(200);
  });

  test('reset: new temporary password, old one dead, phones signed out, lock cleared, suspended stays suspended', async () => {
    const body = form();
    const created = (await proc.post('/accounts', body)).body;
    const phone = bearer((await partnerLogin(body.email, created.credentials.temporaryPassword)).body.token);
    await SupplierAccount.updateOne({ _id: created.account.id }, { $set: { status: 'suspended', failedLogins: 5, lockedUntil: new Date(Date.now() + 600000) } });

    const res = await proc.post(`/accounts/${created.account.id}/reset-password`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const fresh = res.body.credentials.temporaryPassword;
    expect(fresh).not.toBe(created.credentials.temporaryPassword);
    expect(res.body.account).toMatchObject({ status: 'suspended', mustChangePassword: true });
    expect((await phone.get('/me')).status).toBe(401);
    const row = await SupplierAccount.findById(created.account.id).select('+failedLogins +lockedUntil').lean();
    expect(row.failedLogins).toBe(0);
    expect(row.lockedUntil).toBeNull();
    expect((await partnerLogin(body.email, created.credentials.temporaryPassword)).status).toBe(401);
    expect(JSON.stringify(audits.map((a) => a.slice(1)))).not.toContain(fresh);

    expect((await proc.post('/accounts/0123456789abcdef01234567/reset-password')).status).toBe(404);
  });
});
