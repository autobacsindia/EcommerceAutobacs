/**
 * GTM activity + the daily follow-up target (/api/v1/staff/sales-activity), owner
 * 2026-12-17. The rules under test:
 *   - a completed follow-up = one customer, one real contact, with a result, per day;
 *   - "No response" counts only after a Call tap or a sent message to that customer;
 *   - the same customer twice the same day (two outcomes, lead + chat, a retry) = 1;
 *   - everyone's numbers: admin + GTM head only (403 for anyone else);
 *   - only the admin changes the target;
 *   - streaks skip Sundays / office holidays and never count an unfinished today;
 *   - a lead taken counts once per lead per day toward "new leads taken" (2026-12-18).
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesActivity } = await import('../models/SalesActivity.js');
const svc = await import('../services/salesActivityService.js');

const BASE = '/api/v1/staff/sales-activity';
jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff = null) {
  n += 1;
  const email = `sa${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `91000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4), role,
    ...(staff ? { staff: { active: true, ...staff } } : {}),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const GTM_HEAD = { team: 'sales', isHead: true };
const GTM_EXEC = { team: 'sales', isHead: false, subRole: 'executive' };

// Thursday 2026-12-17 11:00 IST.
const ist = (d, hh, mm = 0) => new Date(Date.UTC(2026, 11, d, hh - 5, mm - 30));
const NOW = ist(17, 11);

describe('what counts as a completed follow-up', () => {
  it('a real outcome counts once per customer per day, whatever the source', async () => {
    const user = { _id: '65a0000000000000000000a1', name: 'Anu' };
    const base = { user, at: NOW };
    expect(await svc.recordFollowUpOutcome({ ...base, source: 'lead', subjectId: 'L1', phone: '+91 98765 43210', outcome: 'responded' })).toBe(true);
    // the same customer again: a second outcome, a Meta lead, a WhatsApp message
    expect(await svc.recordFollowUpOutcome({ ...base, source: 'lead', subjectId: 'L1', phone: '9876543210', outcome: 'converted' })).toBe(false);
    expect(await svc.recordFollowUpOutcome({ ...base, source: 'meta_lead', subjectId: 'M1', phone: '919876543210', outcome: 'whatsapp' })).toBe(false);
    await svc.recordMessageSent({ user, phone: '+919876543210', key: 'k1', at: NOW });
    expect(await SalesActivity.countDocuments({ kind: 'follow_up' })).toBe(1);
    expect(await SalesActivity.countDocuments({ kind: 'message' })).toBe(1);
    // the next day it counts again
    expect(await svc.recordFollowUpOutcome({ ...base, at: ist(18, 11), source: 'lead', subjectId: 'L1', phone: '9876543210', outcome: 'responded' })).toBe(true);
  });

  it('"No response" counts only after a Call tap or a message to that customer the same day', async () => {
    const { user } = await login('staff', GTM_EXEC);
    const lead = await Lead.create({ name: 'Ravi', phone: '9876500001', identityKey: 'phone:9876500001', source: 'website' });
    const tap = () => svc.recordFollowUpOutcome({ user, source: 'lead', subjectId: String(lead._id), phone: lead.phone, outcome: 'no_response', at: NOW });
    expect(await tap()).toBe(false);
    expect(await SalesActivity.countDocuments({ kind: 'follow_up' })).toBe(0);
    await svc.recordCallTap(user, { source: 'lead', id: String(lead._id) }, ist(17, 10, 55));
    expect(await tap()).toBe(true);
  });

  it('a call tap yesterday does not make today\'s "No response" count', async () => {
    const user = { _id: '65a0000000000000000000a2', name: 'Abhi', role: 'admin' };
    await svc.recordCallTap(user, { source: 'whatsapp', id: '+919876500002' }, ist(16, 17));
    expect(await svc.recordFollowUpOutcome({ user, source: 'whatsapp', subjectId: 'x', phone: '9876500002', outcome: 'no_response', at: NOW })).toBe(false);
  });

  it('call taps count once per customer per 10 minutes; the number comes from our record', async () => {
    const { user } = await login('staff', GTM_EXEC);
    expect((await svc.recordCallTap(user, { source: 'whatsapp', id: '+919876500003' }, ist(17, 11, 1))).counted).toBe(true);
    expect((await svc.recordCallTap(user, { source: 'whatsapp', id: '+919876500003' }, ist(17, 11, 4))).counted).toBe(false);
    expect((await svc.recordCallTap(user, { source: 'whatsapp', id: '+919876500003' }, ist(17, 11, 15))).counted).toBe(true);
    await expect(svc.recordCallTap(user, { source: 'lead', id: '65a0000000000000000000ff' }, NOW)).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.recordCallTap(user, { source: 'bogus', id: 'x' }, NOW)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('a bad outcome or no customer counts nothing and never throws', async () => {
    const user = { _id: '65a0000000000000000000a3' };
    expect(await svc.recordFollowUpOutcome({ user, source: 'lead', subjectId: '', phone: '', outcome: 'responded' })).toBe(false);
    expect(await svc.recordFollowUpOutcome({ user, source: 'lead', subjectId: 'L', phone: '9876543210', outcome: 'made_up' })).toBe(false);
    expect(await svc.recordFollowUpOutcome({ user: null, source: 'lead', subjectId: 'L', phone: '9876543210', outcome: 'responded' })).toBe(false);
  });
});

describe('streaks and badges', () => {
  const day = (d, followUps) => ({ day: `2026-12-${String(d).padStart(2, '0')}`, followUps, messages: 0, calls: 0 });

  it('counts workdays in a row at target; Sunday is skipped; an unfinished today does not break it', () => {
    // Fri 11, Sat 12 at target, Sun 13 nothing, Mon 14, Tue 15, Wed 16 at target, Thu 17 (today) 10.
    const days = [day(10, 5), day(11, 50), day(12, 60), day(13, 0), day(14, 50), day(15, 55), day(16, 70), day(17, 10)];
    expect(svc.streakOf(days, 50, '2026-12-17')).toBe(5);
    expect(svc.streakOf(days.map((d) => (d.day === '2026-12-17' ? { ...d, followUps: 50 } : d)), 50, '2026-12-17')).toBe(6);
    expect(svc.streakOf(days.map((d) => (d.day === '2026-12-15' ? { ...d, followUps: 49 } : d)), 50, '2026-12-17')).toBe(1);
  });

  it('badges follow the data', () => {
    const days = [day(14, 50), day(15, 100), day(16, 52), day(17, 50)];
    const keys = svc.badgesOf({ days, target: 50, streak: 4, today: '2026-12-17' }).map((b) => b.key);
    expect(keys).toEqual(expect.arrayContaining(['target_today', 'first_target', 'streak_3', 'century']));
    expect(keys).not.toContain('streak_5');
    expect(svc.badgesOf({ days: [day(17, 3)], target: 50, streak: 0, today: '2026-12-17' })).toEqual([]);
  });
});

describe('the API', () => {
  it('my day: counts, target, how many are left', async () => {
    const me = await login('staff', GTM_EXEC);
    for (let i = 0; i < 3; i += 1) {
      await svc.recordFollowUpOutcome({ user: me.user, source: 'lead', subjectId: `L${i}`, phone: `98765000${10 + i}`, outcome: 'responded', at: new Date() });
    }
    await svc.recordMessageSent({ user: me.user, phone: '+919876500099', key: 'k9', at: new Date() });
    const res = await request(app).get(`${BASE}/me`).set(me.auth).expect(200);
    expect(res.body).toMatchObject({ target: 50, followUps: 4, messages: 1, calls: 0, left: 46 });
    expect(res.body.week).toHaveLength(7);
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });

  it('my day is for the GTM team and the admin only', async () => {
    const accounts = await login('staff', { team: 'accounts', isHead: true });
    await request(app).get(`${BASE}/me`).set(accounts.auth).expect(403);
    await request(app).get(`${BASE}/me`).expect(401);
  });

  it("everyone's numbers: the admin and the GTM head; 403 for a GTM member and other teams", async () => {
    const exec = await login('staff', GTM_EXEC);
    await svc.recordFollowUpOutcome({ user: exec.user, source: 'lead', subjectId: 'L', phone: '9876500011', outcome: 'responded', at: new Date() });
    for (const who of [await login('admin'), await login('staff', GTM_HEAD)]) {
      const res = await request(app).get(`${BASE}/team`).set(who.auth).expect(200);
      const row = res.body.people.find((p) => p.id === String(exec.user._id));
      expect(row.totals).toMatchObject({ followUps: 1 });
      expect(row.days).toHaveLength(1);
    }
    await request(app).get(`${BASE}/team`).set(exec.auth).expect(403);
    await request(app).get(`${BASE}/team`).set((await login('staff', { team: 'marketing', isHead: true })).auth).expect(403);
  });

  it('a date range: one row per day, bounded, and bad dates are a 400', async () => {
    const admin = await login('admin');
    const ok = await request(app).get(`${BASE}/team?from=2026-12-01&to=2026-12-10`).set(admin.auth).expect(200);
    expect(ok.body).toMatchObject({ from: '2026-12-01', to: '2026-12-10' });
    await login('staff', GTM_EXEC);
    const again = await request(app).get(`${BASE}/team?from=2026-12-01&to=2026-12-10`).set(admin.auth).expect(200);
    expect(again.body.people[0].days).toHaveLength(10);
    await request(app).get(`${BASE}/team?from=2026-01-01&to=2026-12-10`).set(admin.auth).expect(400);
    await request(app).get(`${BASE}/team?from=2026-12-10&to=2026-12-01`).set(admin.auth).expect(400);
  });

  it('only the admin changes the target; it is used at once', async () => {
    const admin = await login('admin');
    const head = await login('staff', GTM_HEAD);
    await request(app).put(`${BASE}/target`).set(head.auth).send({ dailyFollowUps: 10 }).expect(403);
    await request(app).put(`${BASE}/target`).set(admin.auth).send({ dailyFollowUps: 0 }).expect(400);
    await request(app).put(`${BASE}/target`).set(admin.auth).send({ dailyFollowUps: 'abc' }).expect(400);
    const res = await request(app).put(`${BASE}/target`).set(admin.auth).send({ dailyFollowUps: 40 }).expect(200);
    expect(res.body.target).toMatchObject({ dailyFollowUps: 40 });
    const mine = await request(app).get(`${BASE}/me`).set(head.auth).expect(200);
    expect(mine.body).toMatchObject({ target: 40, left: 40 });
  });

  it('a call tap through the API', async () => {
    const me = await login('staff', GTM_EXEC);
    const res = await request(app).post(`${BASE}/calls`).set(me.auth).send({ source: 'whatsapp', id: '+919876500077' }).expect(200);
    expect(res.body.counted).toBe(true);
    await request(app).post(`${BASE}/calls`).set((await login('customer')).auth).send({ source: 'whatsapp', id: '+919876500077' }).expect(403);
  });
});

describe('new leads taken today (owner 2026-12-18: 50 a day)', () => {
  it('counts once per lead per day; a second lead counts; bad input never counts', async () => {
    const user = { _id: '65a0000000000000000000b1', name: 'Anu' };
    expect(await svc.recordLeadTaken({ user, source: 'lead', subjectId: 'L1', at: NOW })).toBe(true);
    // take → release → take again, or a retried request: still one
    expect(await svc.recordLeadTaken({ user, source: 'lead', subjectId: 'L1', at: ist(17, 15) })).toBe(false);
    expect(await svc.recordLeadTaken({ user, source: 'meta_lead', subjectId: 'L1', at: NOW })).toBe(true);
    // the next day the same lead counts again
    expect(await svc.recordLeadTaken({ user, source: 'lead', subjectId: 'L1', at: ist(18, 11) })).toBe(true);
    expect(await svc.recordLeadTaken({ user, source: 'whatsapp', subjectId: 'x', at: NOW })).toBe(false);
    expect(await svc.recordLeadTaken({ user, source: 'lead', subjectId: '', at: NOW })).toBe(false);
    expect(await svc.recordLeadTaken({ user: null, source: 'lead', subjectId: 'L2', at: NOW })).toBe(false);
    // a take is not a follow-up
    expect(await SalesActivity.countDocuments({ kind: 'follow_up' })).toBe(0);
    expect(await SalesActivity.countDocuments({ kind: 'take', day: '2026-12-17' })).toBe(2);
  });

  it('taking a website lead through the API counts; losing the race does not', async () => {
    const a = await login('staff', GTM_EXEC);
    const b = await login('staff', GTM_EXEC);
    const lead = await Lead.create({
      name: 'Ravi', phone: '9876500011', identityKey: 'phone:9876500011', primarySource: 'payment_failed', status: 'new',
      sources: [{ type: 'payment_failed', snapshot: { total: 1000, itemCount: 1 } }],
    });
    await request(app).post(`/api/v1/staff/leads/${lead._id}/follow-up`).set(a.auth).expect(200);
    await request(app).post(`/api/v1/staff/leads/${lead._id}/follow-up`).set(b.auth).expect(409);
    const mine = await request(app).get(`${BASE}/me`).set(a.auth).expect(200);
    expect(mine.body).toMatchObject({ taken: 1, takenTarget: 50, takenLeft: 49, followUps: 0, overdue: 0 });
    const theirs = await request(app).get(`${BASE}/me`).set(b.auth).expect(200);
    expect(theirs.body).toMatchObject({ taken: 0 });
    // the team report: each person's new leads, and the target they are judged against
    const admin = await login('admin');
    const team = (await request(app).get(`${BASE}/team`).set(admin.auth).expect(200)).body;
    expect(team).toMatchObject({ target: 50, takenTarget: 50 });
    expect(team.people.map((p) => p.totals.taken).sort()).toEqual([0, 1]);
  });

  it('the admin sets the new-leads target on its own; the follow-up target stays', async () => {
    const admin = await login('admin');
    await request(app).put(`${BASE}/target`).set(admin.auth).send({}).expect(400);
    await request(app).put(`${BASE}/target`).set(admin.auth).send({ dailyNewLeads: 0 }).expect(400);
    const res = await request(app).put(`${BASE}/target`).set(admin.auth).send({ dailyNewLeads: 30 }).expect(200);
    expect(res.body.target).toMatchObject({ dailyNewLeads: 30, dailyFollowUps: 50 });
  });
});
