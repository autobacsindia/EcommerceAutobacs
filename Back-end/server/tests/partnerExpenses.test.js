/**
 * The supplier's private expenses ledger (services/supplierPortal/expenses.js).
 *
 * What must hold:
 *   - private: one supplier never reads, edits or deletes another's line (404);
 *     no procurement route exposes the collection
 *   - suspended can read but not write; signed out 401
 *   - validation: real past-or-today IST day, known category / method, whole paise 1..₹1 crore,
 *     unknown fields refused
 *   - idempotent create: the same key twice → ONE line (also when the two race)
 *   - list: newest day first, keyset with no row repeated or skipped, month and category filters
 *   - report: every month in the span (0 when empty), per-month and per-category sums
 *     computed by the server, only this supplier's lines
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: SupplierAccount } = await import('../models/SupplierAccount.js');
const { default: SupplierExpense } = await import('../models/SupplierExpense.js');
const { signSupplierToken } = await import('../middleware/supplierAuth.js');
const { todayIst, monthRange, report } = await import('../services/supplierPortal/expenses.js');

const P = '/api/v1/partner';
const as = (token) => ({
  get: (url) => request(app).get(`${P}${url}`).set('Authorization', `Bearer ${token}`),
  post: (url, body = {}) => request(app).post(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  patch: (url, body = {}) => request(app).patch(`${P}${url}`).set('Authorization', `Bearer ${token}`).send(body),
  del: (url) => request(app).delete(`${P}${url}`).set('Authorization', `Bearer ${token}`),
});

beforeAll(async () => { await dbHandler.connect(); await SupplierExpense.syncIndexes(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
async function supplier(over = {}) {
  seq += 1;
  const email = `exp${seq}@example.test`;
  const account = await SupplierAccount.create({
    email, emailKey: email, passwordHash: 'x'.repeat(60), companyName: `Acme ${seq}`, contactName: 'Ravi', phone: '9876543210',
    status: 'approved', emailVerifiedAt: new Date(), ...over,
  });
  return { account, api: as(signSupplierToken(account)) };
}
const line = (over = {}) => ({ day: '2026-11-03', category: 'rent', amountPaise: 1500000, ...over });

describe('expenses ledger', () => {
  test('add, edit, delete; private to the supplier', async () => {
    const a = await supplier();
    const b = await supplier();
    const made = await a.api.post('/expenses', line({ method: 'upi', paidTo: 'Landlord', note: 'November' }));
    expect(made.status).toBe(201);
    expect(made.body.expense).toMatchObject({ day: '2026-11-03', category: 'rent', amountPaise: 1500000, method: 'upi', paidTo: 'Landlord', note: 'November' });
    const id = made.body.expense.id;

    // Another supplier: invisible, cannot edit or delete.
    expect((await b.api.get('/expenses')).body.items).toEqual([]);
    expect((await b.api.patch(`/expenses/${id}`, { amountPaise: 1 })).status).toBe(404);
    expect((await b.api.del(`/expenses/${id}`)).status).toBe(404);
    expect((await b.api.get('/expenses/report?to=2026-11&months=1')).body.totalPaise).toBe(0);

    const edited = await a.api.patch(`/expenses/${id}`, { amountPaise: 1600000, note: '' });
    expect(edited.status).toBe(200);
    expect(edited.body.expense).toMatchObject({ amountPaise: 1600000, note: '', paidTo: 'Landlord' });
    expect((await a.api.patch(`/expenses/${id}`, {})).status).toBe(400);
    expect((await a.api.patch('/expenses/nope', { amountPaise: 5 })).status).toBe(404);

    expect((await a.api.del(`/expenses/${id}`)).status).toBe(200);
    expect((await a.api.del(`/expenses/${id}`)).status).toBe(404);
    expect(await SupplierExpense.countDocuments()).toBe(0);
  });

  test('who may: signed out 401, suspended reads but cannot write, no staff route', async () => {
    expect((await request(app).get(`${P}/expenses`)).status).toBe(401);
    const s = await supplier({ status: 'suspended' });
    expect((await s.api.get('/expenses')).status).toBe(200);
    expect((await s.api.post('/expenses', line())).status).toBe(403);
    // Procurement has no expenses route at all (signed-out probe: route missing → 404, not 401).
    expect((await request(app).get('/api/v1/procurement/partners/expenses')).status).not.toBe(200);
  });

  test('validation', async () => {
    const { api } = await supplier();
    const bad = async (body) => (await api.post('/expenses', body)).status;
    expect(await bad(line({ day: '2026-02-30' }))).toBe(400);
    expect(await bad(line({ day: '03-11-2026' }))).toBe(400);
    expect(await bad(line({ day: '1999-12-31' }))).toBe(400);
    const tomorrow = new Date(Date.now() + 2 * 86400000 + 330 * 60000).toISOString().slice(0, 10);
    expect(await bad(line({ day: tomorrow }))).toBe(400);
    expect(await bad(line({ category: 'bribes' }))).toBe(400);
    expect(await bad(line({ amountPaise: 0 }))).toBe(400);
    expect(await bad(line({ amountPaise: 10.5 }))).toBe(400);
    expect(await bad(line({ amountPaise: '100' }))).toBe(400);
    expect(await bad(line({ amountPaise: 10_000_000_01 }))).toBe(400);
    expect(await bad(line({ method: 'crypto' }))).toBe(400);
    expect(await bad(line({ supplierAccount: '0123456789abcdef01234567' }))).toBe(400);
    expect(await bad(line({ key: 'short' }))).toBe(400);
    expect(await bad(line({ day: todayIst() }))).toBe(201);
  });

  test('same key twice → one line; a race on the same key → one line', async () => {
    const { api } = await supplier();
    const first = await api.post('/expenses', line({ key: 'exp-key-0001' }));
    const again = await api.post('/expenses', line({ key: 'exp-key-0001', amountPaise: 999 }));
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body).toMatchObject({ replayed: true, expense: { id: first.body.expense.id, amountPaise: 1500000 } });
    const race = await Promise.all([1, 2, 3].map(() => api.post('/expenses', line({ key: 'exp-key-0002' }))));
    expect(race.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(race.map((r) => r.body.expense.id)).size).toBe(1);
    expect(await SupplierExpense.countDocuments()).toBe(2);
  });

  test('list: newest day first, keyset paged, month and category filters', async () => {
    const { api, account } = await supplier();
    const days = ['2026-09-30', '2026-10-01', '2026-10-01', '2026-10-15', '2026-11-01', '2026-11-01', '2026-11-02'];
    await SupplierExpense.insertMany(days.map((d, i) => ({ supplierAccount: account._id, day: d, category: i % 2 ? 'rent' : 'transport', amountPaise: 100 * (i + 1) })));
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 6; page += 1) {
      const r = await api.get(`/expenses?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items);
      if (!r.body.nextCursor) break;
      cursor = r.body.nextCursor;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen.map((x) => x.id)).size).toBe(7);
    expect(seen.map((x) => x.day)).toEqual([...days].sort().reverse());

    const oct = await api.get('/expenses?month=2026-10');
    expect(oct.body.items.map((x) => x.day)).toEqual(['2026-10-15', '2026-10-01', '2026-10-01']);
    const octRent = await api.get('/expenses?month=2026-10&category=rent');
    expect(octRent.body.items.every((x) => x.category === 'rent' && x.day.startsWith('2026-10'))).toBe(true);
    expect((await api.get('/expenses?month=2026-13')).status).toBe(400);
    expect((await api.get('/expenses?category=bribes')).status).toBe(400);
    expect((await api.get('/expenses?cursor=nope')).status).toBe(400);
    expect((await api.get('/expenses?limit=500')).status).toBe(400);
  });

  test('report: every month in the span, server sums by month and category', async () => {
    const a = await supplier();
    const b = await supplier();
    await SupplierExpense.insertMany([
      { supplierAccount: a.account._id, day: '2026-09-30', category: 'rent', amountPaise: 100000 },
      { supplierAccount: a.account._id, day: '2026-11-01', category: 'rent', amountPaise: 150000 },
      { supplierAccount: a.account._id, day: '2026-11-20', category: 'transport', amountPaise: 2500 },
      { supplierAccount: a.account._id, day: '2026-11-30', category: 'transport', amountPaise: 500 },
      { supplierAccount: a.account._id, day: '2026-12-01', category: 'tax', amountPaise: 999999 }, // outside the span
      { supplierAccount: b.account._id, day: '2026-11-05', category: 'rent', amountPaise: 777777 }, // another supplier
    ]);
    const r = await a.api.get('/expenses/report?to=2026-11&months=3');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ from: '2026-09', to: '2026-11', totalPaise: 253000 });
    expect(r.body.months).toEqual([
      { month: '2026-09', totalPaise: 100000, count: 1, byCategory: [{ category: 'rent', totalPaise: 100000 }] },
      { month: '2026-10', totalPaise: 0, count: 0, byCategory: [] },
      { month: '2026-11', totalPaise: 153000, count: 3, byCategory: [{ category: 'rent', totalPaise: 150000 }, { category: 'transport', totalPaise: 3000 }] },
    ]);
    expect(r.body.byCategory).toEqual([{ category: 'rent', totalPaise: 250000 }, { category: 'transport', totalPaise: 3000 }]);
    expect((await a.api.get('/expenses/report?months=13')).status).toBe(400);
    expect((await a.api.get('/expenses/report?to=2026-1')).status).toBe(400);
  });

  test('report spans a year boundary; default span ends this IST month', async () => {
    const { account } = await supplier();
    await SupplierExpense.create({ supplierAccount: account._id, day: '2026-01-10', category: 'other', amountPaise: 1 });
    const r = await report(account._id, { to: '2026-02', months: 3 });
    expect(r.months.map((m) => m.month)).toEqual(['2025-12', '2026-01', '2026-02']);
    expect(r.totalPaise).toBe(1);
    const d = await report(account._id, {}, new Date('2026-11-30T20:00:00Z')); // already 1 Dec in India
    expect(d.to).toBe('2026-12');
    expect(d.months).toHaveLength(6);
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
  });
});
