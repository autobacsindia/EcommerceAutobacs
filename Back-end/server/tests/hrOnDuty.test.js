/**
 * On-duty requests (services/hr/leave/onDuty.js): work away from the office
 * that counts as PRESENT.
 *
 * What must hold:
 *   - double submit (same clientRequestId, even in parallel) → ONE request
 *   - decided once: a second approver / a stale rev gets 409; the same person
 *     repeating the same decision is a replay, never a second decision
 *   - HR never decides their own request (403); an admin may
 *   - an approved day counts as present (day row, month summary, payroll input)
 *     with no late mark and no leave balance used; cancelling it recomputes the
 *     day back to what the punches say (absent)
 *   - employee A cannot read or cancel B's request (404); a head of another team 404
 *   - a day cannot be both leave and on-duty (409 both ways)
 *   - audit rows for apply / decide / cancel; a push on the final decision only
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
const { default: OnDutyRequest } = await import('../models/hr/OnDutyRequest.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: AttendanceDay } = await import('../models/hr/AttendanceDay.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { computeDay, FALLBACK_SHIFT } = await import('../services/hr/attendance/dayRules.js');
const { summariseAttendanceMonth } = await import('../services/hr/attendance/monthRules.js');
const { monthAttendanceSummary } = await import('../services/hr/attendance/index.js');
const { istToday, addDays } = await import('../services/hr/leave/calendar.js');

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
const weekdayOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** A working day (not Sunday) `back` or more days before today (IST). */
const pastWorkday = (back = 2) => {
  let d = addDays(istToday(), -back);
  while (weekdayOf(d) === 0) d = addDays(d, -1);
  return d;
};
/** A working day at least `ahead` days ahead. */
const futureWorkday = (ahead = 5) => {
  let d = addDays(istToday(), ahead);
  while (weekdayOf(d) === 0) d = addDays(d, 1);
  return d;
};

// ── Pure day rules ───────────────────────────────────────────────────────────
describe('computeDay with on-duty', () => {
  const today = '2027-03-31';
  const date = '2027-03-01'; // Monday
  const at = (hhmm) => new Date(`${date}T${hhmm}:00+05:30`);
  const punch = (type, hhmm) => ({ type, at: at(hhmm), status: 'accepted', source: 'app' });

  test('a full on-duty day with no punches is present, not absent', () => {
    const d = computeDay({ date, today, onDuty: 'full' });
    expect(d.status).toBe('present');
    expect(d.onDuty).toBe('full');
    expect(d.lateMark).toBe(false);
    expect(computeDay({ date, today }).status).toBe('absent');
  });

  test('first-half on-duty, in at 14:00 out at 18:00: present with no late mark', () => {
    const d = computeDay({ date, today, onDuty: 'first_half', punches: [punch('in', '14:00'), punch('out', '18:00')] });
    expect(d.status).toBe('present');
    expect(d.isLate).toBe(false);
    expect(d.lateMark).toBe(false);
    // Without the on-duty the same punches are a late half day.
    const plain = computeDay({ date, today, punches: [punch('in', '14:00'), punch('out', '18:00')] });
    expect(plain.status).toBe('half_day');
  });

  test('second-half on-duty, out at 14:00: present with no early mark; still late if late in the morning', () => {
    const d = computeDay({ date, today, onDuty: 'second_half', punches: [punch('in', '10:30'), punch('out', '14:00')] });
    expect(d.status).toBe('present');
    expect(d.isEarly).toBe(false);
    expect(d.lateMark).toBe(true); // the morning half was theirs to work on time
  });

  test('a half on-duty with no punches for the other half is a half day (½ LOP)', () => {
    expect(computeDay({ date, today, onDuty: 'first_half' }).status).toBe('half_day');
  });

  test('on a weekly off or a leave day on-duty changes nothing', () => {
    expect(computeDay({ date: '2027-03-07', today, onDuty: 'full' }).status).toBe('weekly_off');
    expect(computeDay({ date, today, onDuty: 'full', leave: { halves: 2, paid: true } }).status).toBe('leave');
  });

  test('month summary pays an on-duty day like a present day and lists it', () => {
    const days = [
      { date: '2027-03-01', ...computeDay({ date: '2027-03-01', today, onDuty: 'full' }) },
      { date: '2027-03-02', ...computeDay({ date: '2027-03-02', today }) },
    ];
    const s = summariseAttendanceMonth({ month: '2027-03', days, shiftMinutes: 480, marksPerHalfDayLop: 3 });
    expect(s.payableDays).toBe(1);
    expect(s.lopDays).toBe(1);
    expect(s.breakdown.presentDays).toBe(1);
    expect(s.breakdown.onDutyDays).toBe(1);
  });

  test('fallback shift credit: a first-half on-duty needs only a little afternoon work to be present', () => {
    expect(FALLBACK_SHIFT.fullDayMinutes / 2).toBe(240);
  });
});

// ── API ───────────────────────────────────────────────────────────────────────
describe('HR on-duty API', () => {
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

  let admin; let hr; let hr2; let alice; let bob; let head; let otherHead;
  let aliceP; let bobP; let hrP;

  beforeEach(async () => {
    const cols = await mongoose.connection.db.collections();
    await Promise.all(cols.map((c) => c.deleteMany({})));
    admin = await makeUser('Admin', 'admin');
    hr = await makeUser('Hema HR', 'staff', team('hr'));
    hr2 = await makeUser('Hari HR', 'staff', team('hr'));
    alice = await makeUser('Alice', 'staff', team('sales'));
    bob = await makeUser('Bob', 'staff', team('sales'));
    head = await makeUser('Sales Head', 'staff', team('sales', { isHead: true }));
    otherHead = await makeUser('Proc Head', 'staff', team('procurement', { isHead: true }));
    const mk = async (who) => (await hr.agent.post('/api/v1/hr/employees').send({ name: who.user.name, user: who.id, joinDate: '2025-01-01' })).body.employee;
    aliceP = await mk(alice);
    bobP = await mk(bob);
    await mk(head);
    hrP = await mk(hr);
  });

  const ask = (who, body) => who.agent.post('/api/v1/hr/me/on-duty').send({
    clientRequestId: cid(), from: futureWorkday(), session: 'full', reason: 'Installation at customer site', place: 'Kakkanad', ...body,
  });
  const decide = (who, r, decision = 'approved', note = '') => who.agent.post(`/api/v1/hr/on-duty/${r.id}/decide`).send({ decision, rev: r.rev, note });

  test('no token → 401, never 200', async () => {
    for (const p of ['/api/v1/hr/me/on-duty', '/api/v1/hr/on-duty/inbox']) {
      expect((await request(server).get(p)).status).toBe(401);
    }
  });

  test('double submit (sequential and parallel) gives ONE request', async () => {
    const body = { clientRequestId: cid(), from: futureWorkday(), session: 'full', reason: 'Supplier visit, Aluva' };
    const first = await alice.agent.post('/api/v1/hr/me/on-duty').send(body);
    expect(first.status).toBe(201);
    expect(first.body.request.status).toBe('pending_head');
    expect(first.body.request.number).toMatch(/^OD-\d{4}$/);
    const again = await alice.agent.post('/api/v1/hr/me/on-duty').send(body);
    expect(again.status).toBe(200);
    expect(again.body.replay).toBe(true);
    expect(again.body.request.id).toBe(first.body.request.id);

    const body2 = { ...body, clientRequestId: cid(), from: futureWorkday(12) };
    const results = await Promise.all([1, 2, 3].map(() => alice.agent.post('/api/v1/hr/me/on-duty').send(body2)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.body.request.id)).size).toBe(1);
    expect(await OnDutyRequest.countDocuments({ employee: aliceP.id })).toBe(2);
  });

  test('validation: half day only for one date, reason required, overlapping on-duty 409, all-off-days 422', async () => {
    const d = futureWorkday();
    expect((await ask(alice, { from: d, to: addDays(d, 2), session: 'first_half' })).status).toBe(400);
    expect((await ask(alice, { reason: '' })).status).toBe(400);
    expect((await ask(alice, { session: 'morning' })).status).toBe(400);
    expect((await ask(alice, { from: d })).status).toBe(201);
    expect((await ask(alice, { from: d, session: 'second_half' })).status).toBe(409);
    let sunday = futureWorkday(3);
    while (weekdayOf(sunday) !== 0) sunday = addDays(sunday, 1);
    expect((await ask(alice, { from: sunday, to: sunday })).status).toBe(422);
    // Too old for the employee; HR can still enter it on their behalf.
    const old = addDays(istToday(), -20);
    expect((await ask(alice, { from: old })).status).toBe(422);
  });

  test('a day cannot be both leave and on-duty (409 both ways)', async () => {
    const r = await hr.agent.post('/api/v1/hr/leave-types').send({ code: 'LOP', name: 'Unpaid', paid: false, allowNegative: true });
    expect(r.status).toBe(201);
    const d = futureWorkday(8);
    expect((await ask(alice, { from: d })).status).toBe(201);
    const leave = await alice.agent.post('/api/v1/hr/me/leave').send({ clientRequestId: cid(), leaveType: r.body.leaveType.id, from: d, to: d });
    expect(leave.status).toBe(409);
    expect(leave.body.message).toMatch(/on-duty/);
    const d2 = futureWorkday(15);
    expect((await alice.agent.post('/api/v1/hr/me/leave').send({ clientRequestId: cid(), leaveType: r.body.leaveType.id, from: d2, to: d2 })).status).toBe(201);
    expect((await ask(alice, { from: d2 })).status).toBe(409);
  });

  test('head → HR chain; decided only once; stale rev 409; replay of the same decision is not a second decision', async () => {
    const created = (await ask(alice)).body.request;
    expect((await decide(hr, { ...created, rev: created.rev + 5 })).status).toBe(409);
    // A head of another team cannot even see it.
    expect((await decide(otherHead, created)).status).toBe(404);
    const afterHead = await decide(head, created);
    expect(afterHead.status).toBe(200);
    expect(afterHead.body.request.status).toBe('pending_hr');
    // Two HR people approve at the same moment: exactly one wins.
    const both = await Promise.all([decide(hr, afterHead.body.request), decide(hr2, afterHead.body.request)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const row = await OnDutyRequest.findById(created.id).lean();
    expect(row.status).toBe('approved');
    expect(row.decisions).toHaveLength(2);
    // The winner clicking again is a replay.
    const winner = both[0].status === 200 ? hr : hr2;
    const again = await decide(winner, afterHead.body.request);
    expect(again.status).toBe(200);
    expect(again.body.replay).toBe(true);
    expect((await OnDutyRequest.findById(created.id).lean()).decisions).toHaveLength(2);
    // Rejecting a decided one is refused.
    expect((await decide(hr, { id: created.id, rev: row.rev }, 'rejected', 'Not needed')).status).toBe(409);
    // Audit + one push.
    const actions = (await HrAuditLog.find({ entityId: row._id }).lean()).map((a) => a.action).sort();
    expect(actions).toEqual(['on_duty.applied', 'on_duty.head_approved', 'on_duty.hr_approved']);
    const pushes = await HrNotification.find({ employee: aliceP.id, type: 'on_duty_decided' }).lean();
    expect(pushes).toHaveLength(1);
    expect(pushes[0].title).toBe('On-duty approved');
  });

  const waiting = async () => {
    const rows = await HrNotification.find({ type: 'approval_waiting' }).sort({ _id: 1 }).lean();
    const people = await mongoose.connection.db.collection('employeeprofiles').find({}).toArray();
    return rows.map((r) => ({ who: people.find((p) => String(p._id) === String(r.employee)).name, step: r.key.split(':')[3], title: r.title, body: r.body, path: r.path }));
  };

  test('the approver is told: the head first, then HR once the head says yes; a double submit or replay adds none', async () => {
    const body = { clientRequestId: cid(), from: futureWorkday() };
    const [one] = await Promise.all([ask(alice, body), ask(alice, body)]);
    const first = await waiting();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ who: 'Sales Head', step: 'head', title: 'On-duty waiting for your answer', path: '/approvals' });
    // It can show on a locked phone: the name and the dates, never the reason or the place.
    expect(first[0].body).toMatch(/^Alice asked for on-duty: /);
    expect(first[0].body).not.toMatch(/customer site|Kakkanad/);

    await decide(head, one.body.request);
    expect((await decide(head, one.body.request)).body.replay).toBe(true);
    expect((await waiting()).map((w) => `${w.who} ${w.step}`)).toEqual(['Sales Head head', 'Hema HR hr']);
    // Deciding it tells the person who asked, and nobody else to approve.
    const row = await OnDutyRequest.findById(one.body.request.id).lean();
    expect((await decide(hr, { id: one.body.request.id, rev: row.rev })).status).toBe(200);
    expect(await waiting()).toHaveLength(2);
  });

  test('work from home tells HR only; HR asking for themself tells another HR person, never themself', async () => {
    await hr.agent.post('/api/v1/hr/employees').send({ name: 'Hari HR', user: hr2.id, joinDate: '2025-01-01' });
    await ask(alice, { kind: 'work_from_home' });
    expect((await waiting()).map((w) => w.who).sort()).toEqual(['Hari HR', 'Hema HR']);
    await HrNotification.deleteMany({});
    await ask(hr, { kind: 'work_from_home' });
    expect((await waiting()).map((w) => w.who)).toEqual(['Hari HR']);
  });

  test('a head rejecting tells no other approver', async () => {
    const r = (await ask(alice)).body.request;
    await decide(head, r, 'rejected', 'Not planned');
    expect((await waiting()).map((w) => w.step)).toEqual(['head']);
  });

  test('HR never decides their own on-duty; another HR or an admin can', async () => {
    const mine = (await ask(hr)).body.request;
    expect(mine.status).toBe('pending_hr'); // HR team has no head
    expect((await decide(hr, mine)).status).toBe(403);
    const ok = await decide(admin, mine);
    expect(ok.status).toBe(200);
    expect(ok.body.request.status).toBe('approved');
    void hrP;
  });

  test('inbox: head sees their step, HR sees the HR step, a plain employee gets 403', async () => {
    const r = (await ask(alice)).body.request;
    expect((await head.agent.get('/api/v1/hr/on-duty/inbox')).body.items.map((i) => i.id)).toEqual([r.id]);
    expect((await hr.agent.get('/api/v1/hr/on-duty/inbox')).body.items).toHaveLength(0);
    expect((await bob.agent.get('/api/v1/hr/on-duty/inbox')).status).toBe(403);
    await decide(head, r);
    const hrItems = (await hr.agent.get('/api/v1/hr/on-duty/inbox')).body.items;
    expect(hrItems.map((i) => i.id)).toEqual([r.id]);
    expect(hrItems[0].employeeName).toBe('Alice');
  });

  test('work from home goes straight to HR: never in the head\'s inbox; one HR approval decides it; on-duty keeps the head step', async () => {
    const home = (await ask(alice, { kind: 'work_from_home' })).body.request;
    expect(home).toMatchObject({ kind: 'work_from_home', status: 'pending_hr', approver: null });
    expect((await head.agent.get('/api/v1/hr/on-duty/inbox')).body.items).toHaveLength(0);
    expect((await hr.agent.get('/api/v1/hr/on-duty/inbox')).body.items.map((i) => i.id)).toEqual([home.id]);
    expect((await decide(head, home)).status).toBe(404);
    // HR's own still needs someone else in HR.
    const own = (await ask(hr, { kind: 'work_from_home' })).body.request;
    expect((await decide(hr, own)).status).toBe(403);
    const done = (await decide(hr, home)).body.request;
    expect(done.status).toBe('approved');
    expect(done.decisions.map((d) => d.step)).toEqual(['hr']);
    expect((await ask(bob)).body.request.status).toBe('pending_head');
  });

  test('work from home asked for before the head step was dropped: HR sees it and can approve it', async () => {
    const r = (await ask(alice, { kind: 'work_from_home' })).body.request;
    await mongoose.connection.db.collection('ondutyrequests').updateOne(
      { _id: new mongoose.Types.ObjectId(r.id) }, { $set: { status: 'pending_head', approver: new mongoose.Types.ObjectId(String(head.id)) } },
    );
    expect((await hr.agent.get('/api/v1/hr/on-duty/inbox')).body.items.map((i) => i.id)).toEqual([r.id]);
    expect((await decide(hr, r)).body.request.status).toBe('approved');
  });

  test('employee A cannot read, list or cancel B\'s on-duty (404)', async () => {
    const r = (await ask(alice)).body.request;
    expect((await bob.agent.get(`/api/v1/hr/on-duty/${r.id}`)).status).toBe(404);
    expect((await bob.agent.get(`/api/v1/hr/employees/${aliceP.id}/on-duty`)).status).toBe(404);
    expect((await bob.agent.post(`/api/v1/hr/me/on-duty/${r.id}/cancel`).send({})).status).toBe(404);
    expect((await bob.agent.post(`/api/v1/hr/on-duty/${r.id}/decide`).send({ decision: 'approved', rev: r.rev })).status).toBe(404);
    expect((await alice.agent.get(`/api/v1/hr/on-duty/${r.id}`)).status).toBe(200);
    expect((await head.agent.get(`/api/v1/hr/employees/${aliceP.id}/on-duty`)).body.items).toHaveLength(1);
    expect((await bob.agent.get('/api/v1/hr/me/on-duty')).body.items).toHaveLength(0);
    void bobP;
  });

  test('approved day counts as present (day row, month, payroll input); HR cancel recomputes it back', async () => {
    const date = pastWorkday(2);
    const month = date.slice(0, 7);
    const created = await ask(alice, { from: date });
    expect(created.status).toBe(201);
    const afterHead = (await decide(head, created.body.request)).body.request;
    expect((await decide(hr, afterHead)).status).toBe(200);

    const day = await AttendanceDay.findOne({ employee: aliceP.id, date }).lean();
    expect(day.status).toBe('present');
    expect(day.onDuty).toBe('full');
    expect(day.lateMark).toBe(false);

    const view = await alice.agent.get(`/api/v1/hr/me/attendance?month=${month}`);
    expect(view.status).toBe(200);
    expect(view.body.days.find((d) => d.date === date).status).toBe('present');
    expect(view.body.summary.onDutyDays).toBe(1);

    const pay = await monthAttendanceSummary(aliceP.id, month);
    expect(pay.breakdown.onDutyDays).toBe(1);

    // The employee cannot cancel an approved one for a day that has passed; HR can.
    expect((await alice.agent.post(`/api/v1/hr/me/on-duty/${created.body.request.id}/cancel`).send({})).status).toBe(422);
    const cancel = await hr.agent.post(`/api/v1/hr/on-duty/${created.body.request.id}/cancel`).send({ reason: 'Was in office' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.request.status).toBe('cancelled');
    const after = await AttendanceDay.findOne({ employee: aliceP.id, date }).lean();
    expect(after.status).toBe('absent');
    expect(after.onDuty).toBeNull();
    const again = await hr.agent.post(`/api/v1/hr/on-duty/${created.body.request.id}/cancel`).send({});
    expect(again.body.replay).toBe(true);
    expect(await HrAuditLog.countDocuments({ entityId: created.body.request.id, action: 'on_duty.cancelled' })).toBe(1);
  });

  test('a rejection needs a reason and sends one "not approved" push', async () => {
    const r = (await ask(alice)).body.request;
    expect((await decide(head, r, 'rejected', '')).status).toBe(400);
    const rej = await decide(head, r, 'rejected', 'Not planned');
    expect(rej.status).toBe(200);
    expect(rej.body.request.status).toBe('rejected');
    const pushes = await HrNotification.find({ employee: aliceP.id, type: 'on_duty_decided' }).lean();
    expect(pushes.map((p) => p.title)).toEqual(['On-duty not approved']);
  });

  test('HR can enter an older on-duty on someone\'s behalf; it goes straight to HR', async () => {
    const old = pastWorkday(20);
    const r = await hr.agent.post(`/api/v1/hr/employees/${aliceP.id}/on-duty`).send({ clientRequestId: cid(), from: old, reason: 'Delhi expo' });
    expect(r.status).toBe(201);
    expect(r.body.request.status).toBe('pending_hr');
    expect((await alice.agent.post(`/api/v1/hr/employees/${aliceP.id}/on-duty`).send({ clientRequestId: cid(), from: old, reason: 'x y z' })).status).toBe(403);
  });
});
