/** The whole calendar's history: who may read which part, before and after, paging, no leave details. */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: CompanyEventChange } = await import('../models/CompanyEventChange.js');
const { default: EmployeeProfile } = await import('../models/hr/EmployeeProfile.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: OnDutyRequest } = await import('../models/hr/OnDutyRequest.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { loadHrModels } = await import('../scripts/create-hr-indexes.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { helpers, dayFrom, workDay } = await import('./helpers/calendarStaff.js');
const h = helpers(app, User);

const CAL = '/api/v1/staff/company-calendar';
const BY = new mongoose.Types.ObjectId();
let n = 0;
const make = async (who, over = {}) => { n += 1; return (await h.call(who, 'post', `${CAL}/events`, { clientId: `form-${n}-abcdef`, kind: 'meeting', title: 'Review', day: workDay(5), startTime: '11:00', endTime: '', audience: { mode: 'teams', teams: ['accounts'] }, reminderMin: null, ...over }).expect(201)).body.event; };
const history = async (who, cursor = '') => (await h.call(who, 'get', `${CAL}/history${cursor && `?cursor=${encodeURIComponent(cursor)}`}`).expect(200)).body;
const head = async (team, name) => { const u = await h.member(team, name); await User.updateOne({ _id: u.id }, { $set: { 'staff.isHead': true } }); return u; };

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); await Promise.all((await loadHrModels()).map((M) => M.init())); });
beforeEach(async () => {
  await FeatureFlag.updateOne({ app: 'team-panel', key: 'company-calendar' }, { $set: { enabled: true } }, { upsert: true });
  await cacheService.delete(featureCacheKey('team-panel'));
});
afterEach(() => dbHandler.clearDatabase());
afterAll(async () => { await dbHandler.closeDatabase(); cronService?.shutdown?.(); adaptiveThrottlingService?.shutdown?.(); });

it('each sees the changes to what they may change, an employee only to what they made', async () => {
  const [owner, boss, other, hr, joe] = [await h.admin('Owner'), await head('accounts', 'Boss'), await head('procurement', 'Other'), await h.member('hr', 'Hema'), await h.member('accounts', 'Joe')];
  const e = await make(boss, { title: 'Accounts review' });
  await make(owner, { title: 'Owner talk', audience: { mode: 'all' } });
  await make(hr, { title: 'Induction', kind: 'hr_event', audience: { mode: 'all' } });
  await h.call(hr, 'post', '/api/v1/hr/holidays', { date: dayFrom(20), name: 'Holi' }).expect(201);
  await h.call(boss, 'patch', `${CAL}/events/${e.id}`, { rev: 0, startTime: '14:00', endTime: '' }).expect(200);
  await h.call(boss, 'post', `${CAL}/events/${e.id}/cancel`, { rev: 1, note: 'Rain' }).expect(200);

  expect((await history(boss)).changes).toMatchObject([
    { action: 'cancelled', title: 'Accounts review', who: 'Boss', note: 'Rain', eventId: e.id },
    { action: 'edited', changes: [{ field: 'startTime', from: '11:00', to: '14:00' }] },
    { action: 'created' },
  ]);
  expect((await history(other)).changes).toEqual([]);
  expect((await history(hr)).changes.map((c) => c.title)).toEqual(['Holi', 'Induction']);
  expect((await history(owner)).changes).toHaveLength(6);
  expect((await history(joe)).changes).toEqual([]);
  await make(joe, { title: 'Joe asks', audience: { mode: 'people', people: [other.id] } });
  expect((await history(joe)).changes.map((c) => c.title)).toEqual(['Joe asks']);
  expect((await history(boss)).changes.map((c) => c.title)).not.toContain('Joe asks');
});

it('HR\'s side: holidays, the salary date and home days, with no reason, place or amount', async () => {
  const [hr, joe] = [await h.member('hr', 'Hema'), await h.member('accounts', 'Joe')];
  const p = await EmployeeProfile.create({ employeeCode: 'AB-1', status: 'active', name: 'Joe', user: joe.id, team: 'accounts', joinDate: '2025-01-01', createdBy: BY });
  const day = workDay(20);
  const { holiday } = (await h.call(hr, 'post', '/api/v1/hr/holidays', { date: day, name: 'Holi' }).expect(201)).body;
  const changed = (await h.call(hr, 'patch', `/api/v1/hr/holidays/${holiday.id}`, { ...holiday, name: 'Holi festival', optional: true }).expect(200)).body.holiday;
  await h.call(hr, 'delete', `/api/v1/hr/holidays/${changed.id}`).expect(200);
  const month = dayFrom(40).slice(0, 7);
  const was = (await h.call(joe, 'get', `${CAL}/?from=${month}-01&to=${month}-28`)).body.items.find((i) => i.category === 'salary').day;
  const date = was.endsWith('-08') ? `${month}-09` : `${month}-08`;
  await h.call(hr, 'put', `${CAL}/salary/${month}`, { date, was }).expect(200);
  const od = await OnDutyRequest.create({ number: 'WFH-1', kind: 'work_from_home', employee: p._id, from: day, to: day, session: 'full', days: [{ date: day, session: 'full' }], place: 'secret place', reason: 'secret reason', clientRequestId: 'x1', status: 'pending_hr', requestedBy: BY });
  await h.call(hr, 'post', `/api/v1/hr/on-duty/${od._id}/decide`, { decision: 'approved', rev: od.rev ?? 0, note: 'secret note' }).expect(200);
  await h.call(hr, 'post', `/api/v1/hr/on-duty/${od._id}/cancel`, {}).expect(200);
  // Not the calendar's business: another setting, a request that was never approved.
  await HrAuditLog.create([{ action: 'settings.updated', entity: 'HrSettings', changes: [{ field: 'offlineMaxHours', from: 1, to: 2 }] }, { action: 'leave.cancelled', entity: 'LeaveRequest', changes: [{ field: 'status', from: 'pending_hr', to: 'cancelled' }] }]);

  const { changes, next } = await history(hr);
  expect(next).toBeNull();
  expect(changes).toMatchObject([
    { kind: 'home', action: 'cancelled', title: 'Joe', day, endDay: day },
    { kind: 'home', action: 'approved', title: 'Joe' },
    { kind: 'salary', month, changes: [{ field: 'salaryDate', from: 'The usual date', to: date }] },
    { kind: 'holiday', action: 'removed', title: 'Holi festival', day },
    { kind: 'holiday', action: 'edited', title: 'Holi festival', changes: expect.arrayContaining([{ field: 'name', from: 'Holi', to: 'Holi festival' }, { field: 'optional', from: 'Office closed', to: 'Optional' }]) },
    { kind: 'holiday', action: 'created', title: 'Holi', day },
  ]);
  expect(JSON.stringify(changes)).not.toMatch(/secret/);
});

it('pages through both logs without a gap or a repeat, also within one instant', async () => {
  const owner = await h.admin();
  const at = new Date();
  await CompanyEventChange.insertMany(Array.from({ length: 50 }, (_, i) => ({ _id: `${new mongoose.Types.ObjectId()}:0`, event: BY, rev: 0, title: `e${i}`, action: 'created', by: BY, at: new Date(at - (i % 5) * 1000) })));
  await HrAuditLog.insertMany(Array.from({ length: 25 }, (_, i) => ({ action: 'holiday.created', entity: 'HrHoliday', entityId: new mongoose.Types.ObjectId(), changes: [{ field: 'name', from: null, to: `h${i}` }], createdAt: new Date(at - (i % 5) * 1000) })));
  const seen = [];
  let cursor = '';
  for (let i = 0; i < 5; i += 1) { const r = await history(owner, cursor); seen.push(...r.changes.map((c) => c.title)); cursor = r.next; if (!cursor) break; }
  expect(seen).toHaveLength(75); expect(new Set(seen).size).toBe(75);
  for (const bad of ['x', Buffer.from('{"e":[1,{"$gt":""}]}').toString('base64url'), Buffer.from('null').toString('base64url')]) await h.call(owner, 'get', `${CAL}/history?cursor=${bad}`).expect(400);
});
