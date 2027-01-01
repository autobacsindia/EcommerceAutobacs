/**
 * Yes, no and maybe on the company calendar: who may answer, for which time it counts, what the
 * maker hears; and "find a time", which says busy or away and never what or why.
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
const { default: CalendarEvent } = await import('../models/CalendarEvent.js');
const { addDays } = await import('../services/salesCalendar/when.js');
const { freeTimes } = await import('../services/companyCalendar/availability.js');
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

const reply = (who, e, body) => h.call(who, 'post', `${CAL}/events/${e.id}/reply`, body);
const said = async (who, e, body) => (await reply(who, e, body).expect(200)).body.event;
const open = async (who, e) => (await h.call(who, 'get', `${CAL}/events/${e.id}?v=2`).expect(200)).body.event;
const seen = async (who, day) => (await h.call(who, 'get', `${CAL}?from=${day}&to=${addDays(day, 27)}&v=2`).expect(200)).body.items.filter((i) => i.kind === 'company');
const free = (who, body) => h.call(who, 'post', `${CAL}/availability`, { kind: 'meeting', from: workDay(5), to: workDay(5), ...body });

describe('answers', () => {
  it('one per person, changed or taken back; it does not get in the way of an edit', async () => {
    const [owner, joe, pia] = [await h.admin('Owner'), await h.member('accounts', 'Joe'), await h.member('accounts', 'Pia')];
    const e = await make(owner, { audience: people(joe, pia) });
    await Promise.all([said(joe, e, { answer: 'yes' }), said(pia, e, { answer: 'maybe', note: 'If the bank is done' })]);
    expect((await open(owner, e)).replies.map((r) => [r.name, r.answer, r.note]).sort()).toEqual([['Joe', 'yes', undefined], ['Pia', 'maybe', 'If the bank is done']]);
    // The reason is for whoever runs it.
    expect((await open(joe, e)).replies.find((r) => r.name === 'Pia')).toEqual({ id: pia.id, name: 'Pia', answer: 'maybe', onDay: null });
    await said(joe, e, { answer: 'no' });
    await said(pia, e, { answer: '' });
    const now = await open(owner, e);
    expect(now.replies.map((r) => [r.name, r.answer])).toEqual([['Joe', 'no']]);
    expect(now.rev).toBe(0);
    await edit(owner, e, { title: 'Budget' });
    expect((await seen(joe, e.day))[0]).toMatchObject({ title: 'Budget', reply: 'no', asked: true });
    expect((await seen(owner, e.day))[0]).toMatchObject({ reply: '', asked: false });
  });
  it('only people on it, only for meetings and events, only while it is still to come', async () => {
    const [owner, joe, pia, head] = [await h.admin(), await h.member('accounts'), await h.member('procurement'), await h.member('accounts')];
    await User.updateOne({ _id: head.id }, { $set: { 'staff.isHead': true } });
    const e = await make(owner, { audience: people(joe) });
    await reply(pia, e, { answer: 'yes' }).expect(404);
    await reply(owner, e, { answer: 'yes' }).expect(403);
    await reply(joe, e, { answer: 'sure' }).expect(400);
    await reply(joe, await make(owner, { kind: 'deadline' }), { answer: 'yes' }).expect(403);
    await h.call(owner, 'post', `${CAL}/events/${e.id}/cancel`, { rev: 0 }).expect(200);
    await reply(joe, e, { answer: 'yes' }).expect(409);
    const old = await make(owner);
    await CompanyEvent.updateOne({ _id: old.id }, { $set: { day: dayFrom(-2), endDay: dayFrom(-2), firstDay: dayFrom(-2), lastDay: dayFrom(-2) } });
    await reply(joe, old, { answer: 'yes' }).expect(400);
    // Who else is on an HR event stays private.
    const hr = await make(owner, { kind: 'hr_event', audience: people(joe, pia) });
    await said(pia, hr, { answer: 'yes' });
    expect((await open(joe, hr)).replies).toEqual([]);
    expect((await open(pia, hr)).replies).toHaveLength(1);
  });
  it('an answer is for a time: moved, it is asked again; put back, it counts again', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    let e = await make(owner);
    await said(joe, e, { answer: 'yes' });
    e = await edit(owner, e, { startTime: '15:00', endTime: '16:00' });
    expect(e.replies).toEqual([]);
    expect((await seen(joe, e.day))[0].reply).toBe('');
    e = await edit(owner, e, { startTime: '11:00', endTime: '12:00' });
    expect(e.replies).toHaveLength(1);
  });
  it('repeating: every date, one date on its own, a moved date, and "this and later"', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const day = workDay(5);
    let e = await make(owner, { day, repeat: 'weekly' });
    await said(joe, e, { answer: 'no', onDay: addDays(day, 7) });
    await said(joe, e, { answer: 'maybe', onDay: addDays(day, 14) });
    expect((await seen(joe, day)).map((i) => i.reply)).toEqual(['', 'no', 'maybe', '']);
    await reply(joe, e, { answer: 'no', onDay: addDays(day, 1) }).expect(404);
    // "All dates" is said last, so it replaces the single ones.
    await said(joe, e, { answer: 'yes' });
    expect((await seen(joe, day)).map((i) => i.reply)).toEqual(['yes', 'yes', 'yes', 'yes']);
    await said(joe, e, { answer: 'no', onDay: addDays(day, 21) });
    e = await edit(owner, e, { onDay: addDays(day, 7), startTime: '16:00', endTime: '17:00' });
    expect((await seen(joe, day)).map((i) => i.reply)).toEqual(['yes', '', 'yes', 'no']);
    // The later dates get a new name and keep their time: the answers go along.
    await edit(owner, e, { onDay: addDays(day, 14), following: true, title: 'New name' });
    expect((await seen(joe, day)).map((i) => [i.title, i.reply])).toEqual([['Review', 'yes'], ['Review', ''], ['New name', 'yes'], ['New name', 'no']]);
  });
  it('the maker hears a no, once, and not when it was taken back; who said no gets no reminder', async () => {
    const [owner, joe, pia] = [await h.admin(), await h.member('accounts', 'Joe'), await h.member('accounts', 'Pia')];
    const e = await make(owner, { day: workDay(3), reminderMin: 30, audience: people(joe, pia) });
    await runCompanyNotices(noon());
    clear();
    await said(joe, e, { answer: 'no', note: 'At the bank' });
    await said(pia, e, { answer: 'no' });
    await said(pia, e, { answer: 'yes' });
    await runCompanyNotices(noon());
    await runCompanyNotices(noon());
    expect(web.map((m) => [m.user, m.title])).toEqual([[owner.id, 'Joe cannot come: Review']]);
    expect(web[0].body).toMatch(/At the bank$/);
    clear();
    await runCompanyReminders(new Date(`${workDay(3)}T05:01:00Z`));
    expect(heard(pia)).toEqual(['Reminder: Review']);
    expect(heard(joe)).toEqual([]);
    expect(await CompanyNotice.countDocuments()).toBe(0);
  });
});

describe('find a time', () => {
  it('says busy and away for the people one may invite, and nothing about what or why', async () => {
    const [owner, joe, pia] = [await h.admin(), await h.member('accounts', 'Joe'), await h.member('accounts', 'Pia')];
    const [pJoe] = [await profile(joe), await profile(pia)];
    const day = workDay(5);
    await make(owner, { title: 'Secret plan', audience: people(joe) });
    await make(owner, { title: 'Next to it', startTime: '12:00', endTime: '12:30', audience: people(joe) });
    await make(joe, { kind: 'personal', title: 'Dentist', startTime: '15:00', endTime: '16:00', audience: undefined });
    await make(owner, { title: 'Walk', startTime: '17:00', endTime: '18:00', free: true });
    const off = await make(owner, { title: 'Declined', startTime: '10:00', endTime: '11:00', audience: people(joe) });
    await said(joe, off, { answer: 'no' });
    await CalendarEvent.create({ title: 'Visit', category: 'meeting', day, startTime: '16:30', assignees: [{ user: joe.id }], createdBy: owner.id });
    await LeaveRequest.collection.insertOne({ employee: pJoe._id, status: 'approved', from: addDays(day, 1), to: addDays(day, 1), days: [{ date: addDays(day, 1), halves: 2 }], reason: 'Hospital', number: 'L-1' });
    const res = await free(owner, { to: addDays(day, 1), audience: people(joe, pia) }).expect(200);
    const of = (who) => res.body.people.find((p) => p.id === who.id);
    expect(of(joe)).toEqual({ id: joe.id, name: 'Joe', busy: [{ day, start: '11:00', end: '12:30' }, { day, start: '15:00', end: '16:00' }, { day, start: '16:30', end: '17:00' }], away: [{ day: addDays(day, 1), half: false }] });
    expect(of(pia)).toMatchObject({ busy: [], away: [] });
    expect(JSON.stringify(res.body)).not.toMatch(/Secret|Dentist|Hospital|Visit/);
    expect(res.body.suggest.slice(0, 2)).toEqual([{ day, start: '09:00', end: '10:00' }, { day, start: '10:00', end: '11:00' }]);
    // The event being edited does not stand in its own way.
    const again = await free(owner, { audience: people(joe), ignore: off.id }).expect(200);
    expect(again.body.people).toHaveLength(1);
  });
  it('anyone asks about colleagues they pick, a whole team is for its head', async () => {
    const [head, joe, pia, hr] = [await h.member('accounts'), await h.member('accounts'), await h.member('procurement'), await h.member('hr')];
    await User.updateOne({ _id: head.id }, { $set: { 'staff.isHead': true } });
    await free(head, { audience: people(joe) }).expect(200);
    await free(head, { audience: { mode: 'teams', teams: ['accounts'] } }).expect(200);
    await free(head, { audience: people(pia) }).expect(200);
    await free(head, { kind: 'deadline', audience: people(pia) }).expect(403);
    await free(head, { audience: { mode: 'teams', teams: ['procurement'] } }).expect(403);
    await free(joe, { audience: people(head) }).expect(200);
    await free(joe, { audience: { mode: 'teams', teams: ['accounts'] } }).expect(403);
    await free(joe, { kind: 'hr_event', audience: people(head) }).expect(403);
    await free(joe, { kind: 'personal', audience: people(head) }).expect(403);
    await free(hr, { audience: people(joe) }).expect(200);
    await free(hr, { kind: 'hr_event', audience: people(joe) }).expect(200);
    await free(head, { audience: people(joe), to: dayFrom(40) }).expect(400);
    await free(head, { audience: people(joe), length: 5 }).expect(400);
  });
  it('suggests office hours on working days, after now', () => {
    const now = new Date('2026-12-28T06:40:00Z'); // Monday, 12:10 in India
    const one = (over) => [{ busy: [], away: [], ...over }];
    const at = (people, days, length = 60, closed = new Set()) => freeTimes({ people, days, closed, length, now }).map((s) => `${s.day.slice(8)} ${s.start}`);
    expect(at(one(), ['2026-12-27', '2026-12-28'])).toEqual(['28 12:30', '28 13:30']);
    expect(at(one({ busy: [{ day: '2026-12-28', start: 750, end: 1050 }] }), ['2026-12-28'])).toEqual([]);
    expect(at(one({ away: [{ day: '2026-12-28', half: true }] }), ['2026-12-28', '2026-12-29'], 90)).toEqual(['29 10:00', '29 11:30']);
    expect(at(one(), ['2026-12-29'], 60, new Set(['2026-12-29']))).toEqual([]);
    // 10 to 6 up to 31 December, 9 to 5 from 1 January.
    expect(at(one(), ['2026-12-31', '2027-01-01'])).toEqual(['31 10:00', '31 11:00', '01 09:00', '01 10:00']);
    const till = (day, from) => one({ busy: [{ day, start: 0, end: from }] });
    expect(at(till('2026-12-31', 1020), ['2026-12-31'])).toEqual(['31 17:00']);
    expect(at(till('2027-01-01', 960), ['2027-01-01'])).toEqual(['01 16:00']);
    expect(at(till('2027-01-01', 990), ['2027-01-01'])).toEqual([]);
  });
});
