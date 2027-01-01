/**
 * The company calendar (/api/v1/staff/company-calendar): who sees, adds and changes what, by
 * role and by guessing an id; the off switch; single dates; two people editing; double taps;
 * the history of every change.
 */
import { jest } from '@jest/globals';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: CompanyEvent } = await import('../models/CompanyEvent.js');
const { default: CompanyEventChange } = await import('../models/CompanyEventChange.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const URL = '/api/v1/staff/company-calendar';
const call = (who, method, path, body) => h.call(who, method, `${URL}${path}`, body);
const RANGE = `/?from=${dayFrom(-10)}&to=${dayFrom(25)}`;
const feed = (who, qs = RANGE) => call(who, 'get', qs);
// The monthly salary date is on every calendar; companyCalendarHr.test.js covers it.
const itemsOf = (res) => res.body.items.filter((i) => i.category !== 'salary');
const titles = (res) => itemsOf(res).map((i) => i.title);
let n = 0;
const form = (over = {}) => { n += 1; return { clientId: `form-${n}-abcdef`, kind: 'meeting', title: 'Monthly review', day: workDay(3), startTime: '11:00', endTime: '12:00', audience: { mode: 'all' }, ...over }; };
const make = (who, over) => call(who, 'post', '/events', form(over));
const made = async (who, over) => (await make(who, over).expect(201)).body.event;
const team = (...teams) => ({ mode: 'teams', teams });
const people = (...who) => ({ mode: 'people', people: who.map((p) => p.id) });

const setSwitch = async (enabled) => {
  await FeatureFlag.updateOne({ app: 'team-panel', key: 'company-calendar' }, { $set: { enabled } }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel'));
};

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await Promise.all([CompanyEvent.init(), CompanyEventChange.init()]); });
beforeEach(() => setSwitch(true));
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => {
  await dbHandler.closeDatabase();
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});
const nextWeek = (day) => new Date(Date.parse(day) + 7 * 86_400_000).toISOString().slice(0, 10);
const headOf = (t, name) => h.member(t, name).then(async (p) => { await User.updateOne({ _id: p.id }, { $set: { 'staff.isHead': true } }); return p; });

describe('who gets in', () => {
  it('no login 401, customer 403, every team gets in', async () => {
    await feed(null).expect(401);
    await feed(await h.customer()).expect(403);
    for (const t of ['accounts', 'operations', 'hr', 'sales']) await feed(await h.member(t)).expect(200);
  });
  it('switched off: admin only, on every route', async () => {
    await setSwitch(false);
    const [owner, joe] = [await h.admin(), await h.member('accounts')];
    const e = await made(owner);
    await feed(owner).expect(200);
    await feed(joe).expect(403);
    await call(joe, 'get', `/events/${e.id}`).expect(403);
    await call(joe, 'get', '/people').expect(403);
  });
});

describe('who adds what', () => {
  it('an employee invites colleagues by name, never a team or everyone; a head adds for their own team', async () => {
    const [joe, boss, pia] = [await h.member('accounts', 'Joe'), await headOf('accounts', 'Boss'), await h.member('procurement', 'Pia')];
    await made(joe, { audience: people(joe, pia) });
    await made(joe, { kind: 'event', audience: people(pia, boss) });
    await make(joe, { audience: team('accounts') }).expect(403);
    await make(joe, { audience: { mode: 'all' } }).expect(403);
    for (const kind of ['deadline', 'announcement', 'hr_event']) await make(joe, { kind, audience: people(joe) }).expect(403);
    await made(boss, { audience: team('accounts') });
    await made(boss, { audience: people(boss, joe) });
    await make(boss, { audience: { mode: 'all' } }).expect(403);
    await make(boss, { audience: team('accounts', 'procurement') }).expect(403);
    await made(boss, { audience: people(joe, pia) });
    await make(boss, { kind: 'deadline', audience: people(joe, pia) }).expect(403);
    await make(boss, { kind: 'announcement', audience: team('accounts') }).expect(403);
    await make(boss, { kind: 'hr_event', audience: team('accounts') }).expect(403);
  });
  it('HR adds HR events for anyone, not meetings; the HR head runs HR team meetings only', async () => {
    const [hr, hrHead] = [await h.member('hr'), await headOf('hr')];
    await made(hr, { kind: 'hr_event' });
    await make(hr, { kind: 'meeting', audience: team('hr') }).expect(403);
    await made(hrHead, { audience: team('hr') });
    await make(hrHead, { audience: { mode: 'all' } }).expect(403);
  });
  it('admin adds every kind for anyone', async () => {
    const owner = await h.admin();
    for (const kind of ['meeting', 'event', 'deadline', 'announcement', 'hr_event']) await made(owner, { kind });
  });
  it('the people list: everyone for admin and HR, and names to pick for everyone else, with only a head\'s own team; no contact details', async () => {
    const [owner, boss, joe] = [await h.admin('Owner'), await headOf('accounts', 'Boss'), await h.member('accounts', 'Joe')];
    await h.member('procurement', 'Pia');
    const names = async (who) => (await call(who, 'get', '/people').expect(200)).body.people.map((p) => p.name).sort();
    expect(await names(owner)).toEqual(['Boss', 'Joe', 'Owner', 'Pia']);
    expect(await names(boss)).toEqual(['Boss', 'Joe', 'Owner', 'Pia']);
    expect(await names(joe)).toEqual(['Boss', 'Joe', 'Owner', 'Pia']);
    const teams = async (who) => (await call(who, 'get', '/people')).body.teams.map((t) => t.key);
    expect(await teams(boss)).toEqual(['accounts']);
    expect(await teams(joe)).toEqual([]);
    for (const who of [owner, joe]) expect(JSON.stringify((await call(who, 'get', '/people')).body)).not.toMatch(/@|9000000001/);
  });
});

describe('who sees and changes what', () => {
  it('only the people it is for: not in the list, and 404 by id on every route', async () => {
    const [owner, joe, pia, piaHead] = [await h.admin(), await h.member('accounts'), await h.member('procurement'), await headOf('procurement')];
    const one = await made(owner, { title: 'Joe only', audience: people(joe) });
    await made(owner, { title: 'Accounts', audience: team('accounts') });
    await made(owner, { title: 'All' });
    expect(titles(await feed(joe)).sort()).toEqual(['Accounts', 'All', 'Joe only']);
    expect(titles(await feed(pia))).toEqual(['All']);
    for (const outsider of [pia, piaHead]) {
      await call(outsider, 'get', `/events/${one.id}`).expect(404);
      await call(outsider, 'get', `/events/${one.id}/history`).expect(404);
      await call(outsider, 'patch', `/events/${one.id}`, { rev: 0, title: 'x' }).expect(404);
      await call(outsider, 'post', `/events/${one.id}/cancel`, { rev: 0 }).expect(404);
    }
    // On it, but it is not theirs to change.
    await call(joe, 'get', `/events/${one.id}`).expect(200);
    await call(joe, 'patch', `/events/${one.id}`, { rev: 0, title: 'x' }).expect(403);
    await call(joe, 'post', `/events/${one.id}/cancel`, { rev: 0 }).expect(403);
    await call(joe, 'get', `/events/${one.id}/history`).expect(403);
  });
  it('an HR event does not tell one person who else is on it', async () => {
    const [hr, joe, pia] = [await h.member('hr'), await h.member('accounts', 'Joe Name'), await h.member('procurement', 'Pia Name')];
    const e = await made(hr, { kind: 'hr_event', title: 'Review talk', audience: people(joe, pia) });
    expect(JSON.stringify((await call(joe, 'get', `/events/${e.id}`).expect(200)).body)).not.toMatch(/Pia Name/);
    expect(JSON.stringify((await feed(joe)).body)).not.toMatch(/Pia Name/);
    expect((await call(hr, 'get', `/events/${e.id}`)).body.event.audience.people).toHaveLength(2);
  });
  it('the new head takes over the team’s events; the old one, and someone who moved team, lose them', async () => {
    const [old, next, joe] = [await headOf('accounts'), await h.member('accounts'), await h.member('accounts')];
    const e = await made(old, { audience: team('accounts') });
    await User.updateOne({ _id: old.id }, { $set: { 'staff.isHead': false, 'staff.team': 'operations' } });
    await User.updateOne({ _id: next.id }, { $set: { 'staff.isHead': true } });
    await User.updateOne({ _id: joe.id }, { $set: { 'staff.team': 'marketing' } });
    await call(old, 'get', `/events/${e.id}`).expect(404);
    await call(joe, 'get', `/events/${e.id}`).expect(404);
    await call(next, 'patch', `/events/${e.id}`, { rev: 0, title: 'Taken over' }).expect(200);
  });
  it('a head cannot stretch a team event to others when editing', async () => {
    const boss = await headOf('accounts');
    const e = await made(boss, { audience: team('accounts') });
    await call(boss, 'patch', `/events/${e.id}`, { rev: 0, audience: { mode: 'all' } }).expect(403);
    await call(boss, 'patch', `/events/${e.id}`, { rev: 0, kind: 'announcement' }).expect(403);
  });
  it('HR and a head cannot change an admin’s meeting', async () => {
    const [owner, hr, boss] = [await h.admin(), await headOf('hr'), await headOf('accounts')];
    const e = await made(owner);
    await call(hr, 'patch', `/events/${e.id}`, { rev: 0, title: 'x' }).expect(403);
    await call(boss, 'post', `/events/${e.id}/cancel`, { rev: 0 }).expect(403);
  });
});

describe('a meeting somebody arranges with colleagues', () => {
  const patch = (who, e, body) => call(who, 'patch', `/events/${e.id}`, { rev: e.rev, ...body });
  it('is its maker\'s to change: not their head\'s, not the guests\', and nobody else knows of it', async () => {
    const [joe, boss, pia, hr, owner] = [await h.member('accounts', 'Joe'), await headOf('accounts', 'Boss'), await h.member('procurement', 'Pia'), await h.member('hr', 'Hema'), await h.admin()];
    const e = await made(joe, { title: 'Invoice talk', audience: people(joe, pia) });
    expect(e.can.edit).toBe(true);
    for (const outsider of [boss, hr]) {
      expect(titles(await feed(outsider))).toEqual([]);
      await call(outsider, 'get', `/events/${e.id}`).expect(404);
      await patch(outsider, e, { title: 'x' }).expect(404);
      await call(outsider, 'get', '/search?q=invoice').expect(200).expect((r) => expect(r.body.items).toEqual([]));
    }
    expect(titles(await feed(pia))).toEqual(['Invoice talk']);
    await patch(pia, e, { title: 'x' }).expect(403);
    await call(pia, 'post', `/events/${e.id}/cancel`, { rev: 0 }).expect(403);
    const now = (await patch(joe, e, { startTime: '14:00', endTime: '15:00' }).expect(200)).body.event;
    await patch(joe, now, { audience: team('accounts') }).expect(403);
    await patch(joe, now, { audience: { mode: 'all' } }).expect(403);
    await patch(joe, now, { kind: 'deadline' }).expect(403);
    expect(titles(await feed(owner))).toEqual(['Invoice talk']);
    // In another team, it is still theirs.
    await User.updateOne({ _id: joe.id }, { $set: { 'staff.team': 'marketing' } });
    await call(joe, 'post', `/events/${e.id}/cancel`, { rev: 1 }).expect(200);
    expect(titles(await feed(pia))).toEqual([]);
  });
  it('at most 30 people; nobody who has left', async () => {
    const [joe, gone] = [await h.member('accounts', 'Joe'), await h.member('accounts', 'Gone')];
    const many = Array.from({ length: 31 }, (_, i) => (i + 1).toString(16).padStart(24, 'a'));
    expect((await make(joe, { audience: { mode: 'people', people: many } }).expect(400)).body.message).toMatch(/at most 30/);
    await User.updateOne({ _id: gone.id }, { $set: { 'staff.active': false } });
    await make(joe, { audience: people(joe, gone) }).expect(400);
  });
  it('an admin who changes the later dates does not take it over', async () => {
    const [joe, pia, owner] = [await h.member('accounts', 'Joe'), await h.member('procurement', 'Pia'), await h.admin()];
    const e = await made(joe, { repeat: 'weekly', audience: people(joe, pia) });
    const later = (await patch(owner, e, { onDay: nextWeek(e.day), following: true, title: 'Moved on' }).expect(200)).body.event;
    expect(later.id).not.toBe(e.id);
    await patch(joe, later, { title: 'Still mine' }).expect(200);
  });
  it('made a team meeting by somebody who is head now, it is the team\'s; a former head keeps no team event', async () => {
    const [joe, next, pia] = [await h.member('accounts', 'Joe'), await h.member('accounts', 'Next'), await h.member('procurement', 'Pia')];
    const e = await made(joe, { audience: people(joe, pia) });
    await User.updateOne({ _id: joe.id }, { $set: { 'staff.isHead': true } });
    // Pia is not in the team: no deadline for her, also when the form sends the same people along.
    await patch(joe, e, { kind: 'deadline', audience: people(joe, pia) }).expect(403);
    const ours = (await patch(joe, e, { audience: team('accounts') }).expect(200)).body.event;
    expect(ours.can.edit).toBe(true);
    await User.updateOne({ _id: joe.id }, { $set: { 'staff.isHead': false } });
    await User.updateOne({ _id: next.id }, { $set: { 'staff.isHead': true } });
    await patch(joe, ours, { title: 'x' }).expect(403);
    await patch(next, ours, { title: 'Ours' }).expect(200);
  });
  it('older apps are told nothing new in canAdd', async () => {
    const you = (await feed(await h.member('accounts'))).body.you;
    expect(you).toMatchObject({ canAdd: [], invite: ['meeting', 'event'], canShare: false });
  });
});

describe('what a form may hold', () => {
  it('refuses bad dates, times, repeats and people', async () => {
    const owner = await h.admin();
    const sunday = [0, 1, 2, 3, 4, 5, 6].map((i) => dayFrom(i + 1)).find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0);
    for (const bad of [
      { title: ' ' }, { day: '2027-02-30' }, { day: dayFrom(-1) }, { startTime: '25:00' }, { startTime: '12:00', endTime: '11:00' }, { startTime: '', endTime: '11:00' },
      { endDay: dayFrom(1) }, { endDay: dayFrom(60) }, { endDay: workDay(6), repeat: 'weekly' }, { repeat: 'hourly' }, { repeat: 'weekly', repeatUntil: dayFrom(1) },
      { repeat: 'workdays', day: sunday }, { audience: null }, { audience: team() }, { audience: team('nobody') }, { audience: { mode: 'people', people: ['x'] } },
      { audience: { mode: 'people', people: ['65f000000000000000000001'] } }, { reminderMin: 7 }, { clientId: undefined }, { title: { $ne: 1 } },
    ]) {
      const res = await make(owner, bad);
      expect([JSON.stringify(bad), res.status]).toEqual([JSON.stringify(bad), 400]);
    }
    expect(await CompanyEvent.countDocuments()).toBe(0);
  });
});

describe('sent twice, edited twice', () => {
  it('five taps at once make one event with one history row', async () => {
    const owner = await h.admin();
    const body = form();
    const res = await Promise.all([1, 2, 3, 4, 5].map(() => call(owner, 'post', '/events', body)));
    expect(res.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(res.map((r) => r.body.event.id)).size).toBe(1);
    expect(await CompanyEvent.countDocuments()).toBe(1);
    expect(await CompanyEventChange.countDocuments()).toBe(1);
  });
  it('two people saving at once: one wins, the other gets 409 and the saved version', async () => {
    const [a, b] = [await h.admin('A'), await h.admin('B')];
    const e = await made(a);
    const res = await Promise.all([[a, 'From A'], [b, 'From B']].map(([who, title]) => call(who, 'patch', `/events/${e.id}`, { rev: 0, title })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const [won, lost] = [res.find((r) => r.status === 200), res.find((r) => r.status === 409)];
    expect(lost.body.event).toMatchObject({ title: won.body.event.title, rev: 1 });
    expect(await CompanyEventChange.countDocuments()).toBe(2);
  });
  it('cancelling twice is one cancel', async () => {
    const owner = await h.admin();
    const e = await made(owner);
    expect((await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0, note: 'Rain' }).expect(200)).body.event).toMatchObject({ cancelled: true, cancelNote: 'Rain' });
    expect((await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0 }).expect(200)).body.outcome).toBe('unchanged');
    expect(titles(await feed(owner))).toEqual([]);
    expect(await CompanyEventChange.countDocuments()).toBe(2);
    // Still opens from an old notice, and cannot be edited back to life.
    await call(owner, 'patch', `/events/${e.id}`, { rev: 1, title: 'x' }).expect(409);
  });
});

describe('repeating events', () => {
  it('one date moved, one cancelled; the others stay', async () => {
    const owner = await h.admin();
    const day = workDay(1);
    const later = (k) => new Date(Date.parse(day) + k * 86_400_000).toISOString().slice(0, 10);
    const e = await made(owner, { day, repeat: 'weekly' });
    const moved = (await call(owner, 'patch', `/events/${e.id}`, { rev: 0, onDay: later(7), day: later(8), startTime: '15:00', endTime: '16:00' }).expect(200)).body.event;
    await call(owner, 'post', `/events/${e.id}/cancel`, { rev: moved.rev, onDay: later(14) }).expect(200);
    const items = itemsOf(await feed(owner, `/?from=${day}&to=${later(21)}`));
    expect(items.map((i) => [i.day, i.time])).toEqual([[day, '11:00'], [later(8), '15:00'], [later(21), '11:00']]);
    await call(owner, 'patch', `/events/${e.id}`, { rev: 2, onDay: later(14), startTime: '09:00' }).expect(404);
    await call(owner, 'patch', `/events/${e.id}`, { rev: 2, onDay: later(1), startTime: '09:00' }).expect(404);
    await call(owner, 'patch', `/events/${e.id}`, { rev: 2, onDay: later(7), audience: team('accounts') }).expect(400);
  });
  it('cancelling a series that has run keeps the past dates and drops the future', async () => {
    const owner = await h.admin();
    const e = await made(owner, { day: workDay(1), repeat: 'weekly' });
    const start = dayFrom(-8);
    await CompanyEvent.collection.updateOne({ title: 'Monthly review' }, { $set: { day: start, endDay: start, firstDay: start } });
    await call(owner, 'post', `/events/${e.id}/cancel`, { rev: 0 }).expect(200);
    expect(itemsOf(await feed(owner)).map((i) => i.day)).toEqual([start, dayFrom(-1)]);
    expect((await CompanyEvent.findById(e.id).lean()).remindAt).toBeNull();
  });
});

describe('history', () => {
  it('says who changed what, before and after, newest first; cannot be rewritten', async () => {
    const [owner, joe] = [await h.admin('Owner'), await h.member('accounts', 'Joe')];
    const e = await made(owner, { startTime: '11:00' });
    await call(owner, 'patch', `/events/${e.id}`, { rev: 0, startTime: '14:00', endTime: '15:00', audience: people(joe) }).expect(200);
    await call(owner, 'patch', `/events/${e.id}`, { rev: 1, title: 'Monthly review' }).expect(200); // nothing new
    const { changes } = (await call(owner, 'get', `/events/${e.id}/history`).expect(200)).body;
    expect(changes.map((c) => [c.action, c.who])).toEqual([['edited', 'Owner'], ['created', 'Owner']]);
    expect(changes[0].changes).toEqual([
      { field: 'startTime', from: '11:00', to: '14:00' }, { field: 'endTime', from: '12:00', to: '15:00' }, { field: 'audience', from: 'Everyone', to: 'Joe' },
    ]);
    await expect(CompanyEventChange.deleteMany({})).rejects.toThrow('append-only');
  });
});

describe('with the sales calendar', () => {
  it('sales items show for GTM only, and company events never reach the sales calendar', async () => {
    const [seller, joe, owner] = [await h.seller('Anjali'), await h.member('accounts'), await h.admin()];
    await h.make(seller, { title: 'Customer visit' }).expect(201);
    await made(owner, { title: 'All hands' });
    expect(titles(await feed(seller)).sort()).toEqual(['All hands', 'Customer visit']);
    expect(titles(await feed(joe))).toEqual(['All hands']);
    expect(titles(await h.feed(owner))).toEqual(['Customer visit']);
  });
});
