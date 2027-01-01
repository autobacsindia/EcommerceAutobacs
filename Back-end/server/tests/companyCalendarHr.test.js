/**
 * HR's records on the company calendar: holidays, who is away, home days, the salary date.
 * Mostly about what one person can learn about another, and that only HR and admin change them.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrHoliday } = await import('../models/hr/HrHoliday.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: LeaveType } = await import('../models/hr/LeaveType.js');
const { default: OnDutyRequest } = await import('../models/hr/OnDutyRequest.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { salaryDateFor, salaryDatesIn } = await import('../services/hr/salaryDate.js');
const { isHoliday } = await import('../services/hr/leave/holidays.js');
const { calendarFacts, isHomeDay } = await import('../services/hr/attendance/calendar.js');
const { isCompanyHoliday, isCompanyHomeDay, setCompanyDays } = await import('../config/companyHolidays.js');
const { addDays, todayIST } = await import('../services/salesCalendar/when.js');
const { addDays2027, daysFor2027 } = await import('../scripts/add-company-days-2027.js');
const { runs } = await import('../services/companyCalendar/hrFacts.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { helpers } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const CAL = '/api/v1/staff/company-calendar';
const HR = '/api/v1/hr';
// Fixed far-off dates: Monday 6 to Friday 10 March 2028.
const [MON, TUE, WED] = ['2028-03-06', '2028-03-07', '2028-03-08'];
const feed = (who, from = '2028-03-01', to = '2028-03-31') => h.call(who, 'get', `${CAL}/?from=${from}&to=${to}`).expect(200).then((r) => r.body);
const only = async (who, category) => (await feed(who)).items.filter((i) => i.category === category);
let n = 0;
const CREATOR = new mongoose.Types.ObjectId();
const profile = async (who, team, over = {}) => { n += 1; return EmployeeProfile.create({ employeeCode: `AB-${n}`, status: 'active', name: who.user.name, user: who.id, team, joinDate: '2025-01-01', createdBy: CREATOR, ...over }); };
let casual;
const leave = (p, dates, over = {}) => { n += 1; return LeaveRequest.create({ number: `LV-${n}`, employee: p._id, leaveType: casual._id, from: dates[0], to: dates[dates.length - 1], halfDays: dates.length * 2, year: 2028, days: dates.map((date) => ({ date, halves: 2 })), paid: true, reason: 'secret dentist', clientRequestId: `cr-${n}`, status: 'approved', requestedBy: CREATOR, ...over }); };
const away = (p, dates, kind, over = {}) => { n += 1; return OnDutyRequest.create({ number: `OD-${n}`, kind, employee: p._id, from: dates[0], to: dates[dates.length - 1], session: 'full', days: dates.map((date) => ({ date, session: 'full' })), place: 'secret place', reason: 'secret reason', clientRequestId: `od-${n}`, status: 'approved', requestedBy: CREATOR, ...over }); };

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await Promise.all((await loadHrModels()).map((M) => M.init())); });
beforeEach(async () => {
  await FeatureFlag.updateOne({ app: 'team-panel', key: 'company-calendar' }, { $set: { enabled: true } }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel'));
  casual = await LeaveType.create({ code: 'CL', name: 'Casual leave', createdBy: CREATOR });
});
afterEach(async () => { setCompanyDays(); await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

/** Joe and Asha in accounts with their head, Pia in procurement, HR. Joe is on leave Mon-Tue and on duty Wed. */
async function office() {
  const joe = await h.member('accounts', 'Joe'); const asha = await h.member('accounts', 'Asha'); const pia = await h.member('procurement', 'Pia');
  const boss = await h.member('accounts', 'Boss'); await User.updateOne({ _id: boss.id }, { $set: { 'staff.isHead': true } });
  const hr = await h.member('hr', 'Hema');
  const joeP = await profile(joe, 'accounts');
  const ashaP = await profile(asha, 'accounts');
  await Promise.all([profile(pia, 'procurement'), profile(boss, 'accounts'), profile(hr, 'hr')]);
  const l = await leave(joeP, [MON, TUE]);
  await leave(joeP, [WED], { status: 'pending_hr' });
  const o = await away(joeP, [WED], 'on_duty');
  return { joe, asha, pia, boss, hr, joeP, ashaP, l, o };
}

describe('who is away: what each person learns', () => {
  it('own record and HR see the type, the head sees "On leave", a teammate only "Away", another team nothing', async () => {
    const { joe, asha, pia, boss, hr } = await office();
    const words = async (who) => (await only(who, 'leave')).map((i) => `${i.title} ${i.day}..${i.endDay}`);
    expect(await words(joe)).toEqual([`Me: Casual leave ${MON}..${TUE}`, `Me: On duty ${WED}..${WED}`]);
    expect(await words(hr)).toEqual([`Joe: Casual leave ${MON}..${TUE}`, `Joe: On duty ${WED}..${WED}`]);
    expect(await words(boss)).toEqual([`Joe: On leave ${MON}..${TUE}`, `Joe: On duty ${WED}..${WED}`]);
    expect(await words(asha)).toEqual([`Joe: Away ${MON}..${WED}`]); // one stretch: cannot tell leave from duty
    expect(await words(pia)).toEqual([]);
  });
  it('nothing in a teammate\'s answer gives the type, reason, place or request away', async () => {
    const { asha, l, o, joeP } = await office();
    const raw = JSON.stringify(await feed(asha));
    expect(raw).not.toMatch(/secret|Casual|on_duty|On duty|On leave|LV-|OD-|employeeId/i);
    expect(raw).not.toContain(String(l._id)); expect(raw).not.toContain(String(o._id));
    expect(raw).toContain(String(joeP._id)); // only a neutral key
  });
  it('home days say so to the team; a waiting or cancelled one shows to nobody', async () => {
    const { asha, joeP, hr } = await office();
    await away(joeP, ['2028-03-09'], 'work_from_home');
    await away(joeP, ['2028-03-10'], 'work_from_home', { status: 'pending_hr' });
    await away(joeP, ['2028-03-13'], 'work_from_home', { status: 'cancelled' });
    expect((await only(asha, 'home')).map((i) => `${i.title} ${i.day}`)).toEqual(['Joe: Working from home 2028-03-09']);
    expect(await only(hr, 'home')).toHaveLength(1);
  });
  it('no HR profile: the calendar still opens, with holidays', async () => {
    await HrHoliday.create({ date: MON, year: 2028, name: 'Holi', createdBy: CREATOR });
    const lone = await h.member('accounts');
    const res = await feed(lone);
    expect(res.missing).toEqual([]);
    expect(res.items.map((i) => i.title)).toEqual(['Holi', 'Salary date']);
  });
  it('days in a row join up; a gap or a half day does not', () => {
    const d = (date, half = false) => ({ date, half });
    expect(runs([d('2028-03-08'), d(MON), d(TUE), d('2028-03-09', true), d('2028-03-11')])).toEqual([
      { day: MON, endDay: WED, half: false }, { day: '2028-03-09', endDay: '2028-03-09', half: true }, { day: '2028-03-11', endDay: '2028-03-11', half: false },
    ]);
  });
});

describe('a home day for everyone', () => {
  const DAY = '2028-03-09';
  const add = (who, over = {}) => h.call(who, 'post', `${HR}/holidays`, { date: DAY, name: 'First Onam', kind: 'work_from_home', ...over });
  it('is a working day on the calendar, not a holiday; the holiday list leaves it out unless asked', async () => {
    const { hr, joe, joeP } = await office();
    const { body } = await add(hr, { optional: true }).expect(201);
    expect(body).toMatchObject({ holiday: { kind: 'work_from_home', optional: false }, onLeave: [] });
    expect(await only(joe, 'holiday')).toEqual([]);
    expect(await only(joe, 'home')).toEqual([expect.objectContaining({ title: 'First Onam', day: DAY, everyone: true, can: { edit: false } })]);
    const list = (q) => h.call(joe, 'get', `${HR}/holidays?year=2028${q}`).expect(200).then((r) => r.body.items.length);
    expect([await list(''), await list('&home=true')]).toEqual([0, 1]);
    expect([await isHoliday(DAY), await isHomeDay(joeP._id, DAY), await isHomeDay(joeP._id, MON)]).toEqual([false, true, false]);
    expect((await calendarFacts(joeP._id, DAY, DAY)).homeByDate.get(DAY)).toBe('full');
    expect([isCompanyHoliday(DAY), isCompanyHomeDay(DAY)]).toEqual([false, false]); // too far ahead for the clocks' copy
  });
  it('HR moves it, turns it into a holiday and removes it; others and an unknown kind are refused', async () => {
    const { hr, joe, joeP } = await office();
    await add(joe).expect(403);
    await add(hr, { kind: 'party' }).expect(400);
    let day = (await add(hr).expect(201)).body.holiday;
    const change = async (over) => { day = (await h.call(hr, 'patch', `${HR}/holidays/${day.id}`, { updatedAt: day.updatedAt, ...over }).expect(200)).body.holiday; return day; };
    expect(await change({ date: '2028-03-10' })).toMatchObject({ date: '2028-03-10', kind: 'work_from_home' }); // an app that sends no kind keeps it
    expect(await change({ kind: 'holiday' })).toMatchObject({ kind: 'holiday' });
    expect([await isHoliday('2028-03-10'), await isHomeDay(joeP._id, '2028-03-10')]).toEqual([true, false]);
    await h.call(hr, 'delete', `${HR}/holidays/${day.id}`).expect(200);
    expect(await isHoliday('2028-03-10')).toBe(false);
  });
});

describe('the copy the office clocks use', () => {
  it('follows HR at once: added, moved, removed; one site only does not close the company', async () => {
    const { hr } = await office();
    const [d1, d2, d3] = [5, 6, 7].map((k) => addDays(todayIST(), k));
    const { holiday } = (await h.call(hr, 'post', `${HR}/holidays`, { date: d1, name: 'New day' }).expect(201)).body;
    expect(isCompanyHoliday(d1)).toBe(true);
    await h.call(hr, 'patch', `${HR}/holidays/${holiday.id}`, { updatedAt: holiday.updatedAt, date: d2 }).expect(200);
    expect([isCompanyHoliday(d1), isCompanyHoliday(d2)]).toEqual([false, true]);
    await h.call(hr, 'delete', `${HR}/holidays/${holiday.id}`).expect(200);
    await h.call(hr, 'post', `${HR}/holidays`, { date: d2, name: 'Site day', sites: [String(new mongoose.Types.ObjectId())] }).expect(201);
    await h.call(hr, 'post', `${HR}/holidays`, { date: d3, name: 'Maybe', optional: true }).expect(201);
    expect([isCompanyHoliday(d2), isCompanyHoliday(d3)]).toEqual([false, false]);
  });
});

describe('scripts/add-company-days-2027.js', () => {
  it('a dry run writes nothing; run twice it adds each day once and sets the salary day', async () => {
    const { hr } = await office();
    const run = (over) => addDays2027({ actor: hr.user, log: () => {}, ...over });
    await HrHoliday.create({ date: '2027-12-25', year: 2027, name: 'Christmas', createdBy: CREATOR });
    expect(await run()).toMatchObject({ added: 13, kept: 1 });
    expect(daysFor2027().find((d) => d.date === '2027-09-11')).toMatchObject({ kind: 'holiday', name: expect.stringMatching(/to be decided/) });
    expect(await HrHoliday.countDocuments()).toBe(1);
    await run({ apply: true, firstOnam: 'work_from_home' });
    expect(await run({ apply: true })).toMatchObject({ added: 0, kept: 14, salaryDay: 5 });
    expect(await HrHoliday.countDocuments({ year: 2027 })).toBe(14);
    expect(await HrHoliday.findOne({ date: '2027-09-11' }).lean()).toMatchObject({ kind: 'work_from_home' });
    // The 5th; the Saturday before when it is a Sunday.
    expect((await salaryDatesIn('2027-08-01', '2027-10-31')).map((x) => x.date)).toEqual(['2027-08-05', '2027-09-04', '2027-10-05']);
  });
});

describe('holidays', () => {
  it('a holiday for one site shows only to people there, and to HR', async () => {
    const { joe, asha, hr, joeP } = await office();
    const site = new mongoose.Types.ObjectId();
    await EmployeeProfile.updateOne({ _id: joeP._id }, { $set: { workSites: [site] } });
    await HrHoliday.create({ date: WED, year: 2028, name: 'Site day', sites: [site], createdBy: CREATOR });
    expect(await only(joe, 'holiday')).toHaveLength(1);
    expect(await only(hr, 'holiday')).toHaveLength(1);
    expect(await only(asha, 'holiday')).toHaveLength(0);
  });
  it('HR adds and changes one, is told who is already on leave, and it is on the record; others are refused', async () => {
    const { hr, boss, joe } = await office();
    const res = await h.call(hr, 'post', `${HR}/holidays`, { date: MON, name: 'Holi' }).expect(201);
    expect(res.body.onLeave.map((p) => p.name)).toEqual(['Joe']);
    const { id, updatedAt } = res.body.holiday;
    for (const who of [boss, joe]) {
      await h.call(who, 'post', `${HR}/holidays`, { date: TUE, name: 'x' }).expect(403);
      await h.call(who, 'patch', `${HR}/holidays/${id}`, { updatedAt, name: 'x' }).expect(403);
    }
    const moved = await h.call(hr, 'patch', `${HR}/holidays/${id}`, { updatedAt, date: '2028-03-14' }).expect(200);
    expect(moved.body).toMatchObject({ holiday: { date: '2028-03-14', name: 'Holi', year: 2028 }, onLeave: [] });
    await h.call(hr, 'patch', `${HR}/holidays/${id}`, { updatedAt, name: 'Old copy' }).expect(409);
    const log = await HrAuditLog.findOne({ action: 'holiday.updated' }).lean();
    expect(log.changes).toEqual([expect.objectContaining({ field: 'date', from: MON, to: '2028-03-14' })]);
    expect(await LeaveRequest.countDocuments({ status: 'approved' })).toBe(1); // warned, nothing changed
    expect((await only(joe, 'holiday')).map((i) => [i.title, i.day, i.can.edit])).toEqual([['Holi', '2028-03-14', false]]);
  });
});

describe('the salary date', () => {
  const settings = { payday: 7, paydayOverrides: [{ month: '2028-05', date: '2028-05-09' }] };
  it.each([
    ['an ordinary day stays', '2028-03', [], '2028-03-07'],
    ['a holiday: the day before', '2028-03', ['2028-03-07'], '2028-03-06'],
    ['holidays back to a Sunday: the Saturday', '2028-03', ['2028-03-07', '2028-03-06'], '2028-03-04'],
    ['a Sunday: the Saturday', '2028-05', [], '2028-05-09'],
  ])('%s', (_n, month, closed, date) => expect(salaryDateFor(month, settings, new Set(closed)).date).toBe(date));
  it('a Sunday payday moves to Saturday when HR has not chosen a date', () => {
    expect(salaryDateFor('2028-05', { payday: 7 }, new Set())).toMatchObject({ date: '2028-05-06', chosen: false });
  });
  it('HR changes one month and puts it back; others are refused; no amounts anywhere', async () => {
    const { hr, joe, boss } = await office();
    const put = (who, body, month = '2028-03') => h.call(who, 'put', `${CAL}/salary/${month}`, body);
    expect((await only(joe, 'salary')).map((i) => i.day)).toEqual(['2028-03-07']);
    await put(joe, { date: '2028-03-09', was: '2028-03-07' }).expect(403);
    await put(boss, { date: '2028-03-09', was: '2028-03-07' }).expect(403);
    await put(hr, { date: '2028-03-29', was: '2028-03-07' }).expect(400);
    await put(hr, { date: '2028-03-09', was: '2028-03-05' }).expect(409);
    await put(hr, { date: 'soon', was: '2028-03-07' }).expect(400);
    await put(hr, { date: '2028-03-09', was: '2028-03-07' }).expect(200);
    await put(hr, { date: '2028-03-09', was: '2028-03-07' }).expect(200); // a second tap
    expect((await only(joe, 'salary')).map((i) => i.day)).toEqual(['2028-03-09']);
    expect(await HrAuditLog.countDocuments({ action: 'settings.updated' })).toBe(1);
    await put(hr, { date: null, was: '2028-03-09' }).expect(200);
    const [item] = await only(joe, 'salary');
    expect(item.day).toBe('2028-03-07');
    expect(JSON.stringify(item)).not.toMatch(/paise|amount|chosen/i);
  });
});

describe('home days for several people', () => {
  it('adds each once even when sent twice, says who was left out and why; HR only', async () => {
    const { hr, boss, joeP, ashaP } = await office();
    const body = { batchId: 'batch-0001', employeeIds: [String(joeP._id), String(ashaP._id)], from: MON, to: MON, reason: 'Office painting' };
    await h.call(boss, 'post', `${HR}/on-duty/home-days`, body).expect(403);
    const res = await h.call(hr, 'post', `${HR}/on-duty/home-days`, body).expect(200);
    expect(res.body.added.map((p) => p.name)).toEqual(['Asha']);
    expect(res.body.skipped).toEqual([expect.objectContaining({ name: 'Joe', why: expect.any(String) })]); // on leave
    await h.call(hr, 'post', `${HR}/on-duty/home-days`, body).expect(200);
    expect(await OnDutyRequest.countDocuments({ kind: 'work_from_home' })).toBe(1);
    await h.call(hr, 'post', `${HR}/on-duty/home-days`, { ...body, from: 'bad' }).expect(400);
    await h.call(hr, 'post', `${HR}/on-duty/home-days`, { ...body, employeeIds: [] }).expect(400);
  });
});

describe('the clash note', () => {
  const ask = (who, over = {}) => h.call(who, 'post', `${CAL}/clashes`, { kind: 'meeting', day: MON, audience: { mode: 'teams', teams: ['accounts'] }, ...over });
  it('names the holiday and who is away, never why; home days are no clash', async () => {
    const { boss, joe, ashaP } = await office();
    await HrHoliday.create({ date: MON, year: 2028, name: 'Holi', createdBy: CREATOR });
    await away(ashaP, [MON], 'work_from_home');
    const res = await ask(boss).expect(200);
    expect(res.body).toEqual({ success: true, holidays: [{ day: MON, name: 'Holi' }], away: ['Joe'] });
    await ask(joe).expect(403); // a whole team
  });
  it('a head cannot ask about another team; "everyone" lists nobody', async () => {
    const { boss, pia } = await office();
    await ask(boss, { audience: { mode: 'teams', teams: ['procurement'] } }).expect(403);
    await ask(boss, { kind: 'deadline', audience: { mode: 'people', people: [pia.id] } }).expect(403);
    await ask(boss, { audience: { mode: 'people', people: [pia.id] } }).expect(200);
    expect((await ask(await h.admin(), { audience: { mode: 'all' } }).expect(200)).body.away).toEqual([]);
  });
});

it('the year view: everyone on the staff reads the holidays of a year, and nothing else', async () => {
  const { joe, ashaP } = await office();
  await HrHoliday.create([{ date: MON, year: 2028, name: 'Holi', createdBy: CREATOR }, { date: '2028-05-01', year: 2028, name: 'Home day', kind: 'work_from_home', createdBy: CREATOR }, { date: '2029-01-26', year: 2029, name: 'Republic Day', createdBy: CREATOR }]);
  await away(ashaP, [MON], 'work_from_home');
  const get = (who, year) => h.call(who, 'get', `${CAL}/holidays?year=${year}`);
  expect((await get(joe, '2028').expect(200)).body.holidays).toEqual([{ day: MON, name: 'Holi', optional: false }]);
  await get(joe, 'x').expect(400);
  await get(null, '2028').expect(401);
});
