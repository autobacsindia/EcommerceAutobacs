/**
 * Import shipment tracker (routes/importShipments.js, services/importShipmentService.js).
 *
 * What must hold:
 *   - forward only; a correction (back) only by the admin / procurement head, with a reason
 *   - both branches: customs → storage → dispatched → delivered, and customs → dispatched → delivered
 *   - Air / Sea is required from "Departed" on
 *   - procurement / admin update; accounts, operations and GTM only view; others see nothing
 *   - every move is in the history (who, when, note, file)
 *   - an order's items are dispatched / delivered by the order's own parcels, never by hand
 *   - the customer order's status and payment, and the payment request, are never touched
 *   - double start → one tracker; a stale rev → 409
 */

import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));
const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => stored.get(ref.publicId),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { default: ImportShipment } = await import('../models/ImportShipment.js');
const svc = await import('../services/importShipmentService.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 32)]);

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    form: (url, fields = {}, file = null) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
      if (file) r = r.attach('file', file.buffer, { filename: file.name, contentType: file.type });
      return r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, s: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });

async function makeOrder() {
  const itemId = new mongoose.Types.ObjectId();
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ _id: itemId, product: new mongoose.Types.ObjectId(), name: 'Auxbeam 7" LED', price: 1999, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 1999, totalAmount: 1999, status: 'processing', paymentStatus: 'paid',
  });
  return { order: order.toObject(), itemId };
}

let counter = 0;
async function makeRequest(by, { order = null, itemId = null, kind = 'supplier', team = 'procurement', status = 'submitted' } = {}) {
  counter += 1;
  return (await PaymentRequest.create({
    number: `PR-${String(counter).padStart(4, '0')}`, kind, status, team,
    requestedBy: by._id, requestedByName: by.name, amount: 2000, category: kind === 'supplier' ? 'supplier' : 'other',
    payee: { name: 'Auxbeam', method: 'upi', upiId: 'aux@upi' },
    order: order?._id || null, orderNumber: order ? 'AB-12345678' : '', itemIds: itemId ? [itemId] : [], itemNames: itemId ? ['Auxbeam 7" LED'] : ['Stock lights'],
  })).toObject();
}

describe('Import shipments', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, procurement, procHead, accounts, ops, gtm, marketing;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    procurement = await makeUser('Aromal', 'staff', staff('procurement'));
    procHead = await makeUser('Head', 'staff', staff('procurement', true));
    accounts = await makeUser('Fathima', 'staff', staff('accounts'));
    ops = await makeUser('Omar', 'staff', staff('operations'));
    gtm = await makeUser('Sam', 'staff', staff('sales'));
    marketing = await makeUser('Mira', 'staff', staff('marketing'));
  });

  const startOn = async (who, pr, body = {}) => who.s.post('/import-shipments', { requestId: String(pr._id), ...body });
  const move = (who, sh, stage, extra = {}) => who.s.post(`/import-shipments/${sh.id}/stage`, { stage, rev: sh.rev, ...extra });

  it('storage branch: forward through every stage, each in the history with who and when', async () => {
    const pr = await makeRequest(procurement.user);
    let res = await startOn(procurement, pr, { note: 'Ordered on Alibaba' });
    expect(res.status).toBe(201);
    let sh = res.body.shipment;
    expect(sh.stage).toBe('purchased');
    expect(sh.number).toBe(pr.number);

    res = await move(procurement, sh, 'export_clearance');
    sh = res.body.shipment;
    expect(res.status).toBe(200);
    // Departing needs Air or Sea.
    res = await move(procurement, sh, 'departed');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Air or Sea/);
    res = await move(procurement, sh, 'departed', { mode: 'sea', trackingNumber: 'BL-889', carrier: 'Maersk' });
    expect(res.status).toBe(200);
    sh = res.body.shipment;
    expect(sh).toMatchObject({ mode: 'sea', trackingNumber: 'BL-889', carrier: 'Maersk' });
    for (const stage of ['in_transit', 'arrived_india', 'customs', 'in_storage', 'dispatched', 'delivered']) {
      res = await move(procurement, sh, stage);
      expect(res.status).toBe(200);
      sh = res.body.shipment;
    }
    expect(sh.stage).toBe('delivered');
    expect(sh.destination).toBe('storage');
    expect(sh.history.map((h) => h.stage)).toEqual(['purchased', 'export_clearance', 'departed', 'in_transit', 'arrived_india', 'customs', 'in_storage', 'dispatched', 'delivered']);
    expect(sh.history[0]).toMatchObject({ byName: 'Aromal', role: 'procurement', note: 'Ordered on Alibaba', source: 'start' });
    expect(sh.history.every((h) => h.at)).toBe(true);
    expect(sh.nextStages).toEqual([]);
  });

  it('customer branch: customs → dispatched sets "customer", and storage cannot follow', async () => {
    const pr = await makeRequest(procurement.user);
    let sh = (await startOn(procurement, pr, { mode: 'air' })).body.shipment;
    sh = (await move(procurement, sh, 'customs')).body.shipment; // skipping ahead is allowed
    expect(sh.nextStages).toEqual(['in_storage', 'dispatched', 'delivered']);
    sh = (await move(procurement, sh, 'dispatched', { note: 'Sent by Delhivery' })).body.shipment;
    expect(sh.destination).toBe('customer');
    const res = await move(procurement, sh, 'in_storage');
    expect(res.status).toBe(409); // backwards
    expect(svc.forwardProblem({ ...sh, stage: 'customs', destination: 'customer' }, 'in_storage')).toMatch(/straight to the customer/);
    sh = (await move(procurement, sh, 'delivered')).body.shipment;
    expect(sh.stage).toBe('delivered');
  });

  it('refuses backwards, same-stage, unknown stages and a stale rev', async () => {
    const pr = await makeRequest(procurement.user);
    let sh = (await startOn(procurement, pr, { mode: 'air' })).body.shipment;
    sh = (await move(procurement, sh, 'in_transit')).body.shipment;
    expect((await move(procurement, sh, 'departed')).status).toBe(409);
    expect((await move(procurement, sh, 'in_transit')).status).toBe(409);
    expect((await move(procurement, sh, 'teleported')).status).toBe(400);
    expect((await move(procurement, { ...sh, rev: sh.rev - 1 }, 'customs')).status).toBe(409);
    const left = await ImportShipment.findById(sh.id).lean();
    expect(left.stage).toBe('in_transit');
    expect(left.history).toHaveLength(2); // start + in_transit: the refused moves left nothing
  });

  it('a correction goes back only for the admin / procurement head, with a reason', async () => {
    const pr = await makeRequest(procurement.user);
    let sh = (await startOn(procurement, pr, { mode: 'sea' })).body.shipment;
    sh = (await move(procurement, sh, 'arrived_india')).body.shipment;
    expect((await procurement.s.post(`/import-shipments/${sh.id}/correct`, { stage: 'in_transit', reason: 'Clicked too early' })).status).toBe(403);
    expect((await procHead.s.post(`/import-shipments/${sh.id}/correct`, { stage: 'in_transit', reason: '' })).status).toBe(400);
    const res = await procHead.s.post(`/import-shipments/${sh.id}/correct`, { stage: 'in_transit', reason: 'Clicked too early', rev: sh.rev });
    expect(res.status).toBe(200);
    sh = res.body.shipment;
    expect(sh.stage).toBe('in_transit');
    expect(sh.history.at(-1)).toMatchObject({ stage: 'in_transit', from: 'arrived_india', source: 'correction', note: 'Clicked too early', byName: 'Head' });
    // The admin too.
    expect((await admin.s.post(`/import-shipments/${sh.id}/correct`, { stage: 'purchased', reason: 'Wrong record' })).status).toBe(200);
  });

  it('who: procurement and admin update; accounts, ops and GTM view only; marketing sees nothing', async () => {
    const pr = await makeRequest(procurement.user);
    expect((await startOn(accounts, pr)).status).toBe(403);
    expect((await startOn(ops, pr)).status).toBe(403);
    const sh = (await startOn(admin, pr)).body.shipment;
    for (const viewer of [accounts, ops, gtm]) {
      const got = await viewer.s.get(`/import-shipments/${sh.id}`);
      expect(got.status).toBe(200);
      expect(got.body.shipment.can).toEqual({ update: false, correct: false });
      expect(got.body.shipment.nextStages).toEqual([]);
      expect((await viewer.s.get('/import-shipments')).status).toBe(200);
      expect((await move(viewer, sh, 'export_clearance')).status).toBe(403);
      expect((await viewer.s.put(`/import-shipments/${sh.id}`, { mode: 'air' })).status).toBe(403);
    }
    expect((await marketing.s.get(`/import-shipments/${sh.id}`)).status).toBe(403);
    expect((await marketing.s.get('/import-shipments')).status).toBe(403);
    expect((await move(procurement, sh, 'export_clearance')).status).toBe(200);
  });

  it('starts once (double click), only on a live procurement record', async () => {
    const pr = await makeRequest(procurement.user);
    const [a, b] = await Promise.all([startOn(procurement, pr), startOn(procurement, pr)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.shipment.id).toBe(b.body.shipment.id);
    expect(await ImportShipment.countDocuments({})).toBe(1);
    const cancelled = await makeRequest(procurement.user, { status: 'cancelled' });
    expect((await startOn(procurement, cancelled)).status).toBe(400);
    const opsExpense = await makeRequest(ops.user, { kind: 'expense', team: 'operations' });
    expect((await startOn(procurement, opsExpense)).status).toBe(400);
    const foreignExpense = await makeRequest(procurement.user, { kind: 'expense', team: 'procurement' });
    expect((await startOn(procurement, foreignExpense)).status).toBe(201);
  });

  it('a file on a move is kept privately and streams back to viewers', async () => {
    const pr = await makeRequest(procurement.user);
    const sh = (await startOn(procurement, pr, { mode: 'air' })).body.shipment;
    const res = await procurement.s.form(`/import-shipments/${sh.id}/stage`, { stage: 'departed', note: 'AWB attached', rev: sh.rev },
      { buffer: PDF, name: 'awb.pdf', type: 'application/pdf' });
    expect(res.status).toBe(200);
    const last = res.body.shipment.history.at(-1);
    expect(last.file).toMatchObject({ name: 'awb.pdf', contentType: 'application/pdf' });
    expect([...stored.keys()][0]).toMatch(/^import-shipments\//);
    const file = await accounts.s.get(`/import-shipments/${sh.id}/files/${last.file.id}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toMatch(/pdf/);
  });

  it('details edit is in the history; mode cannot be cleared after departure', async () => {
    const pr = await makeRequest(procurement.user);
    let sh = (await startOn(procurement, pr)).body.shipment;
    sh = (await procurement.s.put(`/import-shipments/${sh.id}`, { mode: 'air', trackingNumber: 'AWB 176-1234', rev: sh.rev })).body.shipment;
    expect(sh.history.at(-1)).toMatchObject({ source: 'details', note: 'Mode: air · Tracking: AWB 176-1234' });
    sh = (await move(procurement, sh, 'departed')).body.shipment;
    expect((await procurement.s.put(`/import-shipments/${sh.id}`, { mode: '' })).status).toBe(400);
    expect((await procurement.s.put(`/import-shipments/${sh.id}`, { mode: 'boat' })).status).toBe(400);
  });

  describe('an order\'s item', () => {
    it('dispatched / delivered come from the order\'s parcels, never by hand; the order and payment are untouched', async () => {
      const { order, itemId } = await makeOrder();
      const pr = await makeRequest(procurement.user, { order, itemId });
      const prBefore = await PaymentRequest.findById(pr._id).lean();
      let sh = (await startOn(procurement, pr, { mode: 'air' })).body.shipment;
      expect(sh.order).toEqual({ id: String(order._id), number: 'AB-12345678' });
      expect(sh.followsOrder).toBe(true);
      sh = (await move(procurement, sh, 'customs')).body.shipment;
      expect(sh.nextStages).toEqual(['in_storage']);
      const res = await move(procurement, sh, 'dispatched');
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/order page/);

      // The customer sees one friendly line while it clears customs.
      expect(await svc.customerNote(order._id)).toBe('customs');

      // The order's own dispatch flow ships the item → the tracker follows it.
      const shippedAt = new Date('2026-12-01T10:00:00Z');
      await Order.updateOne({ _id: order._id }, { $push: { shipments: { sequence: 1, status: 'shipped', lines: [{ itemId, quantity: 1 }], shippedAt } } });
      let got = (await ops.s.get(`/import-shipments/order/${order._id}`)).body.shipments[0];
      expect(got).toMatchObject({ stage: 'dispatched', destination: 'customer' });
      expect(got.history.at(-1)).toMatchObject({ stage: 'dispatched', from: 'customs', source: 'order' });
      await Order.updateOne({ _id: order._id, 'shipments.sequence': 1 }, { $set: { 'shipments.$.status': 'delivered', 'shipments.$.deliveredAt': new Date() } });
      got = (await gtm.s.get(`/import-shipments/${sh.id}`)).body.shipment;
      expect(got.stage).toBe('delivered');
      // Read twice: written once.
      await accounts.s.get(`/import-shipments/${sh.id}`);
      expect((await ImportShipment.findById(sh.id).lean()).history.filter((h) => h.source === 'order')).toHaveLength(2);
      // Corrections cannot rewrite what the order decides.
      expect((await admin.s.post(`/import-shipments/${sh.id}/correct`, { stage: 'customs', reason: 'test' })).status).toBe(400);

      const after = await Order.findById(order._id).lean();
      expect(after.status).toBe('processing');
      expect(after.paymentStatus).toBe('paid');
      const prAfter = await PaymentRequest.findById(pr._id).lean();
      expect(prAfter.status).toBe(prBefore.status);
      expect(prAfter.rev).toBe(prBefore.rev);
      expect(prAfter.history).toEqual(prBefore.history);
      expect(await svc.customerNote(order._id)).toBeNull();
    });

    it('the order\'s payments carry the badge; the customer line says "abroad" before India', async () => {
      const { order, itemId } = await makeOrder();
      const pr = await makeRequest(procurement.user, { order, itemId });
      await startOn(procurement, pr);
      expect(await svc.customerNote(order._id)).toBe('abroad');
      const pays = await ops.s.get(`/payment-requests/order/${order._id}`);
      expect(pays.status).toBe(200);
      expect(pays.body.requests[0].importShipment).toMatchObject({ stage: 'purchased', stageLabel: 'Purchased from supplier' });
    });
  });

  it('the list filters by stage, pages by cursor and carries the badge on payment requests', async () => {
    const made = [];
    for (let i = 0; i < 27; i += 1) {
      const pr = await makeRequest(procurement.user);
      made.push(await ImportShipment.create({
        paymentRequest: pr._id, number: pr.number, mode: 'sea', stage: 'purchased', stageAt: new Date(),
        createdAt: new Date(Date.now() - i * 1000),
      }));
    }
    const first = (await procurement.s.get(`/import-shipments/${made[0]._id}`)).body.shipment;
    expect((await move(procurement, first, 'customs')).status).toBe(200);
    const one = await accounts.s.get('/import-shipments?stage=customs');
    expect(one.body.shipments.map((s) => s.id)).toEqual([String(made[0]._id)]);
    expect(one.body.shipments[0].history).toBeUndefined();
    expect((await accounts.s.get('/import-shipments?stage=bogus')).status).toBe(400);
    const p1 = await procurement.s.get('/import-shipments');
    expect(p1.body.shipments).toHaveLength(25);
    const p2 = await procurement.s.get(`/import-shipments?cursor=${encodeURIComponent(p1.body.nextCursor)}`);
    expect(p2.body.shipments).toHaveLength(2);
    expect(new Set([...p1.body.shipments, ...p2.body.shipments].map((s) => s.id)).size).toBe(27);
    const prs = await procurement.s.get('/payment-requests');
    expect(prs.body.requests.every((r) => r.importShipment?.stage)).toBe(true);
  });

  it('the stage filter uses its index', async () => {
    await ImportShipment.syncIndexes();
    const plan = await ImportShipment.find({ stage: 'customs' }).sort({ createdAt: -1, _id: -1 }).limit(26).explain('queryPlanner');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('import_shipment_stage');
  });

  it('pure rules: stageFromOrder ignores packed / lost parcels and needs every item delivered', () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    expect(svc.stageFromOrder({ shipments: [{ status: 'packed', lines: [{ itemId: a }] }] }, [a])).toBeNull();
    expect(svc.stageFromOrder({ shipments: [{ status: 'lost', lines: [{ itemId: a }] }] }, [a])).toBeNull();
    expect(svc.stageFromOrder({ shipments: [{ status: 'delivered', lines: [{ itemId: a }] }, { status: 'shipped', lines: [{ itemId: b }] }] }, [a, b]).stage).toBe('dispatched');
    expect(svc.stageFromOrder({ shipments: [{ status: 'delivered', lines: [{ itemId: a }, { itemId: b }] }] }, [a, b]).stage).toBe('delivered');
  });
});
