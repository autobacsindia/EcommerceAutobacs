/**
 * Shared calendars with a name: who makes, sees, adds to and runs one, and that its sharing is
 * its events' sharing at every moment, for the list, for one event, for search and for messages.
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
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { runCompanyNotices, runCompanyReminders } = await import('../services/companyCalendar/notices.js');
const { default: CompanyCalendar } = await import('../models/CompanyCalendar.js');
const { addDays } = await import('../services/salesCalendar/when.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const CAL = '/api/v1/staff/company-calendar';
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

const CALS = `${CAL}/calendars`;
let calN = 0;
const share = (who, over = {}) => h.call(who, 'post', CALS, { clientId: `shared-${calN += 1}-xx`, name: 'Training', colour: 'teal', audience: { mode: 'all' }, editors: [], ...over });
const made = async (who, over) => (await share(who, over).expect(201)).body.calendar;
const patch = (who, c, body) => h.call(who, 'patch', `${CALS}/${c.id}`, { rev: c.rev, ...body });
const feed = async (who) => (await h.call(who, 'get', `${CAL}?from=${workDay(5)}&to=${addDays(workDay(5), 13)}&v=2`).expect(200)).body;
const titles = async (who) => (await feed(who)).items.filter((i) => i.kind === 'company').map((i) => i.title);
const names = async (who) => (await feed(who)).calendars.map((c) => [c.name, c.can.add, c.can.run]);
const add = (who, c, over = {}) => h.call(who, 'post', `${CAL}/events`, { clientId: `in-cal-${calN += 1}-xx`, kind: 'event', title: 'Fitting course', day: workDay(5), startTime: '11:00', endTime: '12:00', repeat: '', reminderMin: null, calendar: c.id, ...over });
const head = async (team, name) => { const u = await h.member(team, name); await User.updateOne({ _id: u.id }, { $set: { 'staff.isHead': true } }); return u; };

it('who sees it, who adds to it and who runs it', async () => {
  const [owner, lead, joe, pia, hr] = [await h.admin(), await head('accounts'), await h.member('accounts', 'Joe'), await h.member('procurement', 'Pia'), await h.member('hr')];
  const c = await made(lead, { audience: { mode: 'teams', teams: ['accounts'] }, editors: [joe.id] });
  expect(await names(lead)).toEqual([['Training', true, true]]);
  expect(await names(owner)).toEqual([['Training', true, true]]);
  expect(await names(joe)).toEqual([['Training', true, false]]);
  expect(await names(pia)).toEqual([]);
  expect(await names(hr)).toEqual([]);
  // Who else is on it is for whoever runs it.
  expect((await feed(joe)).calendars[0]).not.toHaveProperty('editors');
  await share(joe).expect(403);
  await share(lead).expect(403); // everyone: not a head's to share with
  await share(lead, { audience: { mode: 'teams', teams: ['accounts'] }, editors: [pia.id] }).expect(403);
  await share(lead, { audience: { mode: 'teams', teams: ['accounts'] }, name: ' ' }).expect(400);
  await patch(joe, c, { name: 'Mine now' }).expect(403);
  await patch(pia, c, { name: 'Mine now' }).expect(404);
  // Somebody else is head now.
  await User.updateOne({ _id: lead.id }, { $set: { 'staff.isHead': false } });
  await patch(lead, c, { name: 'Still mine' }).expect(403);
  expect(await CompanyCalendar.countDocuments()).toBe(1);
});

it('an editor who is no head adds and changes events there, for exactly its people, and nowhere else', async () => {
  const [lead, joe, pia, sam] = [await head('accounts'), await h.member('accounts', 'Joe'), await h.member('accounts', 'Pia'), await h.member('procurement')];
  const c = await made(lead, { audience: people(pia), editors: [joe.id] });
  const e = (await add(joe, c, { audience: { mode: 'all' } }).expect(201)).body.event;
  expect(e).toMatchObject({ calendar: c.id, audience: { mode: 'people', label: '2 people' }, can: { edit: true } });
  expect([await titles(pia), await titles(joe), await titles(sam)]).toEqual([['Fitting course'], ['Fitting course'], []]);
  await h.call(joe, 'patch', `${CAL}/events/${e.id}`, { rev: 0, startTime: '14:00', endTime: '15:00' }).expect(200);
  await h.call(joe, 'patch', `${CAL}/events/${e.id}`, { rev: 1, audience: { mode: 'all' } }).expect(400);
  await h.call(joe, 'patch', `${CAL}/events/${e.id}`, { rev: 1, kind: 'announcement' }).expect(403);
  await h.call(pia, 'patch', `${CAL}/events/${e.id}`, { rev: 1, title: 'x' }).expect(403);
  await add(pia, c).expect(403);
  await add(sam, c).expect(404);
  await add(joe, c, { kind: 'announcement' }).expect(400);
  await add(joe, c, { calendar: undefined, audience: { mode: 'teams', teams: ['accounts'] } }).expect(403);
  // "This and later" stays in the calendar.
  const r = (await add(joe, c, { title: 'Weekly', repeat: 'weekly' }).expect(201)).body.event;
  const next = (await h.call(joe, 'patch', `${CAL}/events/${r.id}`, { rev: 0, onDay: addDays(r.day, 7), following: true, title: 'Weekly 2' }).expect(200)).body.event;
  expect(next).toMatchObject({ calendar: c.id, title: 'Weekly 2', can: { edit: true } });
});

it('changing the sharing changes every event at once, tells nobody, and a stale form is refused', async () => {
  const [owner, joe, pia] = [await h.admin(), await h.member('accounts', 'Joe'), await h.member('procurement', 'Pia')];
  let c = await made(owner, { audience: people(joe) });
  const e = (await add(owner, c).expect(201)).body.event;
  await runCompanyNotices(noon());
  expect(heard(joe)).toEqual(['New event: Fitting course']);
  clear();
  c = (await patch(owner, c, { audience: people(pia) }).expect(200)).body.calendar;
  expect([await titles(joe), await titles(pia)]).toEqual([[], ['Fitting course']]);
  await h.call(joe, 'get', `${CAL}/events/${e.id}`).expect(404);
  expect((await h.call(joe, 'get', `${CAL}/search?q=fitting`).expect(200)).body.items).toEqual([]);
  await runCompanyNotices(noon());
  expect(web).toEqual([]);
  await patch(owner, { ...c, rev: 0 }, { name: 'Old form' }).expect(409);
  expect((await CompanyEvent.findById(e.id).lean()).rev).toBe(0);
});

it('closed, its events are gone and send nothing; opened again, they are back; nothing is lost', async () => {
  const [owner, joe] = [await h.admin(), await h.member('accounts', 'Joe')];
  let c = await made(owner);
  const e = (await add(owner, c, { reminderMin: 30 }).expect(201)).body.event;
  const off = (await add(owner, c, { title: 'Called off' }).expect(201)).body.event;
  await h.call(owner, 'post', `${CAL}/events/${off.id}/cancel`, { rev: 0 }).expect(200);
  await runCompanyNotices(noon());
  clear();
  await h.call(owner, 'patch', `${CAL}/events/${e.id}`, { rev: 0, title: 'New title' }).expect(200);
  c = (await h.call(owner, 'post', `${CALS}/${c.id}/close`, { rev: c.rev }).expect(200)).body.calendar;
  expect([await titles(joe), await names(joe)]).toEqual([[], []]);
  await h.call(owner, 'get', `${CAL}/events/${e.id}`).expect(404);
  await add(owner, c).expect(404);
  await runCompanyNotices(noon());
  await runCompanyReminders(new Date(`${workDay(5)}T05:01:00Z`));
  expect(web).toEqual([]);
  await h.call(joe, 'post', `${CALS}/${c.id}/reopen`, { rev: c.rev }).expect(403);
  await h.call(owner, 'post', `${CALS}/${c.id}/reopen`, { rev: c.rev }).expect(200);
  expect([await titles(joe), await names(joe)]).toEqual([['New title'], [['Training', false, false]]]);
});

it("HR's calendars hold HR events, and keep their guests private", async () => {
  const [hr, hr2, joe, pia] = [await h.member('hr'), await h.member('hr'), await h.member('accounts', 'Joe'), await h.member('procurement', 'Pia')];
  const c = await made(hr, { name: 'Induction', audience: people(joe, pia) });
  expect(c.kinds).toEqual(['hr_event']);
  await add(hr, c).expect(400);
  const e = (await add(hr2, c, { kind: 'hr_event' }).expect(201)).body.event;
  expect((await h.call(joe, 'get', `${CAL}/events/${e.id}`).expect(200)).body.event.audience.people).toEqual([]);
  expect(await names(hr2)).toEqual([['Induction', true, true]]);
});

it('the same form twice makes one calendar', async () => {
  const owner = await h.admin();
  const [a, b] = await Promise.all([share(owner, { clientId: 'same-form-1' }), share(owner, { clientId: 'same-form-1' })]);
  expect([a.status, b.status, a.body.calendar.id === b.body.calendar.id]).toEqual([201, 201, true]);
  expect(await CompanyCalendar.countDocuments()).toBe(1);
});
