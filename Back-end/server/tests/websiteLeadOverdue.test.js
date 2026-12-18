/**
 * Website leads go overdue like Meta leads (owner, 2026-12-18).
 *
 *  - Every follow-up outcome that leaves a website lead open sets its next follow-up
 *    (the same one-tap choices as Meta); Converted / Not interested clear it.
 *  - The daily target card's "N follow-ups overdue" counts Meta + website leads.
 *  - The sales inbox marks late rows and counts late follow-ups per tab.
 *  - Only a deadline the team set counts. The stale-lead sweep's "resurface" date
 *    (no `nextFollowUpSetAt`), a closed lead, a released lead and someone else's
 *    lead never do. Existing leads are not back-filled.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { sweepStaleLeads } = await import('../services/leadSweepService.js');

const API = '/api/v1/staff';
const HOUR = 60 * 60 * 1000;
const NEXT = () => new Date(Date.now() + 2 * 24 * HOUR).toISOString();
const PAST = () => new Date(Date.now() - 2 * HOUR);

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(staff) {
  n += 1;
  const email = `od${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Seller ${n}`, email, phone: `93000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4),
    role: 'staff', staff: { active: true, ...staff },
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const exec = () => login({ team: 'sales', isHead: false, subRole: 'executive' });
const head = () => login({ team: 'sales', isHead: true });

let k = 0;
async function makeLead(over = {}) {
  k += 1;
  const p = `98100${String(k).padStart(5, '0')}`;
  return Lead.create({
    name: `Customer ${k}`, phone: p, identityKey: `phone:${p}`, primarySource: 'payment_failed', status: 'new',
    sources: [{ type: 'payment_failed', snapshot: { total: 1000, itemCount: 1 } }], ...over,
  });
}
async function makeMeta(over = {}) {
  k += 1;
  const at = new Date();
  return MetaLead.create({ sheetKey: `m${k}`, tab: 'jimny', leadDate: at, sortAt: at, name: `Meta ${k}`, ...over });
}

const take = (who, lead) => request(app).post(`${API}/leads/${lead._id}/follow-up`).set(who.auth).expect(200);
const record = (who, lead, body) => request(app).post(`${API}/leads/${lead._id}/follow-ups`).set(who.auth).send(body);
const myDay = (who) => request(app).get(`${API}/sales-activity/me`).set(who.auth).expect(200);
const counts = (who) => request(app).get(`${API}/sales-inbox/counts`).set(who.auth).expect(200);
/** The deadline was set, then time passed: move it into the past. */
const lapse = (lead) => Lead.updateOne({ _id: lead._id }, { $set: { nextFollowUpAt: PAST() } });

/** A website lead this seller took, followed up, whose deadline has now passed. */
async function overdueLead(who) {
  const lead = await makeLead();
  await take(who, lead);
  await record(who, lead, { status: 'responded', nextAt: NEXT() }).expect(200);
  await lapse(lead);
  return lead;
}

describe('every open outcome sets the next follow-up', () => {
  it.each(['responded', 'whatsapp', 'other', 'no_response'])('%s sets it and marks it as the team\'s', async (status) => {
    const nevin = await exec();
    const lead = await makeLead();
    await take(nevin, lead);
    const nextAt = NEXT();
    const res = await record(nevin, lead, { status, nextAt, note: 'spoke' }).expect(200);
    const saved = await Lead.findById(lead._id).lean();
    expect(saved.nextFollowUpAt).toBeInstanceOf(Date);
    expect(saved.nextFollowUpSetAt).toBeInstanceOf(Date);
    // The follow-up line keeps it (a status move to "contacted" may follow it).
    expect(saved.activities.findLast((a) => a.type === 'follow_up').meta.nextAt).toEqual(saved.nextFollowUpAt);
    expect(res.body.lead.nextFollowUp).toMatchObject({ overdue: false });
  });

  it('a caller that sends no date (the phone app) gets the next working day; a bad date is refused', async () => {
    const nevin = await exec();
    const lead = await makeLead();
    await take(nevin, lead);
    await record(nevin, lead, { status: 'responded', nextAt: 'soon' }).expect(400);
    await record(nevin, lead, { status: 'whatsapp' }).expect(200);
    const saved = await Lead.findById(lead._id).lean();
    expect(saved.nextFollowUpAt.getTime()).toBeGreaterThan(Date.now());
  });

  it.each(['converted', 'not_interested'])('%s closes it: no deadline, nothing overdue', async (status) => {
    const nevin = await exec();
    const lead = await overdueLead(nevin);
    expect((await myDay(nevin)).body.overdue).toBe(1);
    await record(nevin, lead, { status, note: 'done' }).expect(200);
    const saved = await Lead.findById(lead._id).lean();
    expect(saved.nextFollowUpAt).toBeNull();
    expect(saved.nextFollowUpSetAt).toBeNull();
    expect((await myDay(nevin)).body.overdue).toBe(0);
  });
});

describe('the daily target card counts Meta + website overdue follow-ups', () => {
  it('adds my late Meta leads and my late website leads, and nothing else', async () => {
    const nevin = await exec();
    const anu = await exec();
    await overdueLead(nevin);
    await makeMeta({ followingUpBy: nevin.user._id, nextFollowUpAt: PAST() });
    // Not counted: a Meta deadline still ahead, someone else's late leads.
    await makeMeta({ followingUpBy: nevin.user._id, nextFollowUpAt: new Date(Date.now() + HOUR) });
    await makeMeta({ followingUpBy: anu.user._id, nextFollowUpAt: PAST() });
    await overdueLead(anu);
    // Not counted: my website lead with its deadline still ahead.
    const ahead = await makeLead();
    await take(nevin, ahead);
    await record(nevin, ahead, { status: 'responded', nextAt: NEXT() }).expect(200);

    expect((await myDay(nevin)).body.overdue).toBe(2);
    expect((await myDay(anu)).body.overdue).toBe(2);
  });

  it('a lead with no date counts nothing — existing leads are not back-filled', async () => {
    const nevin = await exec();
    const lead = await makeLead();
    await take(nevin, lead);
    // An old lead whose date was never set on the sheet (or set before this change).
    await Lead.updateOne({ _id: lead._id }, { $set: { nextFollowUpAt: PAST() }, $unset: { nextFollowUpSetAt: 1 } });
    expect((await myDay(nevin)).body.overdue).toBe(0);
  });

  it('the stale-lead sweep\'s "resurface" date is not a deadline', async () => {
    const nevin = await exec();
    const lead = await makeLead();
    await take(nevin, lead);
    const old = new Date(Date.now() - 10 * 24 * HOUR);
    await Lead.collection.updateOne({ _id: lead._id }, { $set: { updatedAt: old, lastContactedAt: null, nextFollowUpAt: null } });
    expect((await sweepStaleLeads()).flagged).toBe(1);
    await lapse(lead);
    expect((await myDay(nevin)).body.overdue).toBe(0);
  });

  it('a closed lead (won or lost) is never overdue', async () => {
    const nevin = await exec();
    const won = await overdueLead(nevin);
    const lost = await overdueLead(nevin);
    expect((await myDay(nevin)).body.overdue).toBe(2);
    await Lead.updateOne({ _id: won._id }, { $set: { status: 'won' } });
    await Lead.updateOne({ _id: lost._id }, { $set: { status: 'lost' } });
    expect((await myDay(nevin)).body.overdue).toBe(0);
  });

  it('released: nobody owes it; taken again: the new owner starts with no old deadline', async () => {
    const nevin = await exec();
    const anu = await exec();
    const lead = await overdueLead(nevin);
    await request(app).post(`${API}/leads/${lead._id}/release`).set(nevin.auth).expect(200);
    expect((await myDay(nevin)).body.overdue).toBe(0);
    await take(anu, lead);
    expect((await myDay(anu)).body.overdue).toBe(0);
  });

  it('reassigned by the head: the deadline moves with the lead', async () => {
    const boss = await head();
    const nevin = await exec();
    const anu = await exec();
    const lead = await overdueLead(nevin);
    await request(app).post(`${API}/leads/${lead._id}/reassign`).set(boss.auth).send({ userId: String(anu.user._id) }).expect(200);
    expect((await myDay(nevin)).body.overdue).toBe(0);
    expect((await myDay(anu)).body.overdue).toBe(1);
  });
});

describe('the sales inbox', () => {
  it('marks a late website lead and a late Meta lead in the list', async () => {
    const nevin = await exec();
    const late = await overdueLead(nevin);
    const fine = await makeLead();
    await take(nevin, fine);
    await record(nevin, fine, { status: 'responded', nextAt: NEXT() }).expect(200);
    const meta = await makeMeta({ followingUpBy: nevin.user._id, followingUpAt: new Date(), nextFollowUpAt: PAST() });

    const res = await request(app).get(`${API}/sales-inbox?view=mine`).set(nevin.auth).expect(200);
    const byKey = Object.fromEntries(res.body.rows.map((r) => [r.key, r.overdue]));
    expect(byKey[`lead:${late._id}`]).toBe(true);
    expect(byKey[`lead:${fine._id}`]).toBe(false);
    expect(byKey[`meta:${meta._id}`]).toBe(true);
  });

  it('counts late follow-ups per tab: mine for a member, everyone\'s for the head', async () => {
    const boss = await head();
    const nevin = await exec();
    const anu = await exec();
    await overdueLead(nevin);
    await overdueLead(anu);
    await makeMeta({ followingUpBy: nevin.user._id, nextFollowUpAt: PAST() });

    expect((await counts(nevin)).body.overdue).toEqual({ website: 1, meta: 1 });
    expect((await counts(anu)).body.overdue).toEqual({ website: 1, meta: 0 });
    expect((await counts(boss)).body.overdue).toEqual({ website: 2, meta: 1 });
  });
});
