/**
 * Where a supplier is, over HTTP: state → district → town, and the towns procurement adds.
 *
 * What must hold:
 *   - suppliers saved before this keep their city and address through any other edit;
 *   - an app that still sends only the city never wipes or contradicts a location;
 *   - a place is added once, whoever clicks when, by procurement and the admin only;
 *   - what staff add never reaches a customer.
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
const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');

const API = '/api/v1';
const PW = 'SecurePass123!';

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${API}/auth/login`).send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${API}${url}`),
    post: (url, body = {}) => agent.post(`${API}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    put: (url, body = {}) => agent.put(`${API}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase().replace(/\s+/g, '')}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, session: await signIn(email) };
};
const staff = (team, isHead = false) => ({ team, isHead, active: true });

async function paidOrder() {
  const order = await Order.create({
    user: new mongoose.Types.ObjectId(),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Jerry Can 20L', variantLabel: 'jerry can with locking mount', price: 4500, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 4500, totalAmount: 4500, status: 'awaiting_payment', paymentStatus: 'pending',
  });
  const res = await orderStatusService.updateOrderStatus(String(order._id), 'processing', { isAdmin: true, reason: 'payment_verified', paymentVerification: { source: 'razorpay', reference: 'pay_test' } });
  if (!res?.success) throw new Error(res?.message);
  return Order.findById(order._id).lean();
}

const { default: Supplier } = await import('../models/Supplier.js');
const { default: SupplierPlace } = await import('../models/SupplierPlace.js');
const { default: FeatureFlag } = await import('../models/FeatureFlag.js');
const { default: cacheService } = await import('../services/cacheService.js');
const { featureCacheKey } = await import('../config/featureFlags.js');
const { nameKeyOf } = await import('../utils/supplierParts.js');
const { STATES } = await import('../services/locations/indiaPlaces.js');

const KERALA = STATES.find((s) => s.name === 'Kerala').code;
const district = (name, state = 'Kerala') => STATES.find((s) => s.name === state).districts.find((d) => d.name === name).code;
const at = (name, place = '') => ({ stateCode: KERALA, districtCode: district(name), place });
const BASE = { payment: { method: 'none' } };

describe('supplier locations', () => {
  let proc;
  let proc2;
  let accounts;
  let sales;
  let admin;
  beforeAll(async () => { await dbHandler.connect(); });
  beforeEach(async () => {
    proc = (await makeUser('Proc', 'staff', staff('procurement'))).session;
    proc2 = (await makeUser('Proc Two', 'staff', staff('procurement'))).session;
    accounts = (await makeUser('Accounts', 'staff', staff('accounts'))).session;
    sales = (await makeUser('Sales', 'staff', staff('sales', true))).session;
    admin = (await makeUser('Admin', 'admin')).session;
  });
  afterEach(async () => { await dbHandler.clearDatabase(); await cacheService.delete(featureCacheKey('storefront')); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });

  const put = (who, id, body) => who.put(`/suppliers/${id}`, { reason: 'checked with them', ...body });
  const places = async (name) => (await proc.get(`/suppliers/locations/places?district=${district(name)}`)).body.places;
  const addPlace = (who, name, where = 'Ernakulam') => who.post('/suppliers/locations/places', { stateCode: KERALA, districtCode: district(where), name });
  /** A supplier as the live database has them: written before `location` existed. */
  async function oldSupplier(fields = {}) {
    const _id = new mongoose.Types.ObjectId();
    await Supplier.collection.insertOne({
      _id, name: 'Old Parts', nameKey: 'old parts', address: '12/3 Market Road, Kochi', shipsFromCity: 'Kochi', active: true, payment: { method: 'none' },
      contactPerson: '', phone: '', email: '', gstin: '', notes: '', ...fields,
    });
    return String(_id);
  }
  const raw = (id) => Supplier.collection.findOne({ _id: new mongoose.Types.ObjectId(id) });

  test('the lists: states with districts, then the towns of one district', async () => {
    const list = await proc.get('/suppliers/locations');
    expect(list.body.states).toHaveLength(36);
    expect(list.body.canAdd).toBe(true);
    expect((await places('Pathanamthitta')).map((p) => p.name)).toEqual(expect.arrayContaining(['Adoor', 'Pathanamthitta', 'Thiruvalla']));
    for (const bad of ['', 'district=999999', 'district[$ne]=1', 'district=1&district=2']) {
      expect((await proc.get(`/suppliers/locations/places?${bad}`)).status).toBe(400);
    }
  });

  test('a supplier is saved with state, district and town; customers would read the district city', async () => {
    const made = await proc.post('/suppliers', { ...BASE, name: 'Hill Parts', location: at('Pathanamthitta', 'adoor') });
    expect(made.status).toBe(201);
    expect(made.body.supplier).toMatchObject({
      shipsFromCity: 'Pathanamthitta',
      location: { state: 'Kerala', district: 'Pathanamthitta', place: 'Adoor' },
    });
    const wayanad = await proc.post('/suppliers', { ...BASE, name: 'Ghat Parts', location: at('Wayanad') });
    expect(wayanad.body.supplier).toMatchObject({ shipsFromCity: 'Wayanad', location: { district: 'Wayanad', place: '' } });
  });

  test('combinations that do not belong together are refused and nothing is saved', async () => {
    const goa = district('North Goa', 'Goa');
    for (const location of [
      { stateCode: KERALA, districtCode: goa, place: 'Panaji' }, { stateCode: KERALA }, { districtCode: goa }, at('Wayanad', 'Adoor'), at('Wayanad', 'Sharma Traders'),
      'Kerala', ['x'], { stateCode: { $ne: 1 }, districtCode: goa },
    ]) {
      const res = await proc.post('/suppliers', { ...BASE, name: 'Nope', location });
      expect([JSON.stringify(location), res.status]).toEqual([JSON.stringify(location), 400]);
    }
    expect(await Supplier.countDocuments()).toBe(0);
  });

  describe('suppliers saved before', () => {
    const edit = { name: 'Old Parts', address: '12/3 Market Road, Kochi', phone: '9800000001', ...BASE };

    test('editing another field leaves the city, the address and the missing location as they were', async () => {
      const id = await oldSupplier();
      // The older RV Workspace app and website send the city back; a newer one sends location: null too; others send neither.
      for (const extra of [{}, { shipsFromCity: 'Kochi' }, { shipsFromCity: 'Kochi', location: null }]) {
        const res = await put(proc, id, { ...edit, ...extra });
        expect(res.status).toBe(200);
        expect(await raw(id)).toMatchObject({ shipsFromCity: 'Kochi', address: '12/3 Market Road, Kochi', phone: '9800000001' });
        expect((await raw(id)).location ?? null).toBeNull();
      }
    });

    test('a blank city, and a city no longer on the list, still save', async () => {
      const blank = await oldSupplier({ shipsFromCity: '' });
      expect((await put(proc, blank, { ...edit, shipsFromCity: '' })).status).toBe(200);
      expect((await raw(blank)).shipsFromCity).toBe('');
      const gone = await oldSupplier({ name: 'Older', nameKey: 'older', shipsFromCity: 'Shenzhen' });
      expect((await put(proc, gone, { ...edit, name: 'Older', shipsFromCity: 'Shenzhen' })).status).toBe(200);
      expect((await raw(gone)).shipsFromCity).toBe('Shenzhen');
      expect((await put(proc, gone, { ...edit, name: 'Older', shipsFromCity: 'Guangzhou' })).status).toBe(400);
    });

    test('choosing a location fills it in; accounts may correct it and procurement is told which field', async () => {
      const id = await oldSupplier();
      const res = await put(accounts, id, { ...edit, shipsFromCity: 'Kochi', location: at('Ernakulam', 'Aluva') });
      expect(res.body.supplier).toMatchObject({ shipsFromCity: 'Kochi', location: { place: 'Aluva' } });
    });
  });

  describe('a supplier with a location', () => {
    let id;
    const edit = { name: 'Hill Parts', ...BASE };
    beforeEach(async () => { id = (await proc.post('/suppliers', { ...edit, location: at('Pathanamthitta', 'Adoor') })).body.supplier.id; });

    test('an app that only knows the city keeps it when the city is untouched, and replaces it when it is changed', async () => {
      await put(proc, id, { ...edit, phone: '9800000002', shipsFromCity: 'Pathanamthitta' });
      expect(await raw(id)).toMatchObject({ phone: '9800000002', location: { place: 'Adoor' } });
      await put(proc, id, edit);
      expect((await raw(id)).location.place).toBe('Adoor');
      await put(proc, id, { ...edit, shipsFromCity: 'Delhi' });
      expect(await raw(id)).toMatchObject({ shipsFromCity: 'Delhi', location: null });
    });

    test('saved names stay when the list has changed since, until someone picks again', async () => {
      await Supplier.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { location: { stateCode: '32', state: 'Kerala', districtCode: '9999', district: 'Old District', place: 'Old Town' }, shipsFromCity: 'Kollam' } });
      const res = await put(proc, id, { ...edit, shipsFromCity: 'Kollam', location: { stateCode: '32', districtCode: '9999', place: 'Old Town' } });
      expect(res.status).toBe(200);
      expect(await raw(id)).toMatchObject({ shipsFromCity: 'Kollam', location: { district: 'Old District', place: 'Old Town' } });
    });

    test('clearing it clears the customer city too', async () => {
      await put(proc, id, { ...edit, location: null, shipsFromCity: 'Pathanamthitta' });
      expect(await raw(id)).toMatchObject({ shipsFromCity: '', location: null });
    });
  });

  describe('adding a place', () => {
    test('it is saved once, offered to everyone next time, and can be chosen', async () => {
      const res = await addPlace(proc, ' kakkanad ');
      expect([res.status, res.body.place]).toEqual([201, { name: 'Kakkanad', added: true }]);
      expect(await SupplierPlace.findOne().lean()).toMatchObject({ name: 'Kakkanad', createdByName: 'Proc' });
      expect((await places('Ernakulam')).find((p) => p.name === 'Kakkanad')).toMatchObject({ added: true, customerCity: 'Kochi' });
      expect((await places('Kottayam')).some((p) => p.name === 'Kakkanad')).toBe(false);
      const made = await proc2.post('/suppliers', { ...BASE, name: 'Info Parts', location: at('Ernakulam', 'Kakkanad') });
      expect(made.body.supplier).toMatchObject({ shipsFromCity: 'Kochi', location: { place: 'Kakkanad' } });
    });

    test('a double click, two people and another spelling make one place', async () => {
      const all = await Promise.all([addPlace(proc, 'Kakkanad'), addPlace(proc, 'Kakkanad'), addPlace(proc2, 'KAKKANAD'), addPlace(admin, 'Kakkanadu'), addPlace(proc2, 'Kakanad')]);
      expect(all.every((r) => r.status === 200 || r.status === 201)).toBe(true);
      expect(await SupplierPlace.countDocuments({ _id: /:kakanad$/ })).toBe(1);
      expect(all.filter((r) => r.status === 201)).toHaveLength(2); // and "Kakkanadu", which sounds different
    });

    test('one that is in the list already is answered, not added again; the same name in another district is another place', async () => {
      const res = await addPlace(proc, 'Calicut', 'Kozhikode');
      expect(res.body).toMatchObject({ created: false, place: { name: 'Kozhikode', added: false } });
      expect(await SupplierPlace.countDocuments()).toBe(0);
      expect((await addPlace(proc, 'Adoor', 'Wayanad')).status).toBe(201);
    });

    test('a company, a saved supplier, a number, the district itself or a wrong district is refused', async () => {
      await oldSupplier({ name: 'Karthika', nameKey: nameKeyOf('Karthika') });
      for (const name of ['Sharma Traders', 'Karthika', 'Kakkanad 682030', 'Ernakulam', '', null, { $gt: '' }]) {
        expect([name, (await addPlace(proc, name)).status]).toEqual([name, 400]);
      }
      expect((await proc.post('/suppliers/locations/places', { stateCode: '30', districtCode: district('Wayanad'), name: 'Kakkanad' })).status).toBe(400);
      expect(await SupplierPlace.countDocuments()).toBe(0);
    });

    test('only procurement and the admin add; accounts reads; other teams see nothing', async () => {
      expect((await addPlace(accounts, 'Kakkanad')).status).toBe(403);
      expect((await addPlace(sales, 'Kakkanad')).status).toBe(403);
      expect((await accounts.get('/suppliers/locations')).body.canAdd).toBe(false);
      expect((await sales.get('/suppliers/locations')).status).toBe(403);
      expect((await sales.get(`/suppliers/locations/places?district=${district('Wayanad')}`)).status).toBe(403);
      expect((await request(app).get(`${API}/suppliers/locations`)).status).toBe(401);
      expect((await addPlace(admin, 'Kakkanad')).status).toBe(201);
    });
  });

  test('a place staff added never reaches a customer: the order offers and shows the district city', async () => {
    await FeatureFlag.updateOne({ app: 'storefront', key: 'ships-from' }, { $set: { enabled: true } }, { upsert: true });
    await cacheService.delete(featureCacheKey('storefront'));
    await addPlace(proc, 'Zzyanad', 'Wayanad');
    await proc.post('/suppliers', { ...BASE, name: 'Ghat Parts', location: at('Wayanad', 'Zzyanad') });
    const order = await paidOrder();
    const itemId = String(order.items[0]._id);
    const stock = await proc.post(`/staff/work/orders/${order._id}/lines/${itemId}/stock`, { stock: 'ordered', supplierName: 'Ghat Parts' });
    expect(stock.body.order.shipsFrom.lines[0].places[0].suggestedCity).toBe('Wayanad');
    const confirm = (city) => proc.post(`/staff/work/orders/${order._id}/ships-from`, { rev: null, places: [{ itemId, supplierName: 'Ghat Parts', city }] });
    expect((await confirm('Zzyanad')).status).toBe(400);
    const done = await confirm('Wayanad');
    expect(done.body.order.shipsFrom.customer.from).toBe('Partner warehouse, Wayanad');
    expect(JSON.stringify(done.body.order)).not.toContain('Zzyanad');
  });
});
