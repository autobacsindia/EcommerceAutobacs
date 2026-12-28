/**
 * Team leave clash (services/hr/leave/teamClash.js). Owner rule 2026-12-02:
 * two people of the same team may not be off on the same day without
 * management (admin) approval.
 *
 * What must hold:
 *   - overlap on any charged day (half days included) with a teammate's LIVE
 *     leave (pending or approved) → the request is accepted but goes to
 *     management: status pending_hr, needsManagement, team head skipped
 *   - other teams, non-overlapping days, weekly offs, rejected/cancelled
 *     teammate leave, exited teammates, no team → no clash, normal flow
 *   - the team head and HR cannot approve a clash request; an admin can
 *   - a clash that formed after apply (two people applying at once) is caught
 *     at approval: the approval is refused and the request goes to management
 *   - when the teammate's leave goes away, the clash shows as cleared and the
 *     normal HR approval works again
 *   - admins get one web push per clash request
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
const pushed = [];
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}),
  sendToUsers: async (recipients, message) => { pushed.push({ recipients, message }); return recipients.length; },
  sendTest: async () => ({ sent: 0 }),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { default: User } = await import('../models/User.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { findTeamClashes } = await import('../services/hr/leave/teamClash.js');

const PW = 'SecurePass123!';
let n = 0;
async function signIn(email) {
  const agent = request.agent(server);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect([res.status, res.status === 200 ? '' : JSON.stringify(res.body)]).toEqual([200, '']);
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  const csrf = x ? x.split(';')[0].split('=')[1] : '';
  return {
    get: (u) => agent.get(u),
    post: (u) => agent.post(u).set('X-XSRF-TOKEN', csrf),
    patch: (u) => agent.patch(u).set('X-XSRF-TOKEN', csrf),
  };
}
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, agent: await signIn(email), id: String(user._id) };
};
const team = (t, x = {}) => ({ team: t, active: true, ...x });
const cid = () => `c-${new mongoose.Types.ObjectId()}`;

// 2027-03-01 is a Monday; the default shift has Sunday off.
describe('HR leave: team clash needs management approval', () => {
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

  let admin; let hr; let ravi; let priya; let procHead; let sam; let loner; let noTeam;
  let raviP; let priyaP; let types;
  const byCode = (c) => types.find((t) => t.code === c);

  beforeEach(async () => {
    pushed.length = 0;
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    admin = await makeUser('Owner', 'admin');
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    ravi = await makeUser('Ravi', 'staff', team('procurement'));
    priya = await makeUser('Priya', 'staff', team('procurement'));
    procHead = await makeUser('Proc Head', 'staff', team('procurement', { isHead: true }));
    sam = await makeUser('Sam', 'staff', team('sales'));
    loner = await makeUser('Lone', 'staff', team('marketing'));
    noTeam = await makeUser('Nobody', 'staff', team('sales'));
    const mk = async (who) => (await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2025-01-01' })).body.employee;
    raviP = await mk(ravi);
    priyaP = await mk(priya);
    await mk(procHead);
    await mk(sam);
    await mk(loner);
    // A profile with no team snapshot (e.g. onboarded before a team was set).
    await EmployeeProfile.updateOne({ _id: (await mk(noTeam)).id }, { $set: { team: '' } });
    await mk(hr);
    for (const t of [
      { code: 'CL', name: 'Casual', annualQuotaHalfDays: 16 },
      { code: 'LOP', name: 'Unpaid', paid: false, allowNegative: true },
    ]) {
      expect((await hr.agent.post('/api/v1/hr/leave-types').send(t)).status).toBe(201);
    }
    types = (await hr.agent.get('/api/v1/hr/leave-types')).body.items;
    expect((await hr.agent.post('/api/v1/hr/leave/grants').send({ year: 2027 })).status).toBe(200);
  });

  const apply = (who, body) => who.agent.post('/api/v1/hr/me/leave').send({ clientRequestId: cid(), leaveType: byCode('CL').id, ...body });
  const decide = (who, r, decision = 'approved', note = '') => who.agent.post(`/api/v1/hr/leave/${r.id}/decide`).send({ decision, rev: r.rev, note });
  const fresh = async (who, r) => (await who.agent.get(`/api/v1/hr/leave/${r.id}`)).body.request;

  test('overlap with a teammate\'s PENDING leave → accepted, flagged, head skipped; admins notified once', async () => {
    const first = await apply(ravi, { from: '2027-03-03', to: '2027-03-05' });
    expect(first.status).toBe(201);
    expect(first.body.request).toMatchObject({ status: 'pending_head', needsManagement: false });

    const second = await apply(priya, { from: '2027-03-05', to: '2027-03-09' });
    expect(second.status).toBe(201);
    expect(second.body.request).toMatchObject({ status: 'pending_hr', approver: null, needsManagement: true });
    expect(second.body.request.teamClash).toMatchObject({ team: 'procurement', teamName: 'Procurement' });
    expect(second.body.request.teamClash.with).toEqual([expect.objectContaining({ name: 'Ravi', dates: ['2027-03-05'] })]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].recipients).toEqual([{ userId: admin.id, url: '/hr/leave' }]);
    expect(pushed[0].message.body).toMatch(/Priya \(Procurement\).*Ravi is also off/);
  });

  test('phone alert: the head for a normal request; only the admin for a clash, also when it is found at approval', async () => {
    const ownerP = (await hr.agent.post('/api/v1/hr/employees').send({ name: 'Owner', user: admin.id, joinDate: '2025-01-01' })).body.employee;
    const headP = await EmployeeProfile.findOne({ user: procHead.user._id }).lean();
    const alerts = async () => (await HrNotification.find({ type: 'approval_waiting' }).sort({ _id: 1 }).lean());
    const a = (await apply(ravi, { from: '2027-03-24', to: '2027-03-24', reason: 'Private matter' })).body.request;
    let rows = await alerts();
    expect(rows.map((r) => String(r.employee))).toEqual([String(headP._id)]);
    expect(rows[0]).toMatchObject({ title: 'Leave waiting for your answer', body: 'Ravi asked for leave: 24 Mar.', path: '/approvals' });

    await apply(priya, { from: '2027-03-24', to: '2027-03-24' });
    rows = await alerts();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ body: 'Priya asked for leave: 24 Mar. A teammate is also off then.' });
    expect(String(rows[1].employee)).toBe(String(ownerP.id));

    expect((await decide(procHead, await fresh(admin, a))).body.code).toBe('TEAM_CLASH');
    rows = await alerts();
    expect(rows).toHaveLength(3);
    expect(String(rows[2].employee)).toBe(String(ownerP.id));
  });

  test('half days on the same date clash; an APPROVED teammate leave clashes too', async () => {
    const r = (await apply(ravi, { from: '2027-03-10', to: '2027-03-10', firstHalfOnly: true })).body.request;
    const ok = await decide(procHead, r);
    expect(ok.status).toBe(200);
    expect((await decide(hr, ok.body.request)).body.request.status).toBe('approved');
    const p = await apply(priya, { from: '2027-03-10', to: '2027-03-10', secondHalfOnly: true });
    expect(p.body.request).toMatchObject({ needsManagement: true, status: 'pending_hr' });
  });

  test('no clash: other team, non-overlapping days, weekly off only, team of one, no team', async () => {
    await apply(ravi, { from: '2027-03-15', to: '2027-03-15' });
    await apply(ravi, { from: '2027-03-16', to: '2027-03-16' });
    // Priya's Fri–Sun ends on Sunday 2027-03-14, a weekly off; Ravi is off Mon/Tue: no shared day.
    for (const [who, from, to] of [[sam, '2027-03-15', '2027-03-15'], [priya, '2027-03-12', '2027-03-14'], [loner, '2027-03-15', '2027-03-15'], [noTeam, '2027-03-15', '2027-03-15']]) {
      const r = await apply(who, { from, to });
      expect([r.status, r.body.request?.needsManagement]).toEqual([201, false]);
    }
    expect(pushed).toHaveLength(0);
  });

  test('rejected / cancelled teammate leave and exited teammates never count', async () => {
    const a = (await apply(ravi, { from: '2027-03-17', to: '2027-03-17' })).body.request;
    expect((await decide(procHead, a, 'rejected', 'busy week')).status).toBe(200);
    const b = (await apply(ravi, { from: '2027-03-18', to: '2027-03-18' })).body.request;
    expect((await ravi.agent.post(`/api/v1/hr/me/leave/${b.id}/cancel`).send({})).status).toBe(200);
    await apply(ravi, { from: '2027-03-19', to: '2027-03-19' });
    await EmployeeProfile.updateOne({ _id: raviP.id }, { $set: { status: 'exited' } });
    const p = await apply(priya, { from: '2027-03-17', to: '2027-03-19' });
    expect(p.body.request.needsManagement).toBe(false);
  });

  test('head and HR cannot approve a clash request; HR may reject; the admin can approve', async () => {
    await apply(ravi, { from: '2027-03-22', to: '2027-03-22' });
    const p = (await apply(priya, { from: '2027-03-22', to: '2027-03-22' })).body.request;
    // pending_hr: a head has no step on it at all.
    expect((await decide(procHead, p)).status).toBe(404);
    const byHr = await decide(hr, p);
    expect(byHr.status).toBe(403);
    expect(byHr.body.message).toMatch(/management/i);
    const adminOk = await decide(admin, await fresh(admin, p));
    expect(adminOk.status).toBe(200);
    expect(adminOk.body.request.status).toBe('approved');

    const q = (await apply(priya, { from: '2027-03-22', to: '2027-03-22', leaveType: byCode('LOP').id })).body;
    // her own approved leave overlaps → 409 from the normal own-overlap rule, unchanged
    expect(q.success).toBe(false);
  });

  test('HR may reject a clash request', async () => {
    await apply(ravi, { from: '2027-03-23', to: '2027-03-23' });
    const p = (await apply(priya, { from: '2027-03-23', to: '2027-03-23' })).body.request;
    const r = await decide(hr, p, 'rejected', 'Ravi is off that day');
    expect([r.status, r.body.request?.status]).toEqual([200, 'rejected']);
  });

  test('race: both applied before either saw the other → caught at approval, sent to management', async () => {
    const a = (await apply(ravi, { from: '2027-03-24', to: '2027-03-24' })).body.request;
    // Simulate the lost race: Priya's row is written as if Ravi's did not exist yet.
    const b = (await apply(priya, { from: '2027-03-24', to: '2027-03-24' })).body.request;
    await LeaveRequest.updateOne({ _id: b.id }, { $set: { needsManagement: false, teamClash: null, status: 'pending_head', approver: procHead.user._id } });
    await LeaveRequest.updateOne({ _id: a.id }, { $set: { needsManagement: false } });
    pushed.length = 0;

    const headTry = await decide(procHead, await fresh(admin, a));
    expect(headTry.status).toBe(409);
    expect(headTry.body.code).toBe('TEAM_CLASH');
    expect(headTry.body.message).toMatch(/Priya.*management/);
    const now = await fresh(admin, a);
    expect(now).toMatchObject({ status: 'pending_hr', needsManagement: true, decisions: [] });
    expect(now.teamClashNow.map((c) => c.name)).toEqual(['Priya']);
    expect(pushed).toHaveLength(1);

    // Both approvers racing on the two requests: neither gets through without an admin.
    const bNow = await fresh(admin, b);
    const [x, y] = await Promise.all([decide(hr, now), decide(procHead, bNow)]);
    expect([x.status, y.status].sort()).toEqual([403, 409]);
    expect(await LeaveRequest.countDocuments({ status: 'approved' })).toBe(0);
  });

  test('clash cleared: teammate cancels → shows cleared, HR approves normally', async () => {
    const a = (await apply(ravi, { from: '2027-03-25', to: '2027-03-25' })).body.request;
    const p = (await apply(priya, { from: '2027-03-25', to: '2027-03-25' })).body.request;
    expect((await hr.agent.get('/api/v1/hr/leave/inbox')).body.items.find((i) => i.id === p.id).teamClashNow).toHaveLength(1);
    await ravi.agent.post(`/api/v1/hr/me/leave/${a.id}/cancel`).send({});
    const row = (await hr.agent.get('/api/v1/hr/leave/inbox')).body.items.find((i) => i.id === p.id);
    expect(row).toMatchObject({ needsManagement: true, teamClashNow: [] });
    expect(row.teamClash.with[0].name).toBe('Ravi');
    expect((await decide(hr, row)).body.request.status).toBe('approved');
  });

  test('preview before submit: who is off, no reasons; same answer as submit', async () => {
    await apply(ravi, { from: '2027-03-29', to: '2027-03-30', reason: 'private family matter' });
    const q = (from, to) => priya.agent.get(`/api/v1/hr/me/leave/team-clash?leaveType=${byCode('CL').id}&from=${from}&to=${to}`);
    const hit = await q('2027-03-30', '2027-03-31');
    expect(hit.status).toBe(200);
    expect(hit.body).toMatchObject({ needsManagement: true, teamName: 'Procurement', clashes: [{ name: 'Ravi', dates: ['2027-03-30'], status: 'pending_head' }] });
    expect(JSON.stringify(hit.body)).not.toMatch(/private/);
    expect((await q('2027-03-31', '2027-03-31')).body).toMatchObject({ needsManagement: false, clashes: [] });
    expect((await q('2027-03-31', '2027-03-30')).status).toBe(400);
    expect((await request(server).get('/api/v1/hr/me/leave/team-clash')).status).toBe(401);
  });

  test('findTeamClashes batches many requests in one evaluation', async () => {
    await apply(ravi, { from: '2027-04-05', to: '2027-04-06' });
    const out = await findTeamClashes([
      { key: 'p', employeeId: priyaP.id, team: 'procurement', dates: ['2027-04-06', '2027-04-07'] },
      { key: 'r', employeeId: raviP.id, team: 'procurement', dates: ['2027-04-06'] },
      { key: 'x', employeeId: priyaP.id, team: '', dates: ['2027-04-06'] },
    ]);
    expect(out.get('p').map((c) => c.dates)).toEqual([['2027-04-06']]);
    expect(out.get('r')).toEqual([]); // own leave is the overlap rule's job
    expect(out.get('x')).toEqual([]);
  });
});
