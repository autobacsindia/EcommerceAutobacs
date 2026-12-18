/**
 * The sales inbox's Reviews tab (/api/v1/staff/sales-inbox/reviews), owner 2026-12-18.
 *   - delivered orders only, newest first, one row per customer (phone);
 *   - a live Google review on the phone OR the order hides the customer; a rejected one does not;
 *   - every GTM member sees every number (owner's choice); others get 403;
 *   - "asked": who last asked, never blocking; a double tap is one ask; MAX_ASKS hides them;
 *   - paging returns each customer once across pages, and a tampered cursor is a 400;
 *   - the tab badge (GET /counts → tabs.reviews) is exactly the number of rows the list
 *     shows over all its pages, moves on an ask or an upload, and is 0 when nobody is left.
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: GoogleReviewSubmission } = await import('../models/GoogleReviewSubmission.js');
const { default: ReviewAsk } = await import('../models/ReviewAsk.js');
const svc = await import('../services/reviewAskService.js');

const BASE = '/api/v1/staff/sales-inbox/reviews';
const COUNTS = '/api/v1/staff/sales-inbox/counts';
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
  const email = `rv${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `93000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4), role,
    ...(staff ? { staff: { active: true, ...staff } } : {}),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='))
    .split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const GTM_EXEC = { team: 'sales', isHead: false, subRole: 'executive' };

const base = Date.UTC(2026, 10, 1);
// Raw inserts: only the fields the list reads (an order's full schema is not under test).
async function order(i, { phone = `98765${String(i).padStart(5, '0')}`, status = 'delivered', name = `Customer ${i}` } = {}) {
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id, status, createdAt: new Date(base + i * 60_000), deliveredAt: new Date(base + i * 60_000 + 86_400_000),
    shippingAddress: { fullName: name, phone },
  });
  return _id;
}
async function review(dupKeys, active = true) {
  await GoogleReviewSubmission.collection.insertOne({ dupKeys, active, status: active ? 'pending' : 'rejected', submittedBy: new mongoose.Types.ObjectId(), submitId: String(dupKeys[0]), createdAt: new Date() });
}

describe('who is on the Reviews list', () => {
  it('delivered, no live review, one row per customer, newest first; every executive sees the number', async () => {
    const me = await login('staff', GTM_EXEC);
    await order(1);
    await order(2, { status: 'shipped' }); // not delivered yet
    const reviewedByPhone = await order(3);
    const reviewedByOrder = await order(4);
    await order(5, { phone: '+91 98765 00001', name: 'Customer 1 again' }); // same person as order 1, newer
    await order(6);
    await order(7, { phone: '' }); // no number to ask on
    await review([`p:${'9876500003'}`, `s:abc`]);
    await review([`o:${reviewedByOrder}`, 's:def']);
    await review(['p:9876500006', 's:ghi'], false); // rejected: still to ask
    void reviewedByPhone;

    const res = await request(app).get(BASE).set(me.auth).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.rows.map((r) => r.name)).toEqual(['Customer 6', 'Customer 1 again']);
    expect(res.body.rows[0]).toMatchObject({ kind: 'review', phone: '9876500006', lastAsk: null });
    expect(res.body.rows[0].orderRef).toMatch(/^AB-[0-9A-F]{8}$/);
    expect(res.body.nextCursor).toBeNull();
  });

  it('every GTM role sees it — head, lead, executive, customer support — and only the sales team (and admin)', async () => {
    await order(1);
    for (const staff of [{ team: 'sales', isHead: true }, { team: 'sales', isHead: false, subRole: 'lead' }, GTM_EXEC, { team: 'sales', isHead: false, subRole: 'support' }]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await request(app).get(BASE).set((await login('staff', staff)).auth).expect(200);
      expect(res.body.rows[0]).toMatchObject({ phone: '9876500001' });
    }
    const accounts = await login('staff', { team: 'accounts', isHead: false });
    await request(app).get(BASE).set(accounts.auth).expect(403);
    await request(app).get(BASE).set((await login('customer')).auth).expect(403);
    await request(app).get(BASE).set((await login('admin')).auth).expect(200);
  });

  it('pages over many customers: each once, none lost; a tampered cursor is a 400', async () => {
    const me = await login('staff', GTM_EXEC);
    for (let i = 1; i <= 75; i += 1) await order(i); // eslint-disable-line no-await-in-loop
    for (let i = 1; i <= 75; i += 3) await review([`p:98765${String(i).padStart(5, '0')}`, `s:${i}`]); // eslint-disable-line no-await-in-loop
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      // eslint-disable-next-line no-await-in-loop
      const res = await request(app).get(`${BASE}${cursor ? `?cursor=${cursor}` : ''}`).set(me.auth).expect(200);
      seen.push(...res.body.rows.map((r) => r.phone));
      expect(res.body.rows.length).toBeLessThanOrEqual(svc.REVIEW_PAGE_SIZE);
      if (!res.body.nextCursor) break;
      cursor = res.body.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(50); // 75 customers, 25 already reviewed
    await request(app).get(`${BASE}?cursor=not-a-cursor`).set(me.auth).expect(400);
  });
});

describe('who asked last', () => {
  it('records the ask from our own order, shows it to everyone, and never blocks the next person', async () => {
    const a = await login('staff', GTM_EXEC);
    const b = await login('staff', GTM_EXEC);
    const id = await order(1);
    const first = await request(app).post(`${BASE}/${id}/asked`).set(a.auth).send({ via: 'call' }).expect(200);
    expect(first.body).toMatchObject({ counted: true, lastAsk: { byName: a.user.name, via: 'call', count: 1 } });
    // a double tap by the same person is one ask
    const again = await request(app).post(`${BASE}/${id}/asked`).set(a.auth).send({ via: 'call' }).expect(200);
    expect(again.body).toMatchObject({ counted: false, lastAsk: { count: 1 } });
    const list = await request(app).get(BASE).set(b.auth).expect(200);
    expect(list.body.rows[0].lastAsk).toMatchObject({ byName: a.user.name, count: 1 });
    // someone else asks too: allowed, and now it is 2 → off the list
    await request(app).post(`${BASE}/${id}/asked`).set(b.auth).send({ via: 'whatsapp' }).expect(200);
    expect(await ReviewAsk.findById('9876500001').lean()).toMatchObject({ count: 2, lastVia: 'whatsapp' });
    expect((await request(app).get(BASE).set(a.auth).expect(200)).body.rows).toEqual([]);
  });

  it('the same person asking again after the window counts', async () => {
    const user = { _id: new mongoose.Types.ObjectId(), name: 'Anu', role: 'admin' };
    const id = await order(1);
    const t0 = new Date('2026-12-18T05:00:00Z');
    expect((await svc.recordReviewAsk(user, String(id), { via: 'call' }, t0)).counted).toBe(true);
    expect((await svc.recordReviewAsk(user, String(id), { via: 'call' }, new Date(t0.getTime() + 5 * 60_000))).counted).toBe(false);
    expect((await svc.recordReviewAsk(user, String(id), { via: 'call' }, new Date(t0.getTime() + 11 * 60_000))).counted).toBe(true);
  });

  it('refuses bad input: unknown via, a bad id, an order that is not delivered', async () => {
    const me = await login('staff', GTM_EXEC);
    const id = await order(1);
    const shipped = await order(2, { status: 'shipped' });
    await request(app).post(`${BASE}/${id}/asked`).set(me.auth).send({ via: 'email' }).expect(400);
    await request(app).post(`${BASE}/nope/asked`).set(me.auth).send({ via: 'call' }).expect(400);
    await request(app).post(`${BASE}/${shipped}/asked`).set(me.auth).send({ via: 'call' }).expect(404);
    await request(app).post(`${BASE}/${new mongoose.Types.ObjectId()}/asked`).set(me.auth).send({ via: 'call' }).expect(404);
    expect(await ReviewAsk.countDocuments()).toBe(0);
  });
});

/** Every row the list shows, walking all its pages. */
async function allRows(auth) {
  const rows = [];
  let cursor = '';
  for (let page = 0; page < 50; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const res = await request(app).get(`${BASE}${cursor ? `?cursor=${cursor}` : ''}`).set(auth).expect(200);
    rows.push(...res.body.rows);
    if (!res.body.nextCursor) return rows;
    cursor = res.body.nextCursor;
  }
  throw new Error('list never ended');
}
const badge = async (auth) => (await request(app).get(COUNTS).set(auth).expect(200)).body.tabs.reviews;

describe('the red number on the Reviews tab', () => {
  it('equals the rows the list shows over every page, with repeat customers whose orders fall on different pages', async () => {
    const me = await login('staff', GTM_EXEC);
    // 70 customers; each of the first 20 also ordered again much later, so their two
    // orders sit on different pages; every 4th customer has a review; some not delivered.
    for (let i = 1; i <= 70; i += 1) await order(i, { status: i % 9 === 0 ? 'shipped' : 'delivered' }); // eslint-disable-line no-await-in-loop
    for (let i = 1; i <= 20; i += 1) await order(100 + i, { phone: `+91 98765${String(i).padStart(5, '0')}` }); // eslint-disable-line no-await-in-loop
    for (let i = 4; i <= 70; i += 4) await review([`p:98765${String(i).padStart(5, '0')}`, `s:${i}`]); // eslint-disable-line no-await-in-loop

    const rows = await allRows(me.auth);
    const phones = rows.map((r) => r.phone);
    expect(new Set(phones).size).toBe(phones.length); // each customer once, across pages too
    const expected = Array.from({ length: 70 }, (_, k) => k + 1).filter((i) => (i % 9 !== 0 || i <= 20) && i % 4 !== 0).length;
    expect(rows.length).toBe(expected);
    expect(await badge(me.auth)).toBe(rows.length);
    expect(await svc.countReviewAsks(100)).toBe(rows.length);
  });

  it('a customer drops off after 2 asks, or once a review is uploaded', async () => {
    const a = await login('staff', GTM_EXEC);
    const b = await login('staff', GTM_EXEC);
    const first = await order(1);
    const second = await order(2);
    await order(3);
    expect(await badge(a.auth)).toBe(3);

    await request(app).post(`${BASE}/${first}/asked`).set(a.auth).send({ via: 'call' }).expect(200);
    expect(await badge(a.auth)).toBe(3); // one ask: still on the list
    await request(app).post(`${BASE}/${first}/asked`).set(b.auth).send({ via: 'whatsapp' }).expect(200);
    expect(await badge(a.auth)).toBe(2); // two asks: off

    await review([`o:${second}`, 's:up']);
    expect(await badge(a.auth)).toBe(1);
    expect((await allRows(a.auth)).length).toBe(1);
  });

  it('is 0 when nobody is left to ask, and stops counting at the badge cap', async () => {
    const me = await login('staff', GTM_EXEC);
    expect(await badge(me.auth)).toBe(0);
    await order(1, { status: 'shipped' });
    await review(['p:9876500002', 's:x']);
    await order(2);
    expect(await badge(me.auth)).toBe(0);
    for (let i = 10; i < 15; i += 1) await order(i); // eslint-disable-line no-await-in-loop
    expect(await svc.countReviewAsks(3)).toBe(3);
    expect(await svc.countReviewAsks(100)).toBe(5);
  });

  it('is not shown to people outside the sales team', async () => {
    await order(1);
    const accounts = await login('staff', { team: 'accounts', isHead: false });
    await request(app).get(COUNTS).set(accounts.auth).expect(403);
  });
});
