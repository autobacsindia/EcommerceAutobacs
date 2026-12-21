/**
 * Weekly role scorecard (/api/v1/staff/scorecard), owner item 11, 2026-12-20:
 *   - a member sees their own card, a head their team, the admin every team;
 *   - India weeks (Mon 00:00 IST → Mon 00:00 IST), last 12 only, none in the future;
 *   - an empty week is zeros (and "—" times), not an error;
 *   - a new joiner is marked; people past their last day and inactive staff are not listed;
 *   - every number comes from data already recorded, inside the week only;
 *   - times are office minutes; personal tasks never count; the list is keyset-paged.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: SalesQuotation } = await import('../models/SalesQuotation.js');
const { default: Order } = await import('../models/Order.js');
const { default: FollowUpDelay } = await import('../models/FollowUpDelay.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: StaffDeparture } = await import('../models/StaffDeparture.js');
const { default: GtmReplyDay } = await import('../models/GtmReplyDay.js');
const svc = await import('../services/roleScorecardService.js');
const { doneRank } = await import('../repositories/roleScorecardRepository.js');

const BASE = '/api/v1';
jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const oid = () => new mongoose.Types.ObjectId();
let seq = 0;
/** An ObjectId stamped at `d` (seconds), unique even for two rows in the same second. */
const oidAt = (d) => {
  seq += 1;
  const hex = mongoose.Types.ObjectId.createFromTime(Math.floor(d.getTime() / 1000)).toHexString();
  return new mongoose.Types.ObjectId(hex.slice(0, 8) + String(seq).padStart(16, '0'));
};
// IST = UTC+5:30. Week under test: Monday 2026-12-14 → Sunday 2026-12-20.
const ist = (d, hh, mm = 0) => new Date(Date.UTC(2026, 11, d, hh - 5, mm - 30));
const NOW = ist(17, 15); // Thursday 3 pm, the "current" week
const WEEK_START = ist(14, 0);

let n = 0;
/** A staff (or admin) user inserted straight into the collection. */
async function person(staff, extra = {}) {
  n += 1;
  const doc = {
    _id: oid(), name: `Person ${String(n).padStart(3, '0')}`, email: `p${n}@autobacs.test`, phone: `91${String(n).padStart(8, '0')}`,
    role: staff ? 'staff' : 'admin',
    ...(staff ? { staff: { active: true, addedAt: ist(1, 10), ...staff } } : {}),
    ...extra,
  };
  await User.collection.insertOne(doc);
  return doc;
}
const GTM_HEAD = { team: 'sales', isHead: true };
const GTM_LEAD = { team: 'sales', isHead: false, subRole: 'lead' };
const GTM_SUPPORT = { team: 'sales', isHead: false, subRole: 'support' };
const PROC_HEAD = { team: 'procurement', isHead: true };
const PROC = { team: 'procurement', isHead: false };

const card = (res, user) => res.people.find((p) => p.userId === String(user._id));

describe('the week', () => {
  it('snaps any day to its India Monday and knows the current week', () => {
    const w = svc.resolveWeek('2026-12-20', NOW);
    expect(w.startDay).toBe('2026-12-14');
    expect(w.endDay).toBe('2026-12-20');
    expect(w.from.toISOString()).toBe(WEEK_START.toISOString());
    expect(w.current).toBe(true);
    expect(w.next).toBeNull();
    expect(svc.resolveWeek('', NOW).startDay).toBe('2026-12-14');
    expect(svc.resolveWeek('2026-12-09', NOW)).toMatchObject({ startDay: '2026-12-07', current: false, next: '2026-12-14' });
  });

  it('Monday 00:00 IST starts the week; Sunday 23:59 IST still belongs to the last one', () => {
    expect(svc.istKeys(ist(14, 0)).todayKey).toBe('2026-12-14');
    expect(svc.resolveWeek(undefined, ist(14, 0)).startDay).toBe('2026-12-14');
    expect(svc.resolveWeek(undefined, ist(13, 23, 59)).startDay).toBe('2026-12-07');
  });

  it('refuses a bad date, a future week and one older than 12 weeks', () => {
    expect(() => svc.resolveWeek('14-12-2026', NOW)).toThrow(/date like/);
    expect(() => svc.resolveWeek('2026-02-30', NOW)).toThrow(/does not exist/);
    expect(() => svc.resolveWeek('2026-12-21', NOW)).toThrow(/not started/);
    expect(() => svc.resolveWeek('2026-09-01', NOW)).toThrow(/last 12 weeks/);
  });
});

describe('pure helpers', () => {
  it('median and first-reply office minutes (a 5:50 pm lead answered 10:05 next day waited 15 minutes)', () => {
    expect(svc.median([])).toBeNull();
    expect(svc.median([5, 1, 3])).toBe(3);
    expect(svc.median([1, 2, 3, 10])).toBe(3);
    const answered = ist(16, 10, 5);
    const minutes = (answered - ist(15, 17, 50)) / 60000;
    expect(svc.firstReplyOfficeMinutes([{ at: answered, min: minutes }])).toEqual([15]);
  });

  it('card kind follows the role', () => {
    const u = (staff) => ({ role: 'staff', staff: { active: true, ...staff } });
    expect(svc.cardKind(u(GTM_HEAD))).toBe('seller');
    expect(svc.cardKind(u(GTM_LEAD))).toBe('seller');
    expect(svc.cardKind(u({ team: 'sales', subRole: 'executive' }))).toBe('seller');
    expect(svc.cardKind(u(GTM_SUPPORT))).toBe('support');
    expect(svc.cardKind(u(PROC))).toBe('team');
  });
});

describe('who sees whom', () => {
  it('a member sees only themself, a head their team, the admin everyone (or one team)', async () => {
    const head = await person(GTM_HEAD);
    const lead = await person(GTM_LEAD);
    const proc = await person(PROC);
    const admin = await person(null);

    const own = await svc.roleScorecard(lead, {}, NOW);
    expect(own.scope).toBe('self');
    expect(own.people.map((p) => p.userId)).toEqual([String(lead._id)]);

    const team = await svc.roleScorecard(head, {}, NOW);
    expect(team.scope).toBe('team');
    expect(team.people.map((p) => p.userId).sort()).toEqual([String(head._id), String(lead._id)].sort());

    const all = await svc.roleScorecard(admin, {}, NOW);
    expect(all.people.map((p) => p.userId).sort()).toEqual([head, lead, proc].map((u) => String(u._id)).sort());
    expect(all.people.some((p) => p.userId === String(admin._id))).toBe(false); // admins have no card

    const one = await svc.roleScorecard(admin, { team: 'procurement' }, NOW);
    expect(one.people.map((p) => p.userId)).toEqual([String(proc._id)]);
    await expect(svc.roleScorecard(admin, { team: 'nope' }, NOW)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('a head never sees another team, whatever ?team= says', async () => {
    const head = await person(PROC_HEAD);
    await person(GTM_LEAD);
    const res = await svc.roleScorecard(head, { team: 'sales' }, NOW);
    expect(res.people.map((p) => p.userId)).toEqual([String(head._id)]);
  });

  it('over HTTP: a customer gets 403, staff get their card', async () => {
    const password = 'SecurePass123!';
    const make = async (role, staff) => {
      n += 1;
      const email = `h${n}@autobacs.test`;
      const user = await User.create({
        name: `Http ${n}`, email, phone: `92${String(n).padStart(8, '0')}`, passwordHash: await bcrypt.hash(password, 10), role,
        ...(staff ? { staff: { active: true, ...staff } } : {}),
      });
      const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
      const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
      return { user, auth: { Authorization: `Bearer ${token}` } };
    };
    const customer = await make('customer');
    await request(app).get(`${BASE}/staff/scorecard`).set(customer.auth).expect(403);
    const staff = await make('staff', PROC);
    const res = await request(app).get(`${BASE}/staff/scorecard`).set(staff.auth).expect(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.people.map((p) => p.userId)).toEqual([String(staff.user._id)]);
    await request(app).get(`${BASE}/staff/scorecard?week=bad`).set(staff.auth).expect(400);
  });
});

describe('who is listed', () => {
  it('new joiner marked; joined after the week, inactive, or past their last day: not listed', async () => {
    const admin = await person(null);
    const joiner = await person({ ...PROC, addedAt: ist(16, 11) });
    const later = await person({ ...PROC, addedAt: ist(22, 11) });
    const inactive = await person({ ...PROC, active: false });
    const leaver = await person(PROC);
    await StaffDeparture.collection.insertOne({ user: leaver._id, team: 'procurement', lastDay: '2026-12-10', active: true, createdBy: admin._id });

    const past = await svc.roleScorecard(admin, { week: '2026-12-14' }, ist(23, 12));
    const ids = past.people.map((p) => p.userId);
    expect(card(past, joiner).joinedOn).toBe('2026-12-16');
    expect(ids).not.toContain(String(later._id));
    expect(ids).not.toContain(String(inactive._id));
    expect(ids).not.toContain(String(leaver._id));
  });

  it('an empty week: zeros and no times, not an error', async () => {
    const lead = await person(GTM_LEAD);
    const proc = await person(PROC);
    const res = await svc.roleScorecard(await person(null), {}, NOW);
    expect(card(res, lead)).toMatchObject({
      kind: 'seller', joinedOn: null,
      leads: { taken: 0, followedUp: 0, firstReplies: 0, firstReplyOfficeMinutes: null },
      whatsapp: { replies: 0, avgOfficeMinutes: null },
      quotes: { made: 0, fromLeads: 0, madeValue: 0, won: 0, wonValue: 0 },
      orders: { paid: 0, value: 0 },
      hotSoup: { late: 0, inTime: 0 },
      tasks: { done: 0, overdue: 0 },
    });
    expect(card(res, proc)).toMatchObject({ kind: 'team', leads: null, whatsapp: null, quotes: null, orders: null, tasks: { done: 0, overdue: 0 } });
  });

  it('pages of 50 people with a keyset cursor; a bad cursor is refused', async () => {
    const admin = await person(null);
    for (let i = 0; i < 53; i += 1) await person(PROC);
    const first = await svc.roleScorecard(admin, {}, NOW);
    expect(first.people).toHaveLength(50);
    expect(first.nextCursor).toBeTruthy();
    const second = await svc.roleScorecard(admin, { cursor: first.nextCursor }, NOW);
    expect(second.people).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    const all = new Set([...first.people, ...second.people].map((p) => p.userId));
    expect(all.size).toBe(53);
    await expect(svc.roleScorecard(admin, { cursor: 'zzz' }, NOW)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('the numbers (inside the week only)', () => {
  it('a seller: leads, first reply, WhatsApp, quotes, wins, paid orders', async () => {
    const lead = await person(GTM_LEAD);
    const other = await person(GTM_LEAD);
    const rep = await SalesRep.collection.insertOne({ name: lead.name, user: lead._id });
    const repId = rep.insertedId;

    // Leads taken: two website leads this week (one auto, one claimed), one last Sunday night (out).
    await Lead.collection.insertMany([
      { identityKey: 'k1', assignedRep: repId, assignedAt: ist(15, 11), updatedAt: ist(15, 11), activities: [] },
      { identityKey: 'k2', assignedRep: repId, assignedAt: ist(16, 12), updatedAt: ist(16, 14), activities: [{ type: 'follow_up', by: lead._id, at: ist(16, 14) }] },
      { identityKey: 'k3', assignedRep: repId, assignedAt: ist(13, 23, 59), updatedAt: ist(13, 23, 59), activities: [] },
    ]);
    // Meta: taken Tue 5:50 pm, first follow-up Wed 10:05 → 15 office minutes; another person's entry ignored.
    const answered = ist(16, 10, 5);
    await MetaLead.collection.insertMany([
      {
        sheetKey: 'a', followingUpBy: lead._id, followingUpAt: ist(15, 17, 50),
        followUpLog: [
          { type: 'claim', at: ist(15, 17, 50), by: lead._id },
          { type: 'follow_up', at: answered, by: lead._id, minutesSinceClaim: (answered - ist(15, 17, 50)) / 60000 },
          { type: 'follow_up', at: ist(16, 12), by: lead._id },
        ],
      },
      { sheetKey: 'b', followingUpBy: other._id, followingUpAt: ist(15, 12), followUpLog: [{ type: 'follow_up', at: ist(15, 13), by: other._id, minutesSinceClaim: 60 }] },
    ]);
    // WhatsApp: Mon 3 replies / 30 office min, Sun of the week 1 / 10; last week's day ignored.
    await GtmReplyDay.collection.insertMany([
      { _id: `${lead._id}:2026-12-14`, user: lead._id, day: '2026-12-14', replies: 3, officeMinutes: 30, chats: [] },
      { _id: `${lead._id}:2026-12-20`, user: lead._id, day: '2026-12-20', replies: 1, officeMinutes: 10, chats: [] },
      { _id: `${lead._id}:2026-12-13`, user: lead._id, day: '2026-12-13', replies: 9, officeMinutes: 900, chats: [] },
    ]);
    // Quotes: two made this week (one from a lead), one made last week and won this week, one won last week.
    await SalesQuotation.collection.insertMany([
      { number: 'Q-1', _id: oidAt(ist(15, 12)), salesUser: lead._id, status: 'open', totalAmount: 10000, lead: { kind: 'lead', id: oid(), name: 'A' } },
      { number: 'Q-2', _id: oidAt(ist(16, 12)), salesUser: lead._id, status: 'open', totalAmount: 5000 },
      { number: 'Q-3', _id: oidAt(ist(9, 12)), salesUser: lead._id, status: 'accepted', acceptedAt: ist(17, 11), totalAmount: 24500 },
      { number: 'Q-4', _id: oidAt(ist(8, 12)), salesUser: lead._id, status: 'accepted', acceptedAt: ist(12, 11), totalAmount: 99999 },
    ]);
    // Paid orders this week (₹24,500); an unpaid one and last week's paid one do not count.
    await Order.collection.insertMany([
      { salesUser: lead._id, paymentStatus: 'paid', createdAt: ist(17, 11), totalAmount: 24500 },
      { salesUser: lead._id, paymentStatus: 'pending', createdAt: ist(17, 12), totalAmount: 800 },
      { salesUser: lead._id, paymentStatus: 'paid', createdAt: ist(12, 12), totalAmount: 1000 },
    ]);

    const res = await svc.roleScorecard(lead, {}, NOW);
    expect(res.people[0]).toMatchObject({
      kind: 'seller', role: 'GTM lead', teamLabel: 'GTM',
      leads: { taken: 3, followedUp: 2, firstReplies: 1, firstReplyOfficeMinutes: 15 },
      whatsapp: { replies: 4, avgOfficeMinutes: 10 },
      quotes: { made: 2, fromLeads: 1, madeValue: 15000, won: 1, wonValue: 24500 },
      orders: { paid: 1, value: 24500 },
    });
  });

  it('customer support: leads followed up and WhatsApp, no quotes or orders', async () => {
    const support = await person(GTM_SUPPORT);
    await GtmReplyDay.collection.insertOne({ _id: `${support._id}:2026-12-15`, user: support._id, day: '2026-12-15', replies: 2, officeMinutes: 8, chats: [] });
    const res = await svc.roleScorecard(support, {}, NOW);
    expect(res.people[0]).toMatchObject({ kind: 'support', role: 'Customer support', leads: { taken: null }, whatsapp: { replies: 2, avgOfficeMinutes: 4 }, quotes: null, orders: null });
  });

  it('hot soup: went late (charged to who held it then) and close calls finished in time', async () => {
    const proc = await person(PROC);
    const other = await person(PROC);
    const step = (extra) => ({ key: String(oid()), subject: 'supplier_return', stage: 'answer', team: 'procurement', itemKind: 'item', itemId: oid(), ...extra });
    await FollowUpDelay.collection.insertMany([
      step({ _id: oidAt(ist(14, 11)), ownerAtLate: { user: proc._id }, owner: { user: other._id }, lateAt: ist(15, 12), open: true }),
      step({ _id: oidAt(ist(5, 11)), ownerAtLate: { user: proc._id }, owner: { user: proc._id }, lateAt: ist(10, 12), open: false, resolvedAt: ist(15, 12) }),
      step({ _id: oidAt(ist(15, 11)), owner: { user: proc._id }, lateAt: null, open: false, resolvedAt: ist(16, 12) }),
      step({ _id: oidAt(ist(15, 11)), owner: { user: proc._id }, lateAt: null, open: true, resolvedAt: null }),
      step({ _id: oidAt(ist(10, 11)), owner: { user: proc._id }, lateAt: null, open: false, resolvedAt: ist(11, 12) }),
    ]);
    const res = await svc.roleScorecard(proc, {}, NOW);
    expect(res.people[0].hotSoup).toEqual({ late: 1, inTime: 1 });
  });

  it('tasks: done this week, overdue right now; personal tasks never; past weeks show no "overdue now"', async () => {
    const proc = await person(PROC);
    const mate = await person(PROC);
    let num = 0;
    const task = (extra) => { num += 1; return { number: num, assignees: [{ user: proc._id }], ...extra }; };
    await StaffTask.collection.insertMany([
      task({ bucket: 'done', rank: doneRank(ist(15, 12)), completedAt: ist(15, 12) }),
      task({ bucket: 'done', rank: doneRank(ist(16, 12)), completedAt: ist(16, 12), assignees: [{ user: proc._id }, { user: mate._id }] }),
      task({ bucket: 'done', rank: doneRank(ist(13, 23, 59)), completedAt: ist(13, 23, 59) }),
      task({ bucket: 'done', rank: doneRank(ist(15, 12)), completedAt: ist(15, 12), personal: true }),
      task({ bucket: 'open', rank: '2026-12-16', dueOn: '2026-12-16' }), // yesterday: overdue
      task({ bucket: 'open', rank: '2026-12-17 11:00', dueOn: '2026-12-17', dueTime: '11:00' }), // today 11 am, now 3 pm: overdue
      task({ bucket: 'open', rank: '2026-12-17', dueOn: '2026-12-17' }), // today, no time: not yet
      task({ bucket: 'open', rank: '2026-12-17 17:00', dueOn: '2026-12-17', dueTime: '17:00' }), // later today: not yet
      task({ bucket: 'open', rank: '9999-12-31' }), // no date
      task({ bucket: 'open', rank: '2026-12-01', dueOn: '2026-12-01', personal: true }), // private
      task({ bucket: 'archived', rank: 'a1' }),
    ]);
    const res = await svc.roleScorecard(await person(null), {}, NOW);
    expect(card(res, proc).tasks).toEqual({ done: 2, overdue: 2 });
    expect(card(res, mate).tasks).toEqual({ done: 1, overdue: 0 });

    const past = await svc.roleScorecard(proc, { week: '2026-12-07' }, NOW);
    expect(past.people[0].tasks).toEqual({ done: 1, overdue: null });
  });
});
