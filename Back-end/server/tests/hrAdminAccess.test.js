/**
 * Admin runs HR when HR is away: the same access as HR, nobody else gains any.
 *
 * What must hold:
 *   - every /hr management route lets Admin and HR through, and refuses a team
 *     head, an employee, a customer (403/404) and a signed-out visitor (401).
 *     The routes are read from the router itself, so a new one is covered (or
 *     fails here) the day it is added
 *   - payroll approval and payments stay admin-only
 *   - HR and Admin deciding the same leave at the same moment: one wins, one 409
 *   - the history names the right person and what they were acting as, pages with
 *     no repeats, and never shows a salary figure, an applicant or to non-HR
 *   - HR and Admin panels are told to refresh after a saved change, not a refused one
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.setTimeout(180000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const publishWork = jest.fn();
const realLive = await import('../services/liveWork.js');
jest.unstable_mockModule('../services/liveWork.js', () => ({ ...realLive, publishWork, default: { ...realLive.default, publishWork } }));

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
// One listener on 127.0.0.1 for the file (see hrLeave.test.js: supertest port collisions).
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const { forgetHrPeople } = await import('../middleware/hrLive.js');
const { default: hrRouter } = await import('../routes/hr/index.js');
const { default: User } = await import('../models/User.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: LeaveType } = await import('../models/hr/LeaveType.js');
const { default: JobApplication } = await import('../models/JobApplication.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { actionText, changeLines } = await import('../services/hr/historyText.js');
const { helpers } = await import('./helpers/calendarStaff.js');

const h = helpers(server, User);
const HR = '/api/v1/hr';
const FAKE = String(new mongoose.Types.ObjectId());
let codes = 0;
const profile = (who, over = {}) => {
  codes += 1;
  return EmployeeProfile.create({
    employeeCode: `AB-${codes}`, status: 'active', name: who.user.name, user: who.id, team: who.user.staff?.team || 'sales', joinDate: '2025-01-01', createdBy: who.id, ...over,
  });
};

const pendingLeave = async (joe) => {
  const p = await profile(joe);
  const type = await LeaveType.create({ code: 'LOP', name: 'Unpaid', paid: false, allowNegative: true, annualQuotaHalfDays: 0, createdBy: joe.id });
  return LeaveRequest.create({
    number: `LV-${codes}`, employee: p._id, leaveType: type._id, from: '2027-03-01', to: '2027-03-01', halfDays: 2, year: 2027, paid: false,
    days: [{ date: '2027-03-01', halves: 2 }], reason: 'Family', clientRequestId: `leave-${codes}-abcdef`, status: 'pending_hr', requestedBy: joe.id,
  });
};

/** [method, path] for every route under /hr, straight from the router. */
function hrRoutes(router = hrRouter) {
  return router.stack.flatMap((l) => {
    if (l.route) return Object.keys(l.route.methods).map((m) => [m, l.route.path]);
    return l.handle?.stack ? hrRoutes(l.handle) : [];
  });
}
const fill = (path) => path.replace(':month', '2026-02').replace(':date', '2026-02-02').replace(/:\w+/g, FAKE);
const key = ([m, p]) => `${m.toUpperCase()} ${p}`;

// A person's own pages: signed-in staff, whatever their team.
const isOwn = ([, p]) => p === '/me' || p.startsWith('/me/');
// Open to staff on purpose: reference lists, a head's own team, and removed overtime (410 / empty).
const STAFF_MAY_OPEN = new Set(['GET /leave-types', 'GET /holidays', 'GET /overtime/pending',
  'GET /team/calendar', // who in MY team is off, never why; another team's is proved closed below
  'POST /attendance/:dayId/overtime/decide', 'POST /employees/:employeeId/attendance/:date/overtime']);
// A team head has these for their OWN team, whatever team they ask for (proved below).
const HEAD_OWN_TEAM = new Set(['GET /team/today', 'GET /team/today/people', 'GET /leave/inbox', 'GET /on-duty/inbox', 'GET /early-leave/inbox', 'GET /attendance/today', 'GET /attendance-reasons']);
const ADMIN_ONLY = new Set(['POST /payroll/:month/approve', 'POST /payroll/:month/reopen', 'POST /payroll/:month/payouts']);

beforeAll(async () => { await dbHandler.connect(); await Promise.all((await loadHrModels()).map((M) => M.init())); });
beforeEach(() => { publishWork.mockClear(); forgetHrPeople(); });
afterAll(async () => {
  await new Promise((r) => { server.close(r); });
  await dbHandler.closeDatabase();
  cronService?.shutdown?.(); adaptiveThrottlingService?.shutdown?.();
});

const all = hrRoutes();
const manage = all.filter((r) => !isOwn(r));
// Well-formed requests, so a refusal is about WHO asks and not about a missing field.
const QUERY = '?team=accounts&group=not_in&from=2027-03-01&to=2027-03-31';
const BODY = { decision: 'approved', rev: 0, note: 'Checking access' };
const statuses = async (who, routes, body = {}) => {
  const out = {};
  for (const r of routes) {
    const path = HR + fill(r[1]);
    out[key(r)] = (await h.call(who, r[0], r[0] === 'get' ? path + QUERY : path, r[0] === 'get' ? undefined : body)).status;
  }
  return out;
};
const pick = (o, bad) => Object.entries(o).filter(([k, s]) => bad(s, k)).map(([k, s]) => `${k} ${s}`);

describe('who may use HR', () => {
  test('the router was read (not an empty list that proves nothing)', () => {
    expect(manage.length).toBeGreaterThan(80);
    expect(all.map(key)).toEqual(expect.arrayContaining(['GET /employees', 'POST /leave/:id/decide', 'GET /history']));
  });

  test('signed out: 401 on every route', async () => {
    // A dead token reaches the sign-in check; with no token at all a write is stopped
    // one step earlier (the CSRF check, 403). Neither is ever let in.
    expect(pick(await statuses({ token: 'not-a-session' }, all), (s) => s !== 401)).toEqual([]);
    expect(pick(await statuses(null, all.filter((r) => r[0] === 'get')), (s) => s !== 401)).toEqual([]);
  });

  test('Admin gets through everywhere', async () => {
    expect(pick(await statuses(await h.admin('Ada'), manage), (s) => s === 401 || s === 403 || s >= 500)).toEqual([]);
  });

  test('HR gets through everywhere except payroll approval and payments', async () => {
    const got = await statuses(await h.member('hr', 'Hema'), manage);
    expect(pick(got, (s, k) => !ADMIN_ONLY.has(k) && (s === 401 || s === 403 || s >= 500))).toEqual([]);
    for (const k of ADMIN_ONLY) expect([k, got[k]]).toEqual([k, 403]);
  });

  test.each([
    ['an employee', () => h.member('sales', 'Joe')],
    ['a team head', () => h.head('Boss')],
    ['a customer', () => h.customer()],
  ])('%s is refused on every management route', async (name, make) => {
    const who = await make();
    if (who.user.role === 'staff') await profile(who);
    const closed = manage.filter((r) => !STAFF_MAY_OPEN.has(key(r)) && !(name === 'a team head' && HEAD_OWN_TEAM.has(key(r))));
    expect(pick(await statuses(who, closed, BODY), (s) => ![403, 404].includes(s))).toEqual([]);
  });

  test('a real request of another team: an employee, that team\'s outsider head and a customer cannot read or decide it', async () => {
    const [joe, peer, head, customer] = [await h.member('accounts', 'Joe'), await h.member('accounts', 'Pia'), await h.head('Boss'), await h.customer()];
    const leave = await pendingLeave(joe);
    await profile(peer); await profile(head);
    for (const who of [peer, head, customer]) {
      expect([403, 404]).toContain((await h.call(who, 'get', `${HR}/leave/${leave._id}`)).status);
      expect([403, 404]).toContain((await h.call(who, 'post', `${HR}/leave/${leave._id}/decide`, BODY)).status);
    }
    await h.call(joe, 'post', `${HR}/leave/${leave._id}/decide`, BODY).expect(404); // nor their own
    expect((await LeaveRequest.findById(leave._id).lean()).status).toBe('pending_hr');
    const day = '2027-03-01';
    await LeaveRequest.updateOne({ _id: leave._id }, { $set: { status: 'approved' } });
    for (const path of ['/leave/inbox', `/attendance/today?date=${day}`, '/attendance-reasons', '/history', `/team/today${QUERY}`, `/team/today/people${QUERY}`, `/team/calendar${QUERY}`]) {
      const seen = JSON.stringify((await h.call(head, 'get', HR + path)).body);
      expect([path, /Joe|Pia/.test(seen)]).toEqual([path, false]);
    }
    const sales = await h.member('sales', 'Sam'); await profile(sales);
    expect(JSON.stringify((await h.call(sales, 'get', `${HR}/team/calendar${QUERY}`).expect(200)).body)).not.toMatch(/Joe|Pia/);
    // The same page does show Joe to the Admin, so the line above is not an empty page.
    expect(JSON.stringify((await h.call(await h.admin('Ada'), 'get', `${HR}/team/calendar${QUERY}`).expect(200)).body)).toMatch(/Joe/);
  });
});

describe('HR and Admin together', () => {
  test('deciding the same leave at once: one decision, one 409, one history row naming the winner', async () => {
    const [hr, admin, joe] = [await h.member('hr', 'Hema'), await h.admin('Ada'), await h.member('accounts', 'Joe')];
    const leave = await pendingLeave(joe);
    const send = (who, decision) => h.call(who, 'post', `${HR}/leave/${leave._id}/decide`, { decision, rev: leave.rev ?? 0, note: 'Not this week' });
    const [a, b] = await Promise.all([send(hr, 'approved'), send(admin, 'rejected')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);

    const won = a.status === 200 ? { name: 'Hema', role: 'HR', status: 'approved' } : { name: 'Ada', role: 'Admin', status: 'rejected' };
    expect((await LeaveRequest.findById(leave._id).lean()).status).toBe(won.status);
    const { items } = (await h.call(admin, 'get', `${HR}/history`).expect(200)).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ text: `Leave ${won.status}`, actorName: won.name, actorRole: won.role, employee: { name: 'Joe' } });
    // The employee sees the one outcome.
    const mine = (await h.call(joe, 'get', `${HR}/me/leave`).expect(200)).body;
    expect(JSON.stringify(mine)).toContain(`"status":"${won.status}"`);
  });

  test('an Admin change is what HR and the employee read next; HR saving the old copy gets 409', async () => {
    const [hr, admin, joe] = [await h.member('hr', 'Hema'), await h.admin('Ada'), await h.member('accounts', 'Joe')];
    const p = await profile(joe);
    const seen = (await h.call(hr, 'get', `${HR}/employees/${p._id}`).expect(200)).body.employee;
    await h.call(admin, 'patch', `${HR}/employees/${p._id}`, { rev: seen.rev, designation: 'Store lead' }).expect(200);
    expect((await h.call(hr, 'get', `${HR}/employees/${p._id}`)).body.employee.designation).toBe('Store lead');
    expect((await h.call(joe, 'get', `${HR}/me`)).body.employee.designation).toBe('Store lead');
    await h.call(hr, 'patch', `${HR}/employees/${p._id}`, { rev: seen.rev, designation: 'Old idea' }).expect(409);
  });

  test('both panels are told to refresh after a saved change, never after a refused one', async () => {
    const [hr, admin, joe] = [await h.member('hr', 'Hema'), await h.admin('Ada'), await h.member('accounts', 'Joe')];
    await h.call(joe, 'post', `${HR}/holidays`, { date: '2027-03-22', name: 'Holi' }).expect(403);
    await h.call(admin, 'post', `${HR}/holidays`, {}).expect(400);
    await h.call(admin, 'get', `${HR}/holidays`).expect(200);
    await new Promise((r) => { setTimeout(r, 100); });
    expect(publishWork).not.toHaveBeenCalled();
    await h.call(admin, 'post', `${HR}/holidays`, { date: '2027-03-22', name: 'Holi' }).expect(201);
    for (let i = 0; i < 40 && !publishWork.mock.calls.length; i += 1) await new Promise((r) => { setTimeout(r, 25); });
    expect(publishWork).toHaveBeenCalledTimes(1);
    const [people, what] = publishWork.mock.calls[0];
    expect(what).toBe('hr');
    expect([...people].sort()).toEqual([hr.id, admin.id].sort());
    // The next change does not look the people up again (a whole company clocks in at once).
    const ops = [];
    mongoose.set('debug', (coll, method) => ops.push(`${coll}.${method}`));
    try {
      await h.call(admin, 'post', `${HR}/holidays`, { date: '2027-03-23', name: 'Holi two' }).expect(201);
      for (let i = 0; i < 40 && publishWork.mock.calls.length < 2; i += 1) await new Promise((r) => { setTimeout(r, 25); });
    } finally { mongoose.set('debug', false); }
    expect(publishWork).toHaveBeenCalledTimes(2);
    expect(ops).not.toContain('staffdepartures.aggregate');
  });
});

describe('HR history', () => {
  test('pages newest first with no repeats or gaps, for everyone and for one person', async () => {
    const admin = await h.admin('Ada');
    const joe = await profile(await h.member('accounts', 'Joe'));
    const at = Date.now();
    // Rows share times on purpose: a tie must not repeat or skip.
    await HrAuditLog.insertMany(Array.from({ length: 23 }, (_, i) => ({
      action: 'employee.updated', entity: 'EmployeeProfile', subject: i % 2 ? joe._id : null, reason: `r${i}`, createdAt: new Date(at + Math.floor(i / 5) * 1000),
    })));
    const walk = async (qs) => {
      const got = []; let cursor = null;
      do {
        const { items, nextCursor } = (await h.call(admin, 'get', `${HR}/history?limit=4${qs}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).expect(200)).body;
        got.push(...items.map((x) => x.reason)); cursor = nextCursor;
      } while (cursor);
      return got;
    };
    expect(await walk('')).toEqual(Array.from({ length: 23 }, (_, i) => `r${22 - i}`));
    expect(await walk(`&employee=${joe._id}`)).toEqual(Array.from({ length: 11 }, (_, i) => `r${21 - 2 * i}`));
    await h.call(admin, 'get', `${HR}/history?employee=abc`).expect(404);
    await h.call(admin, 'get', `${HR}/history?employee[$ne]=x`).expect(404);
    expect((await h.call(admin, 'get', `${HR}/history?cursor=junk`).expect(200)).body.items.length).toBe(23);
  });

  test('hiring changes are kept, without the applicant', async () => {
    const [hr, admin] = [await h.member('hr', 'Hema'), await h.admin('Ada')];
    const a = await JobApplication.create({ roleTitle: 'Service Advisor', fullName: 'Asha Applicant', city: 'Pune', email: 'asha@example.test', whatYouBring: 'Ten years.' });
    await h.call(admin, 'patch', `/api/v1/careers/admin/applications/${a._id}`, { status: 'reviewing', adminNotes: 'Call Asha on Monday' }).expect(200);
    await h.call(admin, 'patch', `/api/v1/careers/admin/applications/${a._id}`, { status: 'reviewing' }).expect(200); // nothing changed
    await h.call(hr, 'post', '/api/v1/careers/admin/postings', { title: 'Parts Lead', department: 'Parts' }).expect(201);
    const { items } = (await h.call(hr, 'get', `${HR}/history`).expect(200)).body;
    expect(items.map((x) => [x.text, x.actorName, x.actorRole])).toEqual([['Job added', 'Hema', 'HR'], ['Job application changed', 'Ada', 'Admin']]);
    expect(items[1].changes).toEqual(['Job: Service Advisor', 'Status: new → reviewing', 'Notes changed']);
    expect(JSON.stringify(await HrAuditLog.find().lean())).not.toMatch(/asha/i);
  });

  test('words: known, request steps, and an action nobody has worded yet', () => {
    expect(actionText('leave.hr_approved')).toBe('Leave approved');
    expect(actionText('on_duty.head_rejected')).toBe('On-duty rejected by the team head');
    expect(actionText('work_from_home.added')).toBe('Work from home added for the employee');
    expect(actionText('desk.moved_up')).toBe('Desk moved up');
    expect(actionText('constructor')).toBe('Constructor');
    expect(changeLines([
      { field: 'status', from: 'pending_hr', to: 'approved' }, { field: 'pan', from: '••••', to: '••••' },
      { field: 'manager', from: null, to: FAKE }, { field: 'audience', from: 'x', to: { a: 1 } }, { field: 'note', from: 'old', to: '' },
      { field: 'employeeCount', from: 4, to: 4 }, // nothing moved: not listed
    ])).toEqual(['Status: pending hr → approved', 'PAN changed', 'Manager changed', 'Audience changed', 'Note removed (was old)']);
  });
});
