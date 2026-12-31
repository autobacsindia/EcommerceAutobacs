/** Searching the company calendar: it finds only what the same person sees on the calendar. */
import { jest } from '@jest/globals';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: CompanyEvent } = await import('../models/CompanyEvent.js');
const { default: CompanyEventChange } = await import('../models/CompanyEventChange.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { addDays } = await import('../services/salesCalendar/when.js');
const { helpers, dayFrom } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const URL = '/api/v1/staff/company-calendar';
let n = 0;
const made = async (who, over) => { n += 1; return (await h.call(who, 'post', `${URL}/events`, { clientId: `find-${n}-abcdef`, kind: 'meeting', title: 'Review', day: dayFrom(3), startTime: '11:00', endTime: '12:00', audience: { mode: 'all' }, ...over }).expect(201)).body.event; };
const search = (who, q, v = '&v=2') => h.call(who, 'get', `${URL}/search?q=${encodeURIComponent(q)}${v}`);
const titles = async (who, q) => (await search(who, q).expect(200)).body.items.map((i) => i.title);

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

it('finds every word in the title, details or place, any case, and takes signs as plain text', async () => {
  const [owner, joe] = [await h.admin(), await h.member('accounts')];
  await made(owner, { title: 'Budget review', description: 'Bring the sheets', location: 'Room 2 (upstairs)' });
  await made(owner, { title: 'Lunch' });
  expect(await titles(joe, 'budget')).toEqual(['Budget review']);
  expect(await titles(joe, 'ROOM sheets')).toEqual(['Budget review']);
  expect(await titles(joe, 'budget lunch')).toEqual([]);
  expect(await titles(joe, '2 (up')).toEqual(['Budget review']);
  expect(await titles(joe, '.*')).toEqual([]);
  await search(joe, 'b').expect(400);
  await search(joe, 'x'.repeat(81)).expect(400);
  await h.call(joe, 'get', `${URL}/search?q[$ne]=1`).expect(400);
});

it('never finds what the person cannot see: other teams, other people, personal events, cancelled ones', async () => {
  const [owner, joe, pia, left] = [await h.admin(), await h.member('accounts'), await h.member('procurement'), await h.member('accounts')];
  await made(owner, { title: 'Secret team', audience: { mode: 'teams', teams: ['procurement'] } });
  await made(owner, { title: 'Secret appraisal', kind: 'hr_event', audience: { mode: 'people', people: [pia.id] } });
  await made(pia, { title: 'Secret dentist', kind: 'personal', audience: undefined });
  const off = await made(owner, { title: 'Secret off' });
  await h.call(owner, 'post', `${URL}/events/${off.id}/cancel`, { rev: 0 }).expect(200);
  expect(await titles(joe, 'secret')).toEqual([]);
  expect((await titles(pia, 'secret')).sort()).toEqual(['Secret appraisal', 'Secret dentist', 'Secret team']);
  expect((await titles(owner, 'secret')).sort()).toEqual(['Secret appraisal', 'Secret team']);
  // An app from before personal events gets its own one as an ordinary, read-only event.
  expect((await search(pia, 'dentist', '').expect(200)).body.items[0]).toMatchObject({ category: 'event', can: { edit: false } });
  await User.updateOne({ _id: left.id }, { $set: { 'staff.active': false } });
  expect([401, 403]).toContain((await search(left, 'secret')).status);
});

it('a repeating event is one line: its next date, or the date whose own words match', async () => {
  const owner = await h.admin();
  const day = dayFrom(3);
  const e = await made(owner, { title: 'Stand-up', day, repeat: 'weekly' });
  await h.call(owner, 'patch', `${URL}/events/${e.id}`, { rev: 0, onDay: addDays(day, 14), title: 'Year planning' }).expect(200);
  expect((await search(owner, 'stand-up').expect(200)).body.items.map((i) => i.day)).toEqual([day]);
  expect((await search(owner, 'planning').expect(200)).body.items).toMatchObject([{ title: 'Year planning', day: addDays(day, 14), onDay: addDays(day, 14) }]);
});
