/**
 * GTM metrics (/api/v1/staff/gtm-metrics), owner 2026-12-16:
 *   - only the admin and the GTM head see them; every other role gets 403;
 *   - reply time = office minutes the oldest unanswered customer message waited;
 *     AI replies do not stop the clock; a message with nobody waiting is not a reply;
 *   - closing rate = paid orders credited ÷ customers responded to (chats + leads +
 *     Meta leads), two separate numbers.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: Order } = await import('../models/Order.js');
const { default: GtmReplyDay } = await import('../models/GtmReplyDay.js');
const metrics = await import('../services/gtmMetricsService.js');

const BASE = '/api/v1';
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
  const email = `m${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `90000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 10), role,
    ...(staff ? { staff: { active: true, ...staff } } : {}),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const GTM_HEAD = { team: 'sales', isHead: true };
const GTM_LEAD = { team: 'sales', isHead: false, subRole: 'lead' };

// Monday 2026-12-14, IST = UTC+5:30.
const ist = (d, hh, mm = 0) => new Date(Date.UTC(2026, 11, d, hh - 5, mm - 30));

describe('who may see the metrics', () => {
  it('the admin and the GTM head: 200', async () => {
    for (const who of [await login('admin'), await login('staff', GTM_HEAD)]) {
      const res = await request(app).get(`${BASE}/staff/gtm-metrics`).set(who.auth).expect(200);
      expect(res.body.definitions.replyTime).toMatch(/Office minutes/);
    }
  });

  it.each([
    ['a GTM lead', GTM_LEAD],
    ['a GTM executive', { team: 'sales', isHead: false, subRole: 'executive' }],
    ['customer support', { team: 'sales', isHead: false, subRole: 'support' }],
    ['the Accounts head', { team: 'accounts', isHead: true }],
    ['the Marketing head', { team: 'marketing', isHead: true }],
  ])('%s: 403', async (_name, staff) => {
    const who = await login('staff', staff);
    await request(app).get(`${BASE}/staff/gtm-metrics`).set(who.auth).expect(403);
  });

  it('a customer is refused, and nobody signed in is 401', async () => {
    const who = await login('customer');
    const res = await request(app).get(`${BASE}/staff/gtm-metrics`).set(who.auth);
    expect([401, 403]).toContain(res.status);
    await request(app).get(`${BASE}/staff/gtm-metrics`).expect(401);
  });
});

describe('reply time (waitOf)', () => {
  const inMsg = (at) => ({ dir: 'in', at });
  const staff = (at) => ({ dir: 'out', by: 'staff', state: 'sent', at });
  const ai = (at) => ({ dir: 'out', by: 'assistant', state: 'sent', at });

  it('office minutes from the oldest unanswered customer message', () => {
    expect(metrics.waitOf([inMsg(ist(14, 11)), inMsg(ist(14, 11, 20))], ist(14, 11, 45))).toBe(45);
  });

  it('a message at night waits from 10:00 the next office day; Sunday is not counted', () => {
    // Saturday 19:00 → Monday 10:30 = 30 office minutes.
    expect(metrics.waitOf([inMsg(ist(12, 19))], ist(14, 10, 30))).toBe(30);
  });

  it('an AI reply does not stop the clock', () => {
    expect(metrics.waitOf([inMsg(ist(14, 11)), ai(ist(14, 11, 1))], ist(14, 12))).toBe(60);
  });

  it('messages answered by a person before do not count; nobody waiting = not a reply', () => {
    expect(metrics.waitOf([inMsg(ist(14, 10)), staff(ist(14, 10, 5)), inMsg(ist(14, 11))], ist(14, 11, 10))).toBe(10);
    expect(metrics.waitOf([inMsg(ist(14, 10)), staff(ist(14, 10, 5))], ist(14, 12))).toBeNull();
  });
});

describe('the numbers', () => {
  it('reply time and closing rate per GTM, as two separate numbers', async () => {
    const admin = await login('admin');
    const { user: priya } = await login('staff', GTM_LEAD);
    const { user: arjun } = await login('staff', GTM_LEAD);
    const now = ist(16, 15);

    // Priya: two replies (10 and 30 office minutes) on two chats, plus a nudge with nobody waiting on a third.
    await metrics.recordPanelReply({ user: priya, phone: '+919800000001', messagesBefore: [{ dir: 'in', at: ist(15, 11) }], sentAt: ist(15, 11, 10) });
    await metrics.recordPanelReply({ user: priya, phone: '+919800000002', messagesBefore: [{ dir: 'in', at: ist(16, 12) }], sentAt: ist(16, 12, 30) });
    await metrics.recordPanelReply({ user: priya, phone: '+919800000003', messagesBefore: [], sentAt: ist(16, 13) });
    // ...a follow-up on a website lead and on a Meta lead.
    await Lead.collection.insertOne({
      identityKey: 'phone:1', name: 'L', status: 'contacted', leadScore: 1, sources: [], createdAt: ist(10, 10), updatedAt: ist(16, 10),
      activities: [{ type: 'follow_up', by: priya._id, at: ist(16, 10) }, { type: 'follow_up', by: priya._id, at: ist(1, 10) }],
    });
    await MetaLead.collection.insertOne({
      sheetKey: 'k1', tab: 'Project Enquiry', followUpLog: [{ type: 'follow_up', by: priya._id, byName: priya.name, at: ist(15, 16) }],
    });
    // ...and 2 paid sales; an unpaid one and an older one do not count.
    const order = (salesUser, paymentStatus, createdAt) => ({ _id: new mongoose.Types.ObjectId(), salesUser, paymentStatus, createdAt, totalAmount: 1000 });
    await Order.collection.insertMany([
      order(priya._id, 'paid', ist(15, 12)), order(priya._id, 'paid', ist(16, 9)),
      order(priya._id, 'pending', ist(16, 9)), order(priya._id, 'paid', ist(1, 9)),
    ]);

    const body = await metrics.gtmMetrics(admin.user, { days: 7 }, now);
    const p = body.people.find((x) => x.userId === String(priya._id));
    expect(p.replyTime).toEqual({ replies: 2, avgOfficeMinutes: 20 });
    expect(p.closing).toMatchObject({ chats: 3, leads: 1, metaLeads: 1, responded: 5, closed: 2, ratePercent: 40 });

    // Arjun did nothing: listed, with no average and no rate (not 0%).
    const a = body.people.find((x) => x.userId === String(arjun._id));
    expect(a.replyTime.avgOfficeMinutes).toBeNull();
    expect(a.closing.ratePercent).toBeNull();
    expect(await GtmReplyDay.countDocuments()).toBe(2); // one doc per person per day
  });

  it('Meta leads count once per person per lead: only follow-ups, only in the period, only with a person', async () => {
    const admin = await login('admin');
    const { user: priya } = await login('staff', GTM_LEAD);
    const { user: arjun } = await login('staff', GTM_LEAD);
    const now = ist(16, 15);
    const fu = (who, at, type = 'follow_up') => ({ type, by: who._id, byName: who.name, at });
    await MetaLead.collection.insertMany([
      // Two follow-ups by Priya on one lead = 1; Arjun on the same lead = 1 for him.
      { sheetKey: 'a', tab: 't', followUpLog: [fu(priya, ist(15, 11)), fu(priya, ist(16, 11)), fu(arjun, ist(16, 12))] },
      // A claim and a reschedule are not follow-ups; one outside the 7 days does not count.
      { sheetKey: 'b', tab: 't', followUpLog: [fu(priya, ist(16, 10), 'claim'), fu(priya, ist(16, 10, 5), 'reschedule'), fu(priya, ist(1, 10))] },
      // A follow-up with nobody named (old rows) is not credited to anyone.
      { sheetKey: 'c', tab: 't', followUpLog: [{ type: 'follow_up', at: ist(16, 9) }] },
      { sheetKey: 'd', tab: 't', followUpLog: [fu(priya, ist(14, 10))] },
    ]);
    const body = await metrics.gtmMetrics(admin.user, { days: 7 }, now);
    const metaOf = (u) => body.people.find((x) => x.userId === String(u._id)).closing.metaLeads;
    expect(metaOf(priya)).toBe(2);
    expect(metaOf(arjun)).toBe(1);
  });

  it('a failure to count never breaks the send', async () => {
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(metrics.recordPanelReply({ user: { _id: 'not-an-id' }, phone: '+91', messagesBefore: [], sentAt: new Date() })).resolves.toBeUndefined();
    spy.mockRestore();
  });
});
