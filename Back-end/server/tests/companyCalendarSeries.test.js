/**
 * The company calendar: personal events (nobody else, not even an admin), repeat rules of one's
 * own, "this and following", one date with its own title, undo, and what an app that has not been
 * updated yet is told.
 */
import { jest } from '@jest/globals';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: CompanyEvent } = await import('../models/CompanyEvent.js');
const { default: CompanyEventChange } = await import('../models/CompanyEventChange.js');
const { default: CompanyNotice } = await import('../models/CompanyNotice.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { addDays } = await import('../services/salesCalendar/when.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const URL = '/api/v1/staff/company-calendar';
const call = (who, method, path, body) => h.call(who, method, `${URL}${path}`, body);
let n = 0;
const make = (who, over = {}) => { n += 1; return call(who, 'post', '/events', { clientId: `form-${n}-abcdef`, kind: 'meeting', title: 'Review', day: workDay(3), startTime: '11:00', endTime: '12:00', audience: { mode: 'all' }, ...over }); };
const made = async (who, over) => (await make(who, over).expect(201)).body.event;
const patch = (who, e, body) => call(who, 'patch', `/events/${e.id}`, { rev: e.rev, ...body });
// Up to day 34: a weekly event from tomorrow or the day after has exactly five dates in it.
const list = async (who, from = dayFrom(-5), to = dayFrom(34), v = '&v=2') => (await call(who, 'get', `/?from=${from}&to=${to}${v}`).expect(200)).body.items.filter((i) => i.kind === 'company');
const days = async (who, ...range) => (await list(who, ...range)).map((i) => i.day);
const mine = { kind: 'personal', title: 'Dentist', audience: undefined };

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await Promise.all([CompanyEvent.init(), CompanyEventChange.init()]); });
beforeEach(async () => {
  await FeatureFlag.updateOne({ app: 'team-panel', key: 'company-calendar' }, { $set: { enabled: true } }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel'));
});
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

describe('a personal event', () => {
  it('anyone may make one; nobody else can find, open, change or read about it, admin and HR included', async () => {
    const [joe, owner, hr] = [await h.member('accounts', 'Joe'), await h.admin('Owner'), await h.member('hr', 'Hari')];
    const boss = await h.member('accounts', 'Boss');
    await User.updateOne({ _id: boss.id }, { $set: { 'staff.isHead': true } });
    const e = await made(joe, mine);
    expect(e).toMatchObject({ category: 'personal', can: { edit: true }, audience: { label: 'Only you' } });
    expect((await list(joe)).map((i) => i.title)).toEqual(['Dentist']);
    for (const other of [owner, hr, boss]) {
      expect(await list(other)).toEqual([]);
      await call(other, 'get', `/events/${e.id}`).expect(404);
      await call(other, 'get', `/events/${e.id}/history`).expect(404);
      await patch(other, e, { title: 'x' }).expect(404);
      await call(other, 'post', `/events/${e.id}/cancel`, { rev: 0 }).expect(404);
      await call(other, 'post', `/events/${e.id}/restore`, { rev: 0 }).expect(404);
      expect(JSON.stringify((await call(other, 'get', '/history').expect(200)).body)).not.toContain('Dentist');
    }
    await patch(joe, e, { title: 'Dentist at 5' }).expect(200);
    expect(await CompanyNotice.countDocuments()).toBe(0);
  });
  it('an admin\'s own one is theirs alone too', async () => {
    const [a, b] = [await h.admin(), await h.admin()];
    await made(a, mine);
    expect(await list(a)).toHaveLength(1);
    expect(await list(b)).toEqual([]);
  });
  it('keeps to its owner whatever the form says, and cannot be turned into a shared one or back', async () => {
    const [joe, pia, owner] = [await h.member('accounts'), await h.member('procurement'), await h.admin()];
    const e = await made(joe, { ...mine, audience: { mode: 'all' } });
    expect(await list(pia)).toEqual([]);
    const kept = (await patch(joe, e, { title: 'Still mine', audience: { mode: 'people', people: [pia.id] } }).expect(200)).body.event;
    expect(await list(pia)).toEqual([]);
    await patch(joe, kept, { kind: 'meeting' }).expect(400);
    await patch(joe, kept, { kind: 'deadline' }).expect(403);
    await patch(owner, await made(owner), { kind: 'personal' }).expect(400);
    await patch(owner, await made(owner, mine), { kind: 'meeting' }).expect(400);
  });
  it('an app from before the change gets it as an event it can only read, and is not offered the type', async () => {
    const joe = await h.member('accounts');
    const e = await made(joe, mine);
    const old = (await call(joe, 'get', `/?from=${dayFrom(0)}&to=${dayFrom(20)}`)).body;
    expect(old.you.canAdd).toEqual([]);
    expect(old.items.filter((i) => i.kind === 'company')).toMatchObject([{ title: 'Dentist', category: 'event', can: { edit: false } }]);
    expect((await call(joe, 'get', `/events/${e.id}`)).body.event).toMatchObject({ category: 'event', can: { edit: false } });
    expect((await call(joe, 'get', `/?from=${dayFrom(0)}&to=${dayFrom(20)}&v=2`)).body.you.canAdd).toEqual(['personal']);
  });
});

describe('a rule of one\'s own', () => {
  const day = workDay(2);
  it('is saved with a number of times, and refused when it makes no sense', async () => {
    const owner = await h.admin();
    const e = await made(owner, { day, repeat: 'custom', rule: { freq: 'day', every: 2, count: 4 } });
    expect(e).toMatchObject({ repeat: 'custom', repeatUntil: addDays(day, 6), rule: { freq: 'day', every: 2, count: 4 } });
    expect(await days(owner)).toEqual([0, 2, 4, 6].map((k) => addDays(day, k)));
    const other = (new Date(`${day}T00:00:00Z`).getUTCDay() + 1) % 7;
    for (const rule of [undefined, {}, { freq: 'hour' }, { freq: 'day', every: 0 }, { freq: 'day', every: 1.5 }, { freq: 'week', weekdays: [7] }, { freq: 'week', weekdays: [other] }, { freq: 'month', by: 'x' }, { freq: 'day', count: 0 }, { freq: 'day', count: 9999 }, { freq: 'year', every: 99, count: 5 }]) {
      const res = await make(owner, { day, repeat: 'custom', rule });
      expect([JSON.stringify(rule), res.status]).toEqual([JSON.stringify(rule), 400]);
    }
  });
  it('an app that does not know rules can edit the event without losing the rule or the other reminders', async () => {
    const owner = await h.admin();
    const e = await made(owner, { day, repeat: 'custom', rule: { freq: 'day', every: 3 }, reminders: [30, 1440] });
    const saved = (await patch(owner, e, { title: 'New', repeat: 'custom', repeatUntil: '', reminderMin: 30 }).expect(200)).body.event;
    expect(saved).toMatchObject({ title: 'New', rule: { freq: 'day', every: 3 }, reminders: [30, 1440] });
    expect((await patch(owner, saved, { reminderMin: 60 }).expect(200)).body.event).toMatchObject({ reminderMin: 60, reminders: [60] });
  });
});

describe('this and following', () => {
  const day = workDay(1);
  const at = (k) => addDays(day, 7 * k);
  it('ends the series and starts the next: earlier dates stay, the change is one message', async () => {
    const owner = await h.admin();
    const e = await made(owner, { day, repeat: 'weekly' });
    await CompanyNotice.deleteMany({});
    const next = (await patch(owner, e, { onDay: at(2), following: true, startTime: '15:00', endTime: '16:00', title: 'Later' }).expect(200)).body.event;
    expect(next.id).not.toBe(e.id);
    expect((await list(owner)).map((i) => [i.day, i.time, i.title])).toEqual([[at(0), '11:00', 'Review'], [at(1), '11:00', 'Review'], [at(2), '15:00', 'Later'], [at(3), '15:00', 'Later'], [at(4), '15:00', 'Later']]);
    expect(await CompanyNotice.find().lean()).toMatchObject([{ _id: `event:${next.id}`, was: { title: 'Review' } }]);
    // The same request again: the first event has moved on.
    await patch(owner, e, { onDay: at(2), following: true, title: 'Twice' }).expect(409);
    expect(await CompanyEvent.countDocuments()).toBe(2);
  });
  it('moved to the next day, a cancelled date stays cancelled and a moved one stays moved', async () => {
    const owner = await h.admin();
    let e = await made(owner, { day, repeat: 'weekly' });
    e = (await call(owner, 'post', `/events/${e.id}/cancel`, { rev: e.rev, onDay: at(2) })).body.event;
    e = (await patch(owner, e, { onDay: at(3), startTime: '09:00', endTime: '' })).body.event;
    await patch(owner, e, { onDay: at(1), following: true, day: addDays(at(1), 1) }).expect(200);
    expect((await list(owner)).map((i) => [i.day, i.time])).toEqual([[at(0), '11:00'], [addDays(at(1), 1), '11:00'], [at(3), '09:00'], [addDays(at(4), 1), '11:00']]);
  });
  it('from the first date it is the whole series; unchanged is nothing', async () => {
    const owner = await h.admin();
    const e = await made(owner, { day, repeat: 'weekly' });
    expect((await patch(owner, e, { onDay: at(2), following: true, title: 'Review' }).expect(200)).body.outcome).toBe('unchanged');
    expect((await patch(owner, e, { onDay: at(0), following: true, title: 'All' }).expect(200)).body.event.id).toBe(e.id);
    expect(await CompanyEvent.countDocuments()).toBe(1);
  });
  it('two people at once: one split, one 409, no half of it', async () => {
    const [a, b] = [await h.admin(), await h.admin()];
    const e = await made(a, { day, repeat: 'weekly' });
    const res = await Promise.all([[a, 'A'], [b, 'B']].map(([who, title]) => patch(who, e, { onDay: at(1), following: true, title })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await days(a)).toEqual([0, 1, 2, 3, 4].map(at));
  });
  it('cancelled from a date on; from the first date it is all gone', async () => {
    const owner = await h.admin();
    let e = await made(owner, { day, repeat: 'weekly' });
    e = (await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0, onDay: at(2), following: true }).expect(200)).body.event;
    expect(await days(owner)).toEqual([at(0), at(1)]);
    // Undone by giving it its old end back.
    e = (await patch(owner, e, { repeatUntil: '' }).expect(200)).body.event;
    expect(await days(owner)).toHaveLength(5);
    expect((await call(owner, 'post', `/events/${e.id}/cancel`, { rev: e.rev, onDay: at(0), following: true })).body.event.cancelled).toBe(true);
  });
  it('a head may, for their own team only', async () => {
    const [boss, other] = [await h.member('accounts'), await h.member('procurement')];
    for (const p of [boss, other]) await User.updateOne({ _id: p.id }, { $set: { 'staff.isHead': true } });
    const e = await made(boss, { day, repeat: 'weekly', audience: { mode: 'teams', teams: ['accounts'] } });
    await patch(other, e, { onDay: at(1), following: true, title: 'x' }).expect(404);
    await patch(boss, e, { onDay: at(1), following: true, audience: { mode: 'all' } }).expect(403);
    await patch(boss, e, { onDay: at(1), following: true, title: 'Fine' }).expect(200);
  });
});

describe('all dates moved to another day', () => {
  it('a cancelled date does not come back', async () => {
    const owner = await h.admin();
    const day = workDay(1);
    let e = await made(owner, { day, repeat: 'weekly' });
    e = (await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0, onDay: addDays(day, 7) })).body.event;
    await patch(owner, e, { day: addDays(day, 1) }).expect(200);
    expect(await days(owner, dayFrom(0), addDays(day, 16))).toEqual([addDays(day, 1), addDays(day, 15)]);
  });
});

describe('one date of its own', () => {
  it('its title and place show on that date only; the rest follow the series', async () => {
    const owner = await h.admin();
    const day = workDay(1);
    let e = await made(owner, { day, repeat: 'weekly', location: 'Kochi' });
    e = (await patch(owner, e, { onDay: addDays(day, 7), title: 'Year end', location: 'Showroom' }).expect(200)).body.event;
    await patch(owner, e, { title: 'Weekly review' }).expect(200);
    expect((await list(owner, dayFrom(0), addDays(day, 14))).map((i) => [i.title, i.location, i.moved])).toEqual([['Weekly review', 'Kochi', false], ['Year end', 'Showroom', false], ['Weekly review', 'Kochi', false]]);
    const { changes } = (await call(owner, 'get', `/events/${e.id}/history`)).body;
    expect(changes[1]).toMatchObject({ action: 'date_changed', changes: [{ field: 'date' }, { field: 'title', from: 'Review', to: 'Year end' }, { field: 'location', from: 'Kochi', to: 'Showroom' }] });
  });
});

describe('undo', () => {
  it('a cancelled event and a cancelled date come back; twice is once', async () => {
    const owner = await h.admin();
    const day = workDay(1);
    let e = await made(owner, { day, repeat: 'weekly' });
    e = (await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0, onDay: addDays(day, 7) })).body.event;
    e = (await call(owner, 'post', `/events/${e.id}/restore`, { rev: e.rev, onDay: addDays(day, 7) }).expect(200)).body.event;
    expect(await days(owner)).toContain(addDays(day, 7));
    e = (await call(owner, 'post', `/events/${e.id}/cancel`, { rev: e.rev, note: 'Oops' })).body.event;
    expect(await days(owner)).toEqual([]);
    e = (await call(owner, 'post', `/events/${e.id}/restore`, { rev: e.rev }).expect(200)).body.event;
    expect(e).toMatchObject({ cancelled: false, cancelNote: '' });
    expect((await CompanyEvent.findById(e.id).lean()).remindAt).toBeTruthy();
    expect((await call(owner, 'post', `/events/${e.id}/restore`, { rev: e.rev })).body.outcome).toBe('unchanged');
  });
  it('someone who may only look cannot', async () => {
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const e = await made(owner);
    await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0 });
    await call(joe, 'post', `/events/${e.id}/restore`, { rev: 1 }).expect(403);
  });
});

it('an event stored before all this opens and edits as it always did', async () => {
  const owner = await h.admin();
  const e = await made(owner, { day: workDay(1), repeat: 'weekly', reminderMin: 30 });
  await CompanyEvent.collection.updateOne({}, { $unset: { rule: 1, reminders: 1, location: 1, colour: 1, free: 1, remindMin: 1 } });
  expect((await call(owner, 'get', `/events/${e.id}`)).body.event).toMatchObject({ reminders: [30], location: '', colour: '', free: false, rule: null });
  expect((await patch(owner, e, { title: 'Review', repeat: 'weekly', reminderMin: 30, location: '', colour: '', free: false }).expect(200)).body.outcome).toBe('unchanged');
  await patch(owner, e, { title: 'Changed' }).expect(200);
  const { changes } = (await call(owner, 'get', `/events/${e.id}/history`)).body;
  expect(changes[0].changes).toEqual([{ field: 'title', from: 'Review', to: 'Changed' }]);
});
