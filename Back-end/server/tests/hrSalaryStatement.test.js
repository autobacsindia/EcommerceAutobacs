/**
 * Yearly salary statement (GET /api/v1/hr/me/salary-statement[/:fy[/pdf]]).
 *
 * What must hold:
 *   - own payslips only: there is no employee id to swap; Bob never sees Alice's
 *     money, someone without an HR profile gets 404, no token → 401
 *   - the financial year is April → March (March 2026 is FY 2025-26, April 2026 is
 *     FY 2026-27)
 *   - a draft / locked (unreleased) payslip is never counted
 *   - totals are integer-paise sums of the rows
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
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: Payslip } = await import('../models/hr/Payslip.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { parseFinancialYear, financialYearOf } = await import('../services/hr/payroll/statementService.js');

const PW = 'SecurePass123!';
const R = (rupees) => Math.round(rupees * 100);
let n = 0;
async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return { get: (u) => agent.get(u), post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf) };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const pdfParser = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

describe('pure helpers', () => {
  test('financial year runs April → March', () => {
    expect(financialYearOf('2026-03')).toBe('2025-26');
    expect(financialYearOf('2026-04')).toBe('2026-27');
    expect(financialYearOf('2026-01')).toBe('2025-26');
    expect(financialYearOf('2025-12')).toBe('2025-26');
    expect(financialYearOf('2099-04')).toBe('2099-00');
    expect(parseFinancialYear('2025-26')).toEqual({ startYear: 2025, label: '2025-26', from: '2025-04', to: '2026-03' });
    expect(parseFinancialYear('2099-00')).toMatchObject({ from: '2099-04', to: '2100-03' });
  });
  test('malformed years are rejected', () => {
    for (const bad of ['2025', '2025-27', '2025-2026', '25-26', 'abcd-ef', '', null, '2025-26x']) {
      expect(parseFinancialYear(bad)).toBeNull();
    }
  });
});

describe('salary statement API', () => {
  beforeAll(async () => {
    await dbHandler.connect();
    await Promise.all((await loadHrModels()).map((M) => M.init()));
  });
  afterAll(async () => {
    await new Promise((resolve) => { server.close(resolve); });
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  let hr; let alice; let bob; let stranger; let aliceP; let bobP;
  const released = new Date('2026-05-05T10:00:00Z');
  const slip = (emp, month, gross, ded, x = {}) => ({
    run: new mongoose.Types.ObjectId(),
    month,
    employee: emp.id,
    snapshot: { name: emp.name, employeeCode: emp.employeeCode, designation: 'Sales Executive', panLast4: '1234F' },
    attendance: { daysInMonth: 30, paidDays: 30 },
    grossPaise: R(gross),
    deductionsPaise: R(ded),
    netPaise: R(gross) - R(ded),
    releasedAt: released,
    ...x,
  });

  beforeEach(async () => {
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    hr = await makeUser('Hema HR', 'staff', { team: 'hr', active: true });
    alice = await makeUser('Alice', 'staff', { team: 'sales', active: true });
    bob = await makeUser('Bob', 'staff', { team: 'sales', active: true });
    stranger = await makeUser('No Profile', 'staff', { team: 'sales', active: true });
    const mk = async (who) => {
      const r = await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2024-01-01' });
      expect(r.status).toBe(201);
      return r.body.employee;
    };
    aliceP = { ...(await mk(alice)), name: 'Alice' };
    bobP = { ...(await mk(bob)), name: 'Bob' };
    await EmployeeProfile.updateMany({}, { $set: { status: 'active' } });

    await Payslip.insertMany([
      // FY 2024-25 (ends March 2025)
      slip(aliceP, '2025-03', 30000, 2000),
      // FY 2025-26: April 2025 … March 2026
      slip(aliceP, '2025-04', 31000, 2100),
      slip(aliceP, '2025-12', 32000, 2200),
      slip(aliceP, '2026-03', 33000, 2300),
      // Draft / locked month inside the year: must never count.
      slip(aliceP, '2026-02', 99999, 1, { releasedAt: null }),
      // FY 2026-27 starts April 2026.
      slip(aliceP, '2026-04', 34000, 2400),
      // Bob's money in the same year.
      slip(bobP, '2025-06', 77777, 7777),
    ]);
  });

  test('lists only years with released payslips, newest first', async () => {
    const r = await alice.agent.get('/api/v1/hr/me/salary-statement');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.body.years).toEqual(['2026-27', '2025-26', '2024-25']);
    // A year whose only payslip is a draft is not offered.
    await Payslip.create(slip(bobP, '2023-05', 1000, 0, { releasedAt: null }));
    expect((await bob.agent.get('/api/v1/hr/me/salary-statement')).body.years).toEqual(['2025-26']);
  });

  test('April–March boundary, released only, integer totals', async () => {
    const r = await alice.agent.get('/api/v1/hr/me/salary-statement/2025-26');
    expect(r.status).toBe(200);
    const st = r.body.statement;
    expect(st).toMatchObject({ financialYear: '2025-26', from: '2025-04', to: '2026-03', monthsCount: 3 });
    expect(st.rows.map((x) => x.month)).toEqual(['2025-04', '2025-12', '2026-03']);
    expect(st.totals).toEqual({
      grossPaise: R(31000 + 32000 + 33000),
      deductionsPaise: R(2100 + 2200 + 2300),
      netPaise: R(31000 + 32000 + 33000) - R(2100 + 2200 + 2300),
    });
    expect(st.employee).toMatchObject({ name: 'Alice', employeeCode: aliceP.employeeCode, panLast4: '1234F' });

    const next = (await alice.agent.get('/api/v1/hr/me/salary-statement/2026-27')).body.statement;
    expect(next.rows.map((x) => x.month)).toEqual(['2026-04']);
    const prev = (await alice.agent.get('/api/v1/hr/me/salary-statement/2024-25')).body.statement;
    expect(prev.rows.map((x) => x.month)).toEqual(['2025-03']);
  });

  test('a re-opened (un-released) month drops out of the statement', async () => {
    await Payslip.updateOne({ employee: aliceP.id, month: '2025-12' }, { $set: { releasedAt: null } });
    const st = (await alice.agent.get('/api/v1/hr/me/salary-statement/2025-26')).body.statement;
    expect(st.rows.map((x) => x.month)).toEqual(['2025-04', '2026-03']);
    expect(st.totals.grossPaise).toBe(R(31000 + 33000));
  });

  test('a final settlement shows as its own row', async () => {
    await Payslip.create(slip(aliceP, '2026-03', 5000, 0, { kind: 'final_settlement' }));
    const st = (await alice.agent.get('/api/v1/hr/me/salary-statement/2025-26')).body.statement;
    expect(st.rows.filter((x) => x.month === '2026-03').map((x) => x.kind).sort()).toEqual(['final_settlement', 'monthly']);
    expect(st.monthsCount).toBe(3);
    expect(st.totals.grossPaise).toBe(R(31000 + 32000 + 33000 + 5000));
  });

  test('own only: Bob gets his own figures, never Alice\'s; others get 404/401', async () => {
    const b = (await bob.agent.get('/api/v1/hr/me/salary-statement/2025-26')).body.statement;
    expect(b.rows).toEqual([{ month: '2025-06', kind: 'monthly', grossPaise: R(77777), deductionsPaise: R(7777), netPaise: R(70000) }]);
    expect(b.employee.name).toBe('Bob');
    // Bob has nothing in Alice's other years.
    expect((await bob.agent.get('/api/v1/hr/me/salary-statement/2026-27')).status).toBe(404);
    expect((await bob.agent.get('/api/v1/hr/me/salary-statement/2026-27/pdf')).status).toBe(404);
    // Signed-in user with no HR profile.
    expect((await stranger.agent.get('/api/v1/hr/me/salary-statement/2025-26')).status).toBe(404);
    expect((await stranger.agent.get('/api/v1/hr/me/salary-statement/2025-26/pdf')).status).toBe(404);
    // No token.
    expect((await request(server).get('/api/v1/hr/me/salary-statement/2025-26/pdf')).status).toBe(401);
    // A revoked session.
    await User.updateOne({ _id: alice.user._id }, { $inc: { sessionVersion: 1 } });
    expect((await alice.agent.get('/api/v1/hr/me/salary-statement/2025-26')).status).toBe(401);
  });

  test('empty or malformed year → 404', async () => {
    for (const fy of ['2019-20', '2025-27', 'nope', '2025']) {
      expect((await alice.agent.get(`/api/v1/hr/me/salary-statement/${fy}`)).status).toBe(404);
      expect((await alice.agent.get(`/api/v1/hr/me/salary-statement/${fy}/pdf`)).status).toBe(404);
    }
  });

  test('PDF downloads with a clear file name', async () => {
    const r = await alice.agent.get('/api/v1/hr/me/salary-statement/2025-26/pdf').buffer(true).parse(pdfParser);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/application\/pdf/);
    expect(r.headers['cache-control']).toMatch(/no-store/);
    expect(r.headers['content-disposition']).toBe(`attachment; filename="Salary-statement-FY2025-26-${aliceP.employeeCode}.pdf"`);
    expect(r.body.slice(0, 4).toString()).toBe('%PDF');
  });
});
