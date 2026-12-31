/**
 * GTM leads sheet (/api/v1/staff/leads), two asks from the GTM team:
 *
 *  1. "Which product?" — a lead card names the products behind its signal (name,
 *     variant, qty), for old leads too (read from the order / cart), and says
 *     "removed" when the product is gone. Each line carries its product id (and
 *     variant id) so the panel can link the name to the website page.
 *  2. Follow-up statuses — each follow-up records Responded / WhatsApp / Converted /
 *     No response / Not interested / Others (+ note; Others needs one), kept as
 *     history, newest shown as a badge and filterable. Who may record, what each
 *     does to the lead's status, double clicks, and the lead moving meanwhile.
 */

import { officeHoursAt } from '../config/officeHours.js';
import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: Order } = await import('../models/Order.js');
const { default: Cart } = await import('../models/Cart.js');
const { default: Product } = await import('../models/Product.js');
const { default: SalesActivity } = await import('../models/SalesActivity.js');

const BASE = '/api/v1';
// "No response" needs when to try again (two days ahead: inside the 60-day window).
const NEXT = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(role, staff, name) {
  n += 1;
  const email = `fu${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: name || `User ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(password, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post(`${BASE}/auth/login`).send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { token, user };
}
const as = (who) => ({ Authorization: `Bearer ${who.token}` });
const gtmLead = (name) => login('staff', { team: 'sales', subRole: 'lead' }, name);
const gtmHead = (name) => login('staff', { team: 'sales', isHead: true }, name);

let k = 0;
async function makeLead(over = {}) {
  k += 1;
  return Lead.create({
    name: `Customer ${k}`, phone: `98765${String(k).padStart(5, '0')}`, email: `c${k}@mail.test`,
    identityKey: `phone:98765${String(k).padStart(5, '0')}`,
    primarySource: 'payment_failed', status: 'new', leadScore: 50,
    sources: [{ type: 'payment_failed', snapshot: { total: 18400, itemCount: 2 } }],
    ...over,
  });
}

// Raw inserts: these tests are about reading lines back, not about creating products/carts.
async function product(name) {
  const _id = new mongoose.Types.ObjectId();
  await Product.collection.insertOne({ _id, name, slug: `p-${_id}` });
  return _id;
}
async function order(items) {
  return Order.create({
    user: new mongoose.Types.ObjectId(),
    items: items.map((it) => ({ product: it.product || new mongoose.Types.ObjectId(), quantity: it.quantity || 1, price: 500, ...it })),
    shippingAddress: {
      fullName: 'Thomson', phone: '9876500000', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001', country: 'India',
    },
    subtotal: 500, totalAmount: 500, status: 'awaiting_payment', paymentStatus: 'pending',
  });
}

const list = (who, qs = '') => request(app).get(`${BASE}/staff/leads${qs}`).set(as(who));
const record = (who, lead, body) => request(app).post(`${BASE}/staff/leads/${lead._id}/follow-ups`).set(as(who)).send(body);
const takeLead = (who, lead) => request(app).post(`${BASE}/staff/leads/${lead._id}/follow-up`).set(as(who)).expect(200);

describe('1. which product the lead is about', () => {
  it('an old "left at checkout" lead (no lines in its snapshot) reads them from the order, with variant and qty', async () => {
    const pioneer = new mongoose.Types.ObjectId();
    const black = new mongoose.Types.ObjectId();
    const mats = new mongoose.Types.ObjectId();
    const o = await order([
      { name: 'Pioneer SPH-10BT', product: pioneer, variantId: black, variantLabel: 'Black', quantity: 1 },
      { name: '3D floor mats', product: mats, quantity: 2 },
    ]);
    await makeLead({
      primarySource: 'payment_pending',
      sources: [{ type: 'payment_pending', ref: o._id, refModel: 'Order', snapshot: { total: 15980, itemCount: 2 } }],
    });
    const head = await gtmHead();
    const res = await list(head).expect(200);
    expect(res.body.leads[0].detail.items).toEqual([
      { name: 'Pioneer SPH-10BT', variantLabel: 'Black', quantity: 1, removed: false, productId: String(pioneer), variantId: String(black) },
      { name: '3D floor mats', variantLabel: null, quantity: 2, removed: false, productId: String(mats), variantId: null },
    ]);
    expect(res.body.leads[0].detail.total).toBe(15980);
  });

  it('a line without its own name takes the product\'s; a deleted product shows as removed', async () => {
    const kept = await product('Godrej dash cam');
    const o = await order([{ product: kept, quantity: 1 }, { product: new mongoose.Types.ObjectId(), quantity: 3 }]);
    // Order lines normally carry a name; very old ones did not.
    await Order.collection.updateOne({ _id: o._id }, { $unset: { 'items.0.name': '', 'items.1.name': '' } });
    await makeLead({ sources: [{ type: 'payment_failed', ref: o._id, refModel: 'Order', snapshot: { total: 900 } }] });
    const head = await gtmHead();
    const [row] = (await list(head).expect(200)).body.leads;
    expect(row.detail.items).toEqual([
      { name: 'Godrej dash cam', variantLabel: null, quantity: 1, removed: false, productId: String(kept), variantId: null },
      // Gone from the catalogue: no id, so the card shows plain text, never a dead link.
      { name: null, variantLabel: null, quantity: 3, removed: true, productId: null, variantId: null },
    ]);
  });

  it('when the order itself is gone, the saved snapshot lines are shown', async () => {
    await makeLead({
      sources: [{
        type: 'payment_failed', ref: new mongoose.Types.ObjectId(), refModel: 'Order',
        snapshot: { total: 2000, items: [{ name: 'Seat covers', quantity: 1 }, { name: null, quantity: 1 }] },
      }],
    });
    const head = await gtmHead();
    const [row] = (await list(head).expect(200)).body.leads;
    expect(row.detail.items).toEqual([
      { name: 'Seat covers', variantLabel: null, quantity: 1, removed: false, productId: null, variantId: null },
      { name: null, variantLabel: null, quantity: 1, removed: true, productId: null, variantId: null },
    ]);
  });

  it('an abandoned cart names its products (one read for the whole page), and the detail view agrees', async () => {
    const mats = await product('7D car mats');
    const cartId = new mongoose.Types.ObjectId();
    const hilux = new mongoose.Types.ObjectId();
    await Cart.collection.insertOne({ _id: cartId, items: [{ product: mats, variantId: hilux, variantLabel: 'Hilux', quantity: 2, price: 3000 }] });
    const lead = await makeLead({ primarySource: 'cart_abandoned', sources: [{ type: 'cart_abandoned', ref: cartId, refModel: 'Cart', snapshot: { itemCount: 1 } }] });
    const head = await gtmHead();
    const expected = [{ name: '7D car mats', variantLabel: 'Hilux', quantity: 2, removed: false, productId: String(mats), variantId: String(hilux) }];
    expect((await list(head).expect(200)).body.leads[0].detail.items).toEqual(expected);
    const one = await request(app).get(`${BASE}/staff/leads/${lead._id}`).set(as(head)).expect(200);
    expect(one.body.lead.detail.items).toEqual(expected);
  });

  it('a waiting-list lead shows its product; a consultation has no product lines', async () => {
    const stereo = new mongoose.Types.ObjectId();
    await makeLead({ primarySource: 'backorder_waitlist', leadScore: 60, sources: [{ type: 'backorder_waitlist', snapshot: { productId: stereo, productName: 'Android stereo', variantLabel: '9 inch' } }] });
    await makeLead({ primarySource: 'consultation', leadScore: 10, sources: [{ type: 'consultation', snapshot: { makeModel: 'Creta' } }] });
    const head = await gtmHead();
    const rows = (await list(head).expect(200)).body.leads;
    expect(rows[0].detail.items).toEqual([{ name: 'Android stereo', variantLabel: '9 inch', quantity: null, removed: false, productId: String(stereo), variantId: null }]);
    expect(rows[1].detail.items).toBeNull();
  });
});

describe('2. follow-up statuses', () => {
  it('records each follow-up as history (who, when, status, note), newest first, with the newest as the badge', async () => {
    const nevin = await gtmLead('Nevin');
    const lead = await makeLead();
    await takeLead(nevin, lead);
    const first = await record(nevin, lead, { status: 'no_response', nextAt: NEXT, note: 'rang twice' }).expect(200);
    expect(first.body.outcome).toBe('saved');
    expect(first.body.lead.followUpStatus).toMatchObject({ status: 'no_response', label: 'No response' });
    await record(nevin, lead, { status: 'whatsapp' }).expect(200);

    const one = await request(app).get(`${BASE}/staff/leads/${lead._id}`).set(as(nevin)).expect(200);
    const fus = one.body.lead.history.filter((h) => h.type === 'follow_up');
    expect(fus.map((h) => [h.label, h.followUpStatus, h.notes, h.who])).toEqual([
      ['WhatsApp', 'whatsapp', '', 'Nevin'],
      ['No response', 'no_response', 'rang twice', 'Nevin'],
    ]);
    expect(one.body.lead.followUpStatus.status).toBe('whatsapp');
    // WhatsApp reached the customer: a new lead becomes contacted. No response did not.
    expect((await Lead.findById(lead._id)).status).toBe('contacted');
  });

  it('the daily target: "No response" alone counts nothing; a real outcome counts the customer once', async () => {
    const nevin = await gtmLead('Nevin');
    const lead = await makeLead();
    await takeLead(nevin, lead);
    await record(nevin, lead, { status: 'no_response', nextAt: NEXT }).expect(200);
    expect(await SalesActivity.countDocuments({ kind: 'follow_up' })).toBe(0);
    await record(nevin, lead, { status: 'responded' }).expect(200);
    await record(nevin, lead, { status: 'converted' }).expect(200);
    const rows = await SalesActivity.find({ kind: 'follow_up' }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'lead', subjectId: String(lead._id), outcome: 'responded' });
  });

  it('No response needs when to try again; it sets the next follow-up and the contact attempt, and the lead stays new', async () => {
    const nevin = await gtmLead('Nevin');
    const lead = await makeLead();
    await takeLead(nevin, lead);
    for (const nextAt of ['soon', new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()]) {
      await record(nevin, lead, { status: 'no_response', ...(nextAt !== undefined && { nextAt }) }).expect(400);
    }
    expect((await Lead.findById(lead._id)).followUpStatus ?? null).toBeNull();

    const before = Date.now();
    await record(nevin, lead, { status: 'no_response', nextAt: NEXT }).expect(200);
    const saved = await Lead.findById(lead._id).lean();
    expect(saved.status).toBe('new');
    expect(saved.nextFollowUpAt.getTime()).toBeGreaterThan(before);
    expect(saved.lastContactedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(saved.activities.at(-1).meta).toMatchObject({ status: 'no_response', nextAt: saved.nextFollowUpAt });
    // Other outcomes need no date.
    await record(nevin, lead, { status: 'responded' }).expect(200);

    // A caller that sends no date (the phone app) is not refused: the next working day, 11 am India.
    const other = await makeLead();
    await takeLead(nevin, other);
    await record(nevin, other, { status: 'no_response' }).expect(200);
    const next = (await Lead.findById(other._id).lean()).nextFollowUpAt;
    expect(next.getTime()).toBeGreaterThan(Date.now());
    // Never before that day's opening (on a Saturday it is Monday's opening itself).
    expect(next.getTime()).toBeGreaterThanOrEqual(new Date(next).setUTCHours(0, 0, 0, 0) - 330 * 60_000 + officeHoursAt(next).startMinute * 60_000);
  });

  it('rejects "Others" without text, an unknown status and an over-long note — nothing is saved', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    const others = await record(nevin, lead, { status: 'other' }).expect(400);
    expect(others.body.message).toMatch(/Others/);
    await record(nevin, lead, { status: 'other', note: '    ' }).expect(400);
    await record(nevin, lead, { status: 'maybe' }).expect(400);
    await record(nevin, lead, {}).expect(400);
    await record(nevin, lead, { status: 'responded', note: 'x'.repeat(501) }).expect(400);
    await record(nevin, lead, { status: 'responded', note: { $gt: '' } }).expect(400);
    const saved = await Lead.findById(lead._id);
    expect(saved.activities.filter((a) => a.type === 'follow_up')).toHaveLength(0);
    expect(saved.followUpStatus).toBeUndefined();

    const ok = await record(nevin, lead, { status: 'other', note: '  Asked for a quote on email  ' }).expect(200);
    expect(ok.body.lead.followUpStatus.label).toBe('Others');
    expect((await Lead.findById(lead._id)).activities.at(-2).notes).toBe('Asked for a quote on email');
  });

  it('a formatted note is saved cleaned; its words (not markup) count, empty formatting counts as no note', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    await record(nevin, lead, { status: 'other', note: '<p> </p>' }).expect(400);
    await record(nevin, lead, { status: 'responded', note: `<p>${'x'.repeat(501)}</p>` }).expect(400);
    await record(nevin, lead, { status: 'responded', note: `<p><strong><em>${'x'.repeat(480)}</em></strong></p>` }).expect(200);
    await record(nevin, lead, { status: 'other', note: '<p>Call <strong>after Diwali</strong><script>alert(1)</script></p><ul><li><p>quote sent</p></li></ul>' }).expect(200);
    const notes = (await Lead.findById(lead._id)).activities.filter((a) => a.type === 'follow_up').map((a) => a.notes);
    expect(notes.at(-1)).toBe('<p>Call <strong>after Diwali</strong></p><ul><li><p>quote sent</p></li></ul>');
  });

  it('Not interested with a formatted note keeps the lost reason as plain words', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    await record(nevin, lead, { status: 'not_interested', note: '<p>Bought <strong>elsewhere</strong></p><ul><li><p>cheaper</p></li></ul>' }).expect(200);
    expect((await Lead.findById(lead._id)).lostReason).toBe('Bought elsewhere • cheaper');
  });

  it('only the person following up, the GTM head and admin may record; everyone else is refused', async () => {
    const nevin = await gtmLead('Nevin');
    const other = await gtmLead('Other seller');
    const exec = await login('staff', { team: 'sales', subRole: 'executive' });
    const procurement = await login('staff', { team: 'procurement' });
    const customer = await login('customer');
    const head = await gtmHead('Head');
    const admin = await login('admin');
    const lead = await makeLead();
    await takeLead(nevin, lead);

    await record(other, lead, { status: 'responded' }).expect(403);
    await record(exec, lead, { status: 'responded' }).expect(403);
    await record(procurement, lead, { status: 'responded' }).expect(403);
    await record(customer, lead, { status: 'responded' }).expect(403);
    await request(app).post(`${BASE}/staff/leads/${lead._id}/follow-ups`).set({ Authorization: 'Bearer nope' }).send({ status: 'responded' }).expect(401);
    expect((await Lead.findById(lead._id)).activities.filter((a) => a.type === 'follow_up')).toHaveLength(0);

    await record(head, lead, { status: 'responded', note: 'head called' }).expect(200);
    await record(admin, lead, { status: 'no_response', nextAt: NEXT }).expect(200);
    const one = await request(app).get(`${BASE}/staff/leads/${lead._id}`).set(as(head)).expect(200);
    expect(one.body.lead.history.filter((h) => h.type === 'follow_up').map((h) => h.who)).toEqual([admin.user.name, 'Head']);
  });

  it('needs someone following up, and an open lead (409 with the lead, nothing saved)', async () => {
    const nevin = await gtmLead();
    const free = await makeLead();
    const res = await record(nevin, free, { status: 'responded' }).expect(409);
    expect(res.body.outcome).toBe('not_following');
    expect(res.body.lead.id).toBe(String(free._id));

    const closed = await makeLead({ status: 'lost' });
    expect((await record(nevin, closed, { status: 'responded' }).expect(409)).body.outcome).toBe('closed');
  });

  it('Not interested closes the lead as lost, with the note as the reason', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    const res = await record(nevin, lead, { status: 'not_interested', note: 'bought elsewhere' }).expect(200);
    expect(res.body.lead.status).toBe('lost');
    const saved = await Lead.findById(lead._id);
    expect(saved.lostReason).toBe('bought elsewhere');
    expect(saved.leadScore).toBe(0);
    // Closed now: no more follow-ups on this cycle.
    await record(nevin, lead, { status: 'responded' }).expect(409);
    // Off the default (open) list; still found under "all".
    expect((await list(nevin)).body.leads).toHaveLength(0);
    expect((await list(nevin, '?status=all')).body.leads).toHaveLength(1);
  });

  it('Converted keeps the lead open (qualified) — only a paid order marks it won', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    const res = await record(nevin, lead, { status: 'converted', note: 'paying tonight' }).expect(200);
    expect(res.body.lead.status).toBe('qualified');
    expect(res.body.lead.followUpStatus.label).toBe('Converted');
    expect(res.body.lead.followingUp).not.toBeNull();
    const saved = await Lead.findById(lead._id);
    expect(saved.status).not.toBe('won');
    expect(saved.convertedAt).toBeNull();
    // Converted again: no backwards move, no error.
    await new Promise((r) => setTimeout(r, 5));
    await record(nevin, lead, { status: 'converted', note: 'still paying' }).expect(200);
    expect((await Lead.findById(lead._id)).status).toBe('qualified');
  });

  it('a double click records one follow-up, not two', async () => {
    const nevin = await gtmLead();
    const lead = await makeLead();
    await takeLead(nevin, lead);
    await record(nevin, lead, { status: 'no_response', nextAt: NEXT, note: 'busy' }).expect(200);
    const again = await record(nevin, lead, { status: 'no_response', nextAt: NEXT, note: 'busy' }).expect(200);
    expect(again.body.outcome).toBe('duplicate');
    expect((await Lead.findById(lead._id)).activities.filter((a) => a.type === 'follow_up')).toHaveLength(1);
  });

  it('a follow-up does not land if the lead was handed to someone else meanwhile', async () => {
    const nevin = await gtmLead('Nevin');
    const head = await gtmHead();
    const priya = await gtmLead('Priya');
    const lead = await makeLead();
    await takeLead(nevin, lead);
    await request(app).post(`${BASE}/staff/leads/${lead._id}/reassign`).set(as(head)).send({ userId: String(priya.user._id) }).expect(200);
    await record(nevin, lead, { status: 'responded' }).expect(403);
  });

  it('filters the sheet by the newest follow-up status, or by none yet', async () => {
    const nevin = await gtmLead();
    const a = await makeLead({ leadScore: 90 });
    const b = await makeLead({ leadScore: 80 });
    await makeLead({ leadScore: 70 });
    await takeLead(nevin, a);
    await takeLead(nevin, b);
    await record(nevin, a, { status: 'no_response', nextAt: NEXT }).expect(200);
    await record(nevin, b, { status: 'whatsapp' }).expect(200);
    const ids = async (qs) => (await list(nevin, qs).expect(200)).body.leads.map((l) => l.name);
    expect(await ids('?followUp=no_response')).toEqual([a.name]);
    expect(await ids('?followUp=whatsapp')).toEqual([b.name]);
    expect(await ids('?followUp=none')).toHaveLength(1);
    await list(nevin, '?followUp=bogus').expect(400);
  });

  it('a reopened lead starts its new cycle with no follow-up badge', async () => {
    const { default: leadSyncService } = await import('../services/leadSyncService.js');
    const lead = await makeLead({ status: 'lost', followUpStatus: 'not_interested', followUpStatusAt: new Date() });
    const doc = await Lead.findById(lead._id);
    leadSyncService._closeCycleAndReset(doc, 'payment_failed');
    await doc.save();
    const saved = await Lead.findById(lead._id).lean();
    expect(saved.followUpStatus).toBeUndefined();
    expect(saved.status).toBe('new');
  });
});
