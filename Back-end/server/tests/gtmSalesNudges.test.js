/**
 * GTM sales reminders (services/gtmSales): no sale in 3 workdays, and the month-end
 * countdown against the TEAM's target. Under test: the day counting (Sundays, holidays,
 * leave, India's month edges), once-only under repeat and overlapping runs, who hears,
 * the team total, and who may read the figures.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: SalesNudge } = await import('../models/SalesNudge.js');
const { default: HrHoliday } = await import('../models/hr/HrHoliday.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: SalesTargetConfig } = await import('../models/SalesTargetConfig.js');
const { dueAlert, monthEnd, workdaysSince } = await import('../services/gtmSales/calendar.js');
const { runSalesNudges } = await import('../services/gtmSales/nudges.js');
const { monthForPanel } = await import('../services/gtmSales/progress.js');
const { DEFAULT_OFFICE } = await import('../config/followUp.js');
const { describe: phoneLine } = await import('../services/workspacePush/kinds.js');

jest.setTimeout(60000);
const ist = (s) => new Date(`${s}+05:30`);
const office = (...holidays) => ({ ...DEFAULT_OFFICE, holidays: new Set(holidays) });
let n = 0;
let sent;
const deps = {
  send: async (to, m) => { sent.push({ user: String(to[0].userId), title: m.title, body: m.body }); },
  notify: async ([l]) => { lines.push(l); },
};
let lines;
const run = (at) => runSalesNudges(ist(at), deps);
const about = (user, re) => sent.filter((s) => s.user === String(user._id) && re.test(s.title));
const NO_SALE = /No sale closed/;
const MONTH = /days left|Last day/;

const person = (staff = {}, over = {}) => {
  n += 1;
  return User.create({ name: `P${n}`, email: `nudge${n}@autobacs.test`, phone: `92000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role: 'staff', createdAt: ist('2026-01-01T00:00:00'), staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff }, ...over });
};
const sale = (user, at, totalAmount = 1000, paymentStatus = 'paid') => Order.collection.insertOne({ _id: new mongoose.Types.ObjectId(), salesUser: user._id, totalAmount, paymentStatus, listDate: ist(at), createdAt: ist('2026-01-05T10:00:00') });
const oid = () => new mongoose.Types.ObjectId();
async function leave(user, dates, halves = 2) {
  const employee = oid();
  await EmployeeProfile.collection.insertOne({ _id: employee, user: user._id, name: user.name, status: 'active', employeeCode: `N${n += 1}` });
  await LeaveRequest.collection.insertOne({ employee, number: `LV-${n += 1}`, from: dates[0], to: dates[dates.length - 1], status: 'approved', days: dates.map((date) => ({ date, halves })) });
}

beforeAll(() => dbHandler.connect());
beforeEach(() => { sent = []; lines = []; });
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

describe('the days (pure)', () => {
  it('days left count today, for every month length, on India time', () => {
    for (const [at, left, month] of [
      ['2026-12-22T00:00:00', 10, '2026-12'], ['2026-11-21T12:00:00', 10, '2026-11'], ['2027-02-19T12:00:00', 10, '2027-02'],
      ['2028-02-20T12:00:00', 10, '2028-02'], ['2026-12-31T23:59:59', 1, '2026-12'], ['2027-01-01T00:00:00', 31, '2027-01'],
    ]) expect(monthEnd(ist(at))).toMatchObject({ daysLeft: left, month });
  });

  it('alerts at 10, 5 and 2 days; one on a Sunday or holiday goes out the workday before', () => {
    const at = (d) => dueAlert(ist(`2026-12-${d}T10:00:00`), office());
    // December 2026: the 5-day alert is Sunday 27th, so Saturday 26th.
    expect(['21', '22', '25', '26', '29', '30', '31'].map(at)).toEqual([null, 10, 10, 5, 5, 2, 2]);
    expect(dueAlert(ist('2026-12-21T10:00:00'), office('2026-12-22'))).toBe(10);
  });

  it('counts whole workdays between, without Sundays, holidays and leave', () => {
    const mon = ist('2026-12-07T19:00:00');
    expect(workdaysSince(mon, ist('2026-12-10T10:00:00'), office())).toBe(2);
    expect(workdaysSince(mon, ist('2026-12-11T10:00:00'), office())).toBe(3);
    expect(workdaysSince(ist('2026-12-11T10:00:00'), ist('2026-12-14T10:00:00'), office())).toBe(1); // Friday → Monday: Saturday only
    expect(workdaysSince(mon, ist('2026-12-11T10:00:00'), office('2026-12-09'))).toBe(2);
    expect(workdaysSince(mon, ist('2026-12-11T10:00:00'), office(), new Set(['2026-12-08']))).toBe(2);
    expect(workdaysSince(mon, mon, office())).toBe(0);
  });
});

describe('no sale in 3 workdays', () => {
  it('paid on Monday, nothing Tuesday to Thursday: told on Friday, once, and again 3 workdays later', async () => {
    const a = await person();
    await sale(a, '2026-12-07T19:00:00');
    await run('2026-12-10T10:00:00');
    expect(sent).toHaveLength(0);
    await Promise.all([run('2026-12-11T10:00:00'), run('2026-12-11T10:00:00'), run('2026-12-11T10:00:01')]);
    await run('2026-12-11T10:15:00');
    await run('2026-12-14T10:00:00');
    expect(sent).toEqual([{ user: String(a._id), title: 'No sale closed in 3 working days', body: expect.stringContaining('7 December') }]);
    expect(phoneLine(lines[0])).toMatchObject({ group: 'leads', path: '/leads' });
    await run('2026-12-15T10:00:00');
    expect(sent.map((s) => s.title)).toEqual(['No sale closed in 3 working days', 'No sale closed in 6 working days']);
  });

  it('a new sale starts the count again; an unpaid order does not', async () => {
    const [a, b] = [await person(), await person()];
    for (const u of [a, b]) await sale(u, '2026-12-07T19:00:00');
    await sale(a, '2026-12-10T12:00:00');
    await sale(b, '2026-12-10T12:00:00', 1000, 'pending');
    await run('2026-12-11T10:00:00');
    expect(sent.map((s) => s.user)).toEqual([String(b._id)]);
  });

  it('holidays and full leave days do not count, half days do; nobody is told while on leave', async () => {
    const [a, b] = [await person(), await person()];
    for (const u of [a, b]) await sale(u, '2026-12-07T19:00:00');
    await leave(a, ['2026-12-09', '2026-12-11']);
    await leave(b, ['2026-12-09'], 1);
    await run('2026-12-11T10:00:00');
    expect(sent.map((s) => s.user)).toEqual([String(b._id)]);
    await HrHoliday.create({ date: '2026-12-12', year: 2026, name: 'Test day', createdBy: oid() });
    await run('2026-12-14T10:00:00'); // a: Tuesday and Thursday only
    expect(about(a, NO_SALE)).toHaveLength(0);
    await run('2026-12-15T10:00:00');
    expect(about(a, NO_SALE)).toHaveLength(1);
  });

  it('someone who never sold counts from the first run, or the day they joined', async () => {
    const old = await person();
    await run('2026-12-07T10:00:00');
    const joined = await person({}, { createdAt: ist('2026-12-09T10:00:00') });
    await run('2026-12-10T10:00:00');
    expect(sent).toHaveLength(0);
    await run('2026-12-11T10:00:00');
    expect(sent.map((s) => s.user)).toEqual([String(old._id)]);
    expect(sent[0].body).not.toMatch(/last sale/);
    await run('2026-12-14T10:00:00');
    expect(about(joined, NO_SALE)).toHaveLength(1);
  });

  it('sellers only, in office hours only', async () => {
    const people = [await person({ team: 'accounts', subRole: undefined }), await person({ subRole: 'support' }), await person({ active: false }), await person({}, { role: 'admin', staff: undefined }), await person()];
    for (const u of people) await sale(u, '2026-12-01T12:00:00');
    await run('2026-12-11T09:45:00');
    await run('2026-12-13T12:00:00');
    expect(sent).toHaveLength(0);
    await run('2026-12-11T17:45:00');
    expect(sent.map((s) => s.user)).toEqual([String(people[4]._id)]);
  });
});

describe('month end, against the team target', () => {
  it('10, 5 and 2 days: the team\'s figures and the person\'s own, once each', async () => {
    const [a, b] = [await person(), await person()];
    await sale(a, '2026-12-21T12:00:00', 600000);
    await sale(b, '2026-12-21T12:00:00', 274524);
    await sale(a, '2026-11-30T23:59:59', 999999); // last month
    await run('2026-12-21T12:15:00');
    expect(about(a, MONTH)).toHaveLength(0);
    for (const at of ['22T10:00', '22T10:15', '23T10:00', '26T10:00', '28T10:00', '30T10:00', '31T10:00']) await run(`2026-12-${at}:00`);
    expect(about(a, MONTH).map((s) => s.title)).toEqual(['10 days left in December', '6 days left in December', '2 days left in December']);
    expect(about(a, MONTH)[0].body).toBe('The GTM team has sold ₹8,74,524 of ₹40,00,000. ₹31,25,476 to go. Your own sales: ₹6,00,000.');
    expect(about(b, MONTH)).toHaveLength(3);
  });

  it('a missed run is caught up with the latest alert only', async () => {
    const a = await person();
    await run('2026-12-28T11:30:00');
    expect(about(a, MONTH).map((s) => s.title)).toEqual(['4 days left in December']);
  });

  it('the team reaches the target: one well done each, then no more countdown', async () => {
    const [a, b] = [await person(), await person()];
    await SalesTargetConfig.create({ _id: 'default', monthlyTeamSales: 500000 });
    await sale(a, '2026-12-21T12:00:00', 500000);
    for (const at of ['21T12:15', '22T10:00', '28T10:00']) await run(`2026-12-${at}:00`);
    for (const u of [a, b]) {
      expect(about(u, /reached ₹5,00,000/)).toHaveLength(1);
      expect(about(u, MONTH)).toHaveLength(0);
    }
  });

  it('sales of someone who left GTM still count for the team; other teams\' do not', async () => {
    const [me, left, other] = [await person(), await person({ active: false }), await person({ team: 'marketing', subRole: undefined })];
    await sale(left, '2026-12-10T12:00:00', 5000);
    await sale(other, '2026-12-10T12:00:00', 7000);
    await sale(me, '2026-12-01T00:00:00', 100);
    expect(await monthForPanel(me, ist('2026-12-28T12:00:00'))).toMatchObject({ month: '2026-12', daysLeft: 4, countdown: true, target: 4000000, done: 5100, left: 3994900, reached: false, me: { sales: 1, value: 100 } });
    expect(await monthForPanel(me, ist('2026-12-21T12:00:00'))).toMatchObject({ countdown: false });
  });

  it('one failed send does not stop the others, and is not sent twice', async () => {
    await person();
    await person();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    let first = true;
    const send = async (...args) => { if (first) { first = false; throw new Error('push down'); } return deps.send(...args); };
    const out = await runSalesNudges(ist('2026-12-22T10:00:00'), { ...deps, send });
    expect(out.monthEnd).toBe(1);
    jest.restoreAllMocks();
    await run('2026-12-22T10:15:00');
    expect(sent).toHaveLength(1);
    expect(await SalesNudge.countDocuments({ _id: /^month_end/ })).toBe(2);
  });
});

describe('GET /staff/sales-activity/month and the target', () => {
  const BASE = '/api/v1/staff/sales-activity';
  async function login(role, staff) {
    const u = await person(staff, { role, passwordHash: await bcrypt.hash('SecurePass123!', 4), ...(staff ? {} : { staff: undefined }) });
    const res = await request(app).post('/api/v1/auth/login').send({ email: u.email, password: 'SecurePass123!' });
    const token = res.headers['set-cookie'].find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
    return { Authorization: `Bearer ${token}` };
  }

  it('GTM and the admin only; the admin has no "own"; totals only', async () => {
    const exec = await login('staff', {});
    const res = await request(app).get(`${BASE}/month`).set(exec).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['countdown', 'daysLeft', 'done', 'left', 'me', 'month', 'noSale', 'reached', 'success', 'target']);
    expect((await request(app).get(`${BASE}/month`).set(await login('admin')).expect(200)).body.me).toBeNull();
    await request(app).get(`${BASE}/month`).set(await login('staff', { team: 'accounts', subRole: undefined })).expect(403);
    await request(app).get(`${BASE}/month`).set(await login('customer')).expect(403);
  });

  it('only the admin changes the monthly target', async () => {
    const [admin, exec] = [await login('admin'), await login('staff', {})];
    await request(app).put(`${BASE}/target`).set(exec).send({ monthlyTeamSales: 1 }).expect(403);
    for (const bad of [0, 1.5, 1_000_000_001, 'x']) await request(app).put(`${BASE}/target`).set(admin).send({ monthlyTeamSales: bad }).expect(400);
    const res = await request(app).put(`${BASE}/target`).set(admin).send({ monthlyTeamSales: 4500000 }).expect(200);
    expect(res.body.target).toMatchObject({ monthlyTeamSales: 4500000, dailyFollowUps: 50 });
    expect((await request(app).get(`${BASE}/month`).set(exec).expect(200)).body.target).toBe(4500000);
  });
});
