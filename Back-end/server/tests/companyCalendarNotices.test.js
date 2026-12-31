/**
 * Company calendar messages: who is told what, once; several edits are one message; quiet hours;
 * nobody but admins while the calendar is switched off. Nothing here leaves the machine.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const web = [];
const pushMock = {
  pushConfigured: () => false, publicKey: () => null, cleanSubscription: (x) => x, subscribe: async () => ({}), unsubscribe: async () => ({}), sendTest: async () => ({ sent: 0 }),
  sendToUsers: async (to, message) => { if (pushMock.broken) throw new Error('down'); for (const r of to) web.push({ user: String(r.userId), url: r.url, ...message }); return to.length; },
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, sendToUsers: (...a) => pushMock.sendToUsers(...a), default: pushMock }));
const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue, getSearchSyncQueue: () => mockQueue,
  variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(), enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: CompanyEvent } = await import('../models/CompanyEvent.js');
const { default: CompanyNotice } = await import('../models/CompanyNotice.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrNotification } = await import('../models/hr/HrNotification.js');
const { default: LeaveRequest } = await import('../models/hr/LeaveRequest.js');
const { default: OnDutyRequest } = await import('../models/hr/OnDutyRequest.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { runCompanyNotices, runCompanyReminders } = await import('../services/companyCalendar/notices.js');
const { sendTime } = await import('../services/companyCalendar/quiet.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const CAL = '/api/v1/staff/company-calendar';
const CREATOR = new mongoose.Types.ObjectId();
let n = 0;
const profile = (who, over = {}) => { n += 1; return EmployeeProfile.create({ employeeCode: `AB-${n}`, status: 'active', name: who.user.name, user: who.id, team: who.user.staff?.team || 'accounts', joinDate: '2025-01-01', createdBy: CREATOR, ...over }); };
const make = async (who, over = {}) => { n += 1; return (await h.call(who, 'post', `${CAL}/events`, { clientId: `form-${n}-abcdef`, kind: 'meeting', title: 'Review', day: workDay(5), startTime: '11:00', endTime: '12:00', audience: { mode: 'all' }, reminderMin: null, ...over }).expect(201)).body.event; };
const edit = async (who, e, over) => (await h.call(who, 'patch', `${CAL}/events/${e.id}`, { rev: e.rev, ...over }).expect(200)).body.event;
const people = (...who) => ({ mode: 'people', people: who.map((p) => p.id) });
/** 1 pm IST tomorrow: past the wait, outside quiet hours. */
const noon = (days = 1) => new Date(`${dayFrom(days)}T07:30:00Z`);
const heard = (who) => web.filter((m) => m.user === who.id).map((m) => m.title);
const clear = () => { web.length = 0; };
const setSwitch = async (enabled) => {
  for (const a of ['team-panel', 'rv-team']) {
    await FeatureFlag.updateOne({ app: a, key: 'company-calendar' }, { $set: { enabled } }, { upsert: true });
    await cacheService.delete(featureCacheKey(a));
  }
};

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await Promise.all((await loadHrModels()).map((M) => M.init())); });
beforeEach(async () => { clear(); pushMock.broken = false; await setSwitch(true); });
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

describe('notices of changes', () => {
  it('a new event: everyone it is for hears once, on both apps; the maker and others do not', async () => {
    const [owner, joe, pia] = [await h.admin('Owner'), await h.member('accounts', 'Joe'), await h.member('procurement', 'Pia')];
    await Promise.all([profile(joe), profile(pia)]);
    const e = await make(owner, { audience: { mode: 'teams', teams: ['accounts'] } });
    expect(await runCompanyNotices(new Date())).toMatchObject({ sent: 0 }); // the five minutes are not over
    await Promise.all([runCompanyNotices(noon()), runCompanyNotices(noon())]);
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['New meeting: Review']);
    expect(web[0]).toMatchObject({ url: `/team/company-calendar?event=${e.id}`, body: expect.stringContaining('11:00 am to 12:00 pm. Added by Owner') });
    expect(heard(owner)).toEqual([]); expect(heard(pia)).toEqual([]);
    expect(await HrNotification.find().lean()).toEqual([expect.objectContaining({ type: 'calendar', path: `/calendar/${e.id}`, title: 'New meeting: Review' })]);
    expect(await CompanyNotice.countDocuments()).toBe(0);
  });
  it('several edits together are one message about where it ended up; made and cancelled at once is none', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    let e = await make(owner);
    await runCompanyNotices(noon()); clear();
    e = await edit(owner, e, { startTime: '14:00', endTime: '15:00' });
    e = await edit(owner, e, { startTime: '16:00', endTime: '17:00' });
    const gone = await make(owner, { title: 'Oops' });
    await h.call(owner, 'post', `${CAL}/events/${gone.id}/cancel`, { rev: 0 }).expect(200);
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['New time: Review']);
    expect(web[0].body).toContain('4:00 pm to 5:00 pm');
    clear(); // moved and moved back: nothing happened
    e = await edit(owner, e, { startTime: '10:00' }); await edit(owner, e, { startTime: '16:00' });
    await runCompanyNotices(noon());
    expect(web).toEqual([]);
  });
  it('cancelled with the reason; someone taken off is told, without a link; someone added sees it as new', async () => {
    const [owner, joe, asha] = [await h.admin(), await h.member('accounts', 'Joe'), await h.member('accounts', 'Asha')];
    let e = await make(owner, { audience: people(joe) });
    await runCompanyNotices(noon()); clear();
    e = await edit(owner, e, { audience: people(asha) });
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['You are no longer on: Review']); expect(web.find((m) => m.user === joe.id).url).toBe('/team/company-calendar');
    expect(heard(asha)).toEqual(['New meeting: Review']);
    clear();
    await h.call(owner, 'post', `${CAL}/events/${e.id}/cancel`, { rev: e.rev, note: 'Rain' }).expect(200);
    await runCompanyNotices(noon());
    expect(heard(asha)).toEqual(['Cancelled: Review']); expect(web[0].body).toContain('Rain'); expect(heard(joe)).toEqual([]);
  });
  it('one date of a series: says which date, and that the others stay', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const day = workDay(5);
    const e = await make(owner, { day, repeat: 'weekly' });
    await runCompanyNotices(noon()); clear();
    await h.call(owner, 'post', `${CAL}/events/${e.id}/cancel`, { rev: 0, onDay: day }).expect(200);
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['Cancelled for one date: Review']);
    expect(web[0].body).toMatch(/is cancelled\. The other dates stay\./);
  });
  it('cancelled and put back at once is no message; put back later says it is on again', async () => {
    const [owner, joe] = [await h.admin('Owner'), await h.member('accounts', 'Joe')];
    let e = await make(owner, { audience: people(joe) });
    await runCompanyNotices(noon()); clear();
    const cancel = async (body = {}) => { e = (await h.call(owner, 'post', `${CAL}/events/${e.id}/cancel`, { rev: e.rev, ...body }).expect(200)).body.event; };
    const back = async (body = {}) => { e = (await h.call(owner, 'post', `${CAL}/events/${e.id}/restore`, { rev: e.rev, ...body }).expect(200)).body.event; };
    await cancel(); await back();
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual([]);
    await cancel(); await runCompanyNotices(noon());
    await back(); await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['Cancelled: Review', 'Back on: Review']);
    clear();
    await back(); await cancel(); await runCompanyNotices(noon()); clear();
    await back(); await cancel(); await runCompanyNotices(noon());
    expect(heard(joe)).toEqual([]); // told it was off, and it still is
  });

  it('a change to this and following dates is one message, about the change', async () => {
    const [owner, joe] = [await h.admin('Owner'), await h.member('accounts', 'Joe')];
    const e = await make(owner, { audience: people(joe), repeat: 'weekly' });
    await runCompanyNotices(noon()); clear();
    const onDay = new Date(Date.parse(e.day) + 7 * 86_400_000).toISOString().slice(0, 10);
    await edit(owner, e, { onDay, following: true, startTime: '15:00', endTime: '16:00' });
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual(['New time: Review']);
  });

  it('a personal reminder reaches its owner only, once for each time chosen', async () => {
    const [joe, owner] = [await h.member('accounts', 'Joe'), await h.admin('Owner')];
    const day = workDay(5);
    await make(joe, { kind: 'personal', title: 'Dentist', day, startTime: '15:00', endTime: '', audience: undefined, reminders: [30, 120] });
    const at = (time) => new Date(`${day}T${time}:00+05:30`);
    for (const t of ['13:01', '13:02', '14:31', '14:32']) await runCompanyReminders(at(t));
    expect(heard(joe)).toEqual(['Reminder: Dentist', 'Reminder: Dentist']);
    expect(heard(owner)).toEqual([]);
  });

  it('a second person\'s edit is told to the first', async () => {
    const [a, b] = [await h.admin('A'), await h.admin('B')];
    const e = await make(a);
    await edit(b, e, { title: 'Renamed' });
    await runCompanyNotices(noon());
    expect(heard(a)).toEqual(['New meeting: Renamed']);
  });
  it('switched off for staff: only admins hear', async () => {
    await setSwitch(false);
    const [owner, other, joe] = [await h.admin(), await h.admin(), await h.member('accounts')];
    await profile(joe);
    await make(owner);
    await runCompanyNotices(noon());
    expect(heard(other)).toHaveLength(1); expect(heard(joe)).toEqual([]);
    expect(await HrNotification.countDocuments()).toBe(0);
  });
  it('a failed send stays and is tried again; RV Team still hears once', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    await profile(joe);
    await make(owner);
    pushMock.broken = true;
    expect(await runCompanyNotices(noon())).toMatchObject({ failed: 1 });
    pushMock.broken = false;
    expect(await runCompanyNotices(new Date(noon().getTime() + 11 * 60_000))).toMatchObject({ sent: 1 });
    expect(heard(joe)).toHaveLength(1);
    expect(await HrNotification.countDocuments()).toBe(1);
  });
  it('an edit while it is being sent is not lost', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const e = await make(owner);
    const real = pushMock.sendToUsers;
    pushMock.sendToUsers = async (...a) => { pushMock.sendToUsers = real; await edit(owner, e, { startTime: '15:00', endTime: '' }); return real(...a); };
    await runCompanyNotices(noon());
    await runCompanyNotices(new Date(noon().getTime() + 6 * 60_000));
    expect(heard(joe)).toEqual(['New meeting: Review', 'New time: Review']);
  });
});

describe('quiet hours', () => {
  const at = (hhmm, day = '2027-03-03') => new Date(`${day}T${hhmm}:00+05:30`);
  it.each([
    ['midday goes now', '13:00', null, '13:00', 0],
    ['8 am sharp goes now', '08:00', null, '08:00', 0],
    ['late evening waits for the morning', '21:00', null, '08:00', 1],
    ['before dawn waits for the same morning', '05:00', null, '08:00', 0],
    ['an event at 9:30 next morning does not wait', '21:00', '09:30', '21:00', 0],
    ['an event at 11 next morning waits', '21:00', '11:00', '08:00', 1],
  ])('%s', (_name, now, starts, out, days) => {
    expect(sendTime(at(now), starts && at(starts, '2027-03-04'))).toEqual(at(out, days ? '2027-03-04' : '2027-03-03'));
  });
});

describe('reminders', () => {
  it('an all-day reminder set for the old opening time still goes out, once', async () => {
    const owner = await h.admin(); await h.member('accounts');
    const day = workDay(5);
    const e = await make(owner, { day, startTime: '', endTime: '', reminderMin: 30 });
    const old = new Date(Date.parse(`${day}T10:00:00+05:30`) - 30 * 60_000);
    await CompanyEvent.updateOne({ _id: e.id }, { $set: { remindAt: old } });
    expect(await runCompanyReminders(old)).toMatchObject({ sent: 1, dropped: 0 });
    expect(await runCompanyReminders(old)).toMatchObject({ sent: 0, dropped: 0 });
  });
  it('each date once, even with two runs at the same time; the next date is lined up', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    await profile(joe);
    const e = await make(owner, { repeat: 'weekly', reminderMin: 30 });
    await CompanyNotice.deleteMany({});
    const { remindAt } = await CompanyEvent.findById(e.id).lean();
    expect(await runCompanyReminders(new Date(remindAt.getTime() - 60_000))).toMatchObject({ sent: 0 });
    await Promise.all([runCompanyReminders(remindAt), runCompanyReminders(remindAt)]);
    expect(heard(joe)).toEqual(['Reminder: Review']);
    expect(await HrNotification.countDocuments({ type: 'calendar_reminder' })).toBe(1);
    expect((await CompanyEvent.findById(e.id).lean()).remindAt.getTime()).toBe(remindAt.getTime() + 7 * 86_400_000);
  });
  it('dropped when the server was down past the start; none for a cancelled event', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const e = await make(owner, { reminderMin: 30 });
    const { remindAt } = await CompanyEvent.findById(e.id).lean();
    expect(await runCompanyReminders(new Date(remindAt.getTime() + 2 * 3_600_000))).toMatchObject({ sent: 0, dropped: 1 });
    const off = await make(owner, { reminderMin: 30 });
    await h.call(owner, 'post', `${CAL}/events/${off.id}/cancel`, { rev: 0 }).expect(200);
    await runCompanyReminders(remindAt);
    expect(heard(joe)).toEqual([]);
  });
});

describe('HR records', () => {
  it('holidays: several changes are one message; added and removed again is none; a site holiday only to that site', async () => {
    const [hr, joe, asha] = [await h.member('hr', 'Hema'), await h.member('accounts', 'Joe'), await h.member('accounts', 'Asha')];
    const site = new mongoose.Types.ObjectId();
    await Promise.all([profile(joe, { workSites: [site] }), profile(asha)]);
    const add = async (body) => (await h.call(hr, 'post', '/api/v1/hr/holidays', body).expect(201)).body.holiday;
    await add({ date: dayFrom(20), name: 'Holi' });
    await add({ date: dayFrom(22), name: 'Site day', sites: [String(site)] });
    const oops = await add({ date: dayFrom(23), name: 'Oops' });
    await h.call(hr, 'delete', `/api/v1/hr/holidays/${oops.id}`).expect(200);
    await runCompanyNotices(noon());
    expect(heard(asha)).toEqual(['New holiday: Holi']);
    expect(heard(joe)).toEqual(['2 holidays were added or changed']);
    expect(heard(hr)).toEqual([]);
    expect(JSON.stringify(web)).not.toContain('Oops');
  });
  it('a moved salary date is told, with no amount', async () => {
    const [hr, joe] = [await h.member('hr'), await h.member('accounts')];
    const month = dayFrom(40).slice(0, 7);
    const was = (await h.call(joe, 'get', `${CAL}/?from=${month}-01&to=${month}-28`)).body.items.find((i) => i.category === 'salary').day;
    const date = was.endsWith('-08') ? `${month}-09` : `${month}-08`;
    await h.call(hr, 'put', `${CAL}/salary/${month}`, { date, was }).expect(200);
    await runCompanyNotices(noon());
    expect(heard(joe)).toEqual([expect.stringMatching(/^Salary date for \w+ changed$/)]);
  });
  it('HR cancelling leave or a home day tells that person once; cancelling your own tells nobody', async () => {
    const [hr, joe] = [await h.member('hr'), await h.member('accounts', 'Joe')];
    const p = await profile(joe);
    const base = (k) => ({ number: k, employee: p._id, paid: true, reason: 'x', clientRequestId: k, status: 'pending_hr', requestedBy: CREATOR });
    const l = await LeaveRequest.create({ ...base('LV-1'), leaveType: CREATOR, from: dayFrom(9), to: dayFrom(9), halfDays: 2, year: 2027, days: [{ date: dayFrom(9), halves: 2 }] });
    const od = (k, d) => OnDutyRequest.create({ ...base(k), kind: 'work_from_home', from: dayFrom(d), to: dayFrom(d), session: 'full', days: [{ date: dayFrom(d), session: 'full' }] });
    const [home, own] = [await od('OD-1', 11), await od('OD-2', 12)];
    for (let i = 0; i < 2; i += 1) {
      await h.call(hr, 'post', `/api/v1/hr/leave/${l._id}/cancel`, {}).expect(200);
      await h.call(hr, 'post', `/api/v1/hr/on-duty/${home._id}/cancel`, {}).expect(200);
    }
    await h.call(joe, 'post', `/api/v1/hr/me/on-duty/${own._id}/cancel`, {}).expect(200);
    expect((await HrNotification.find().sort({ title: 1 }).lean()).map((x) => x.title)).toEqual(['Leave cancelled', 'Work from home cancelled']);
  });
});
