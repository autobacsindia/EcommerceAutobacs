/**
 * Custom payments (services/customPayment.js, wired through services/paymentRequestService.js).
 *
 * What must hold:
 *   - The server works out every figure from the rows, in paise: row = qty × rate −
 *     discount + GST; total = subtotal − discount + GST + round-off + extra. An amount
 *     sent by the browser is ignored; a `clientTotal` that differs is REFUSED (400) and
 *     nothing is saved.
 *   - Edge cases: no rows, blank rows, zero qty, 0% GST, decimals (qty and rate),
 *     discount above the row, round-off past ±₹0.99, an unnamed extra line, a total under ₹1.
 *   - Accounts and operations (and the admin, for either) may raise one; every other
 *     team gets a 400 (not on its list), a customer a 403, nobody signed in a 401.
 *   - Operations (owner, 2026-12-02): an office-supplies purchase with its own item
 *     rows goes to accounts to approve; operations cannot approve it themselves.
 *   - A double-submitted form (same clientId) is saved once — one after the other or
 *     at the same moment.
 *   - It is an ordinary expense afterwards: in the list (filterable as "custom"), edited
 *     until approved with the amount recomputed, then locked; the slip prints.
 */

import bcrypt from 'bcryptjs';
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
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const { cleanCustom, computeTotals } = await import('../services/customPayment.js');

const BASE = '/api/v1';
const PW = 'SecurePass123!';
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// ── The money, without HTTP ──────────────────────────────────────────────────

const head = { on: '2026-11-30', mode: 'cash', label: 'Office repair' };
const calc = (rows, more = {}) => cleanCustom({ ...head, rows, ...more }, { today: '2026-11-30' });
const err = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('expected a refusal'); };

describe('Custom payment: the server’s own figures', () => {
  test('2 × ₹500 at 18% GST = ₹1,180', () => {
    const { amount, custom } = calc([{ description: 'Door lock', qty: '2', rate: '500', gstPct: '18' }]);
    expect(amount).toBe(1180);
    expect(custom).toMatchObject({ subtotal: 1000, discount: 0, gst: 180, total: 1180 });
    expect(custom.rows[0]).toMatchObject({ qty: 2, rate: 500, gstPct: 18, gst: 180, amount: 1180 });
  });

  test('discount comes off before GST: ₹1,000 − ₹100 at 18% = ₹1,062', () => {
    const { custom } = calc([{ description: 'Service', qty: 1, rate: 1000, gstPct: 18, discount: 100 }]);
    expect(custom).toMatchObject({ subtotal: 1000, discount: 100, gst: 162, total: 1062 });
  });

  test('decimals round to the paisa per row: 1.5 × ₹99.99 at 18% = ₹176.99', () => {
    const { custom } = calc([{ description: 'Cable', qty: '1.5', rate: '99.99', gstPct: '18' }]);
    // 149.985 → 149.99; GST 26.9982 → 27.00.
    expect(custom).toMatchObject({ subtotal: 149.99, gst: 27, total: 176.99 });
  });

  test('no floating drift: ten rows of ₹0.10 + ₹0.20 add to exactly ₹3.00', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ description: `Row ${i}`, qty: 1, rate: i % 2 ? '0.1' : '0.2' }));
    rows.push({ description: 'Pad', qty: 1, rate: '1.5' });
    expect(calc(rows).amount).toBe(3);
    expect(computeTotals([{ qtyMilli: 3000, ratePaise: 10, gstBp: 0, discountPaise: 0 }]).totalPaise).toBe(30);
  });

  test('0% GST and blank GST are the same; several rows sum', () => {
    const a = calc([{ description: 'Tea', qty: 3, rate: 20, gstPct: '0' }, { description: 'Snacks', qty: 2, rate: 35.5 }]);
    expect(a.custom).toMatchObject({ subtotal: 131, gst: 0, total: 131 });
  });

  test('round-off and a named extra charge / deduction', () => {
    const { custom } = calc([{ description: 'Paint', qty: 1, rate: '999.40', gstPct: 0 }],
      { roundOff: '0.60', extraLabel: 'TDS 1%', extra: '-10' });
    expect(custom).toMatchObject({ subtotal: 999.4, roundOff: 0.6, extra: -10, extraLabel: 'TDS 1%', total: 990 });
  });

  test('blank rows are dropped; a qty left empty means 1', () => {
    const { custom } = calc([{ description: '', qty: '', rate: '' }, { description: 'Courier', rate: 250 }]);
    expect(custom.rows).toHaveLength(1);
    expect(custom.total).toBe(250);
  });

  test.each([
    ['no rows', [], {}, /at least one row/],
    ['only blank rows', [{ description: ' ', qty: '', rate: '' }], {}, /at least one row/],
    ['zero qty', [{ description: 'Bolt', qty: '0', rate: 10 }], {}, /quantity must be more than 0/],
    ['negative rate', [{ description: 'Bolt', qty: 1, rate: '-5' }], {}, /rate/],
    ['3 decimals on a rate', [{ description: 'Bolt', qty: 1, rate: '1.005' }], {}, /rate/],
    ['GST over 100%', [{ description: 'Bolt', qty: 1, rate: 10, gstPct: 101 }], {}, /GST/],
    ['discount above the row', [{ description: 'Bolt', qty: 1, rate: 10, discount: 11 }], {}, /discount/],
    ['no description', [{ description: '', qty: 1, rate: 10 }], {}, /say what it is for/],
    ['a total under ₹1', [{ description: 'Free sample', qty: 1, rate: 0 }], {}, /at least ₹1/],
    ['round-off of ₹1', [{ description: 'Bolt', qty: 1, rate: 10 }], { roundOff: 1 }, /Round-off/],
    ['an extra line with no name', [{ description: 'Bolt', qty: 1, rate: 10 }], { extra: 5 }, /Name the extra/],
    ['no category', [{ description: 'Bolt', qty: 1, rate: 10 }], { label: '' }, /category/],
    ['mode Other with nothing said', [{ description: 'Bolt', qty: 1, rate: 10 }], { mode: 'other' }, /how it was paid/],
    ['an unknown mode', [{ description: 'Bolt', qty: 1, rate: 10 }], { mode: 'barter' }, /payment mode/],
    ['a bad date', [{ description: 'Bolt', qty: 1, rate: 10 }], { on: '2026-02-30' }, /date/],
    ['51 rows', Array.from({ length: 51 }, () => ({ description: 'Bolt', qty: 1, rate: 1 })), {}, /At most 50/],
  ])('refuses %s', (_, rows, more, msg) => {
    const e = err(() => calc(rows, more));
    expect(e.statusCode ?? e.status).toBe(400);
    expect(e.message).toMatch(msg);
  });

  test('a total the screen showed differently is refused; the same total passes', () => {
    const rows = [{ description: 'Door lock', qty: 2, rate: 500, gstPct: 18 }];
    expect(err(() => calc(rows, { clientTotal: '1000' })).message).toMatch(/does not match.*₹1,180\.00/);
    expect(calc(rows, { clientTotal: '1180.00' }).amount).toBe(1180);
  });
});

// ── Over HTTP ────────────────────────────────────────────────────────────────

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
    form: (url, fields = {}, { bill = true } = {}) => {
      let r = agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf);
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) r = r.field(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      return bill ? r.attach('bill', JPEG, { filename: 'bill.jpg', contentType: 'image/jpeg' }) : r;
    },
  };
}
let n = 0;
const makeUser = async (name, role, staff) => {
  n += 1;
  const email = `${name.toLowerCase()}${n}@autobacs.test`;
  const user = await User.create({ name, email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  return { user, id: String(user._id), session: await signIn(email) };
};
const staff = (team, over = {}) => ({ team, isHead: false, active: true, ...over });

const ROWS = [
  { description: 'Door lock', qty: '2', rate: '500', gstPct: '18' },
  { description: 'Labour', qty: '1', rate: '300' },
];
const custom = (over = {}) => ({ on: TODAY, mode: 'upi', label: 'Office repair', rows: ROWS, ...over });
const fields = (over = {}) => ({
  category: 'custom', payee: { name: 'Ravi Locksmith', method: '' }, description: 'Front door', custom: custom(), ...over,
});
const raise = (who, f, opts) => who.session.form('/payment-requests/expenses', f, opts);

describe('Custom payments over HTTP', () => {
  beforeAll(async () => { await dbHandler.connect(); await PaymentRequest.init(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { stored.clear(); await dbHandler.clearDatabase(); });

  let admin, accounts, ops, marketing;
  beforeEach(async () => {
    admin = await makeUser('Owner', 'admin');
    accounts = await makeUser('Fathima', 'staff', staff('accounts', { isHead: true }));
    ops = await makeUser('Omar', 'staff', staff('operations'));
    marketing = await makeUser('Mira', 'staff', staff('marketing'));
  });

  test('accounts raises one: the server’s total, a tampered amount ignored', async () => {
    const res = await raise(accounts, fields({ amount: 1 }));
    expect(res.status).toBe(201);
    const r = res.body.request;
    // 2 × 500 + 18% = 1,180; + labour 300 = 1,480.
    expect(r.amount).toBe(1480);
    expect(r.categoryLabel).toBe('Custom payment – Office repair');
    expect(r.custom).toMatchObject({ label: 'Office repair', mode: 'upi', modeLabel: 'UPI', subtotal: 1300, gst: 180, total: 1480 });
    expect(r.custom.rows).toHaveLength(2);
    expect(r.status).toBe('submitted');
    const doc = await PaymentRequest.findById(r.id).lean();
    expect(doc.amount).toBe(1480);
    expect(doc.custom.total).toBe(1480);
  });

  test('a tampered clientTotal is refused and nothing is saved', async () => {
    const res = await raise(accounts, fields({ custom: custom({ clientTotal: '10' }) }));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/does not match/);
    expect(await PaymentRequest.countDocuments()).toBe(0);
    expect((await raise(accounts, fields({ custom: custom({ clientTotal: '1480' }) }))).status).toBe(201);
  });

  test('rupees only, and it must say who was paid', async () => {
    expect((await raise(accounts, fields({ currency: 'USD' }))).status).toBe(400);
    const nobody = await raise(accounts, fields({ payee: { name: '', method: '' } }));
    expect(nobody.status).toBe(400);
    expect(nobody.body.message).toMatch(/Pay to/);
    expect(await PaymentRequest.countDocuments()).toBe(0);
  });

  test('who may raise it: accounts, operations and the admin (for them); nobody else', async () => {
    const other = await raise(marketing, fields());
    expect(other.status).toBe(400);
    expect(other.body.message).toMatch(/Marketing can claim/);
    const customer = await makeUser('Cara', 'customer');
    expect((await raise(customer, fields())).status).toBe(403);
    const anon = await request(app).post(`${BASE}/payment-requests/expenses`).send(fields());
    expect([401, 403]).toContain(anon.status);
    expect(anon.status).not.toBe(200);
    expect((await raise(admin, fields({ team: 'marketing' }))).status).toBe(400);
    const byAdmin = await raise(admin, fields({ team: 'accounts' }));
    expect(byAdmin.status).toBe(201);
    expect(byAdmin.body.request.team).toBe('accounts');
    const forOps = await raise(admin, fields({ team: 'operations' }));
    expect(forOps.status).toBe(201);
    expect(forOps.body.request.team).toBe('operations');
    expect(await PaymentRequest.countDocuments()).toBe(2);
  });

  test('a double-submit (same clientId) saves one — in turn and at the same moment', async () => {
    const a = await raise(accounts, fields({ clientId: 'custom-form-0001' }));
    const b = await raise(accounts, fields({ clientId: 'custom-form-0001' }));
    expect(a.status).toBe(201);
    expect([200, 201]).toContain(b.status);
    expect(b.body.request.id).toBe(a.body.request.id);
    const [c, d] = await Promise.all([raise(accounts, fields({ clientId: 'custom-form-0002' })), raise(accounts, fields({ clientId: 'custom-form-0002' }))]);
    expect(c.body.request.id).toBe(d.body.request.id);
    expect(await PaymentRequest.countDocuments()).toBe(2);
    // The losing copy's bill was removed: one stored file per saved request.
    expect(stored.size).toBe(2);
  });

  test('the form gets modes and this person’s past category names; teams without it get no custom form', async () => {
    await raise(accounts, fields({ custom: custom({ label: 'Office repair' }) }));
    await raise(accounts, fields({ custom: custom({ label: 'Pooja items' }) }));
    await raise(accounts, fields({ custom: custom({ label: 'Office repair' }) }));
    const opts = (await accounts.session.get('/payment-requests/expense-options')).body.options;
    expect(opts.categories.map((c) => c.value)).toContain('custom');
    expect(opts.custom.modes.map((m) => m.value)).toEqual(['cash', 'upi', 'bank', 'cheque', 'card', 'other']);
    expect(opts.custom.labels).toEqual(['Office repair', 'Pooja items']);
    const opsOpts = (await ops.session.get('/payment-requests/expense-options')).body.options;
    expect(opsOpts.categories.map((c) => c.value)).toContain('custom');
    expect(opsOpts.custom.labels).toEqual([]); // accounts' names are not offered to operations
    const mktOpts = (await marketing.session.get('/payment-requests/expense-options')).body.options;
    expect(mktOpts.custom).toBeUndefined();
    expect(mktOpts.categories.map((c) => c.value)).not.toContain('custom');
  });

  test('it shows in the list beside other expenses, and the "custom" filter finds it', async () => {
    const r = (await raise(accounts, fields())).body.request;
    await raise(accounts, { category: 'gst', amount: 5000, description: 'October GST' });
    const all = await admin.session.get('/payment-requests?status=open');
    expect(all.status).toBe(200);
    const rows = all.body.requests || all.body.items || all.body.rows;
    expect(rows.map((x) => x.id)).toEqual(expect.arrayContaining([r.id]));
    expect(rows.find((x) => x.id === r.id)).toMatchObject({ amount: 1480, categoryLabel: 'Custom payment – Office repair' });
    const only = await admin.session.get('/payment-requests?status=open&category=custom');
    const onlyRows = only.body.requests || only.body.items || only.body.rows;
    expect(onlyRows.map((x) => x.id)).toEqual([r.id]);
    expect((await admin.session.get(`/payment-requests/${r.id}/slip`)).status).toBe(200);
  });

  test('editable until approved: new rows recompute the amount; then it is locked', async () => {
    const r = (await raise(accounts, fields())).body.request;
    const edited = await accounts.session.put(`/payment-requests/${r.id}`, {
      reason: 'Locksmith gave a discount', amount: 99999,
      custom: custom({ rows: [{ description: 'Door lock', qty: 2, rate: 500, gstPct: 18, discount: 100 }], mode: 'cash' }),
    });
    expect(edited.status).toBe(200);
    // (1,000 − 100) + 18% = 1,062. The 99,999 is ignored.
    expect(edited.body.request.amount).toBe(1062);
    expect(edited.body.request.custom).toMatchObject({ mode: 'cash', total: 1062, discount: 100 });
    const doc = await PaymentRequest.findById(r.id).lean();
    expect(doc.edits[0].changes.map((c) => c.field)).toEqual(expect.arrayContaining(['Amount', 'Custom payment']));

    // An edit that sends no rows keeps them (and the amount).
    const noteOnly = await accounts.session.put(`/payment-requests/${r.id}`, { reason: 'More detail', description: 'Front door, main office' });
    expect(noteOnly.status).toBe(200);
    expect(noteOnly.body.request.amount).toBe(1062);

    // A tampered total on an edit is refused and nothing changes.
    const bad = await accounts.session.put(`/payment-requests/${r.id}`, { reason: 'x fix', custom: custom({ clientTotal: '1' }) });
    expect(bad.status).toBe(400);
    expect((await PaymentRequest.findById(r.id).lean()).amount).toBe(1062);

    const ok = await admin.session.post(`/payment-requests/${r.id}/approve`);
    expect(ok.status).toBe(200);
    const late = await accounts.session.put(`/payment-requests/${r.id}`, { reason: 'Too late', custom: custom() });
    expect(late.status).toBe(403);
  });

  test('another team’s expense cannot be turned into a custom payment', async () => {
    const r = (await raise(marketing, { category: 'meta_ads', amount: 500, description: 'Boost' })).body.request;
    const res = await marketing.session.put(`/payment-requests/${r.id}`, { reason: 'Change it', category: 'custom', custom: custom() });
    expect(res.status).toBe(400);
    expect((await PaymentRequest.findById(r.id).lean()).category).toBe('meta_ads');
  });

  describe('operations (owner, 2026-12-02: office supplies for approval)', () => {
    // The owner's example email: creamer ₹625, coffee ₹144, 3 × garbage bags ₹229 = ₹1,456.
    const SUPPLIES = [
      { description: 'Nestlé Everyday Dairy Creamer – 1 kg', qty: '1', rate: '625' },
      { description: 'Nescafé Classic Instant Coffee Powder – 72 × 1 g', qty: '1', rate: '144' },
      { description: 'Crystal Compostable Garbage Bags (Extra Large) – 8 pcs', qty: '3', rate: '229' },
    ];
    const supplies = (over = {}) => fields({
      payee: { name: 'Amazon', method: '' }, description: 'Monthly office supplies',
      custom: custom({ label: 'Office supplies – November 2026', mode: 'card', rows: SUPPLIES }), ...over,
    });

    test('operations raises one: the server’s total from the rows; a tampered amount is ignored', async () => {
      const res = await raise(ops, supplies({ amount: 1, total: 1 }));
      expect(res.status).toBe(201);
      const r = res.body.request;
      expect(r.team).toBe('operations');
      expect(r.amount).toBe(1456);
      expect(r.status).toBe('submitted');
      expect(r.categoryLabel).toBe('Custom payment – Office supplies – November 2026');
      expect(r.custom.rows.map((x) => x.amount)).toEqual([625, 144, 687]);
      expect((await PaymentRequest.findById(r.id).lean()).amount).toBe(1456);
    });

    test('a tampered clientTotal from operations is refused and nothing is saved', async () => {
      const res = await raise(ops, supplies({ custom: custom({ label: 'Office supplies', rows: SUPPLIES, clientTotal: '100' }) }));
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/does not match/);
      expect(await PaymentRequest.countDocuments()).toBe(0);
    });

    test.each([
      ['an empty item name', [{ description: '', qty: '1', rate: '100' }], /say what it is for/],
      ['a quantity of 0', [{ description: 'Coffee', qty: '0', rate: '100' }], /quantity must be more than 0/],
      ['a negative amount', [{ description: 'Coffee', qty: '1', rate: '-5' }], /not below 0/],
      ['an absurd amount', [{ description: 'Coffee', qty: '1', rate: '999999999' }], /too large/],
      ['no rows at all', [], /at least one row/],
    ])('refuses %s', async (_, rows, msg) => {
      const res = await raise(ops, supplies({ custom: custom({ label: 'Office supplies', rows }) }));
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(msg);
      expect(await PaymentRequest.countDocuments()).toBe(0);
    });

    test('accounts sees the itemised rows and approves it; operations cannot approve its own', async () => {
      const r = (await raise(ops, supplies())).body.request;
      expect((await ops.session.post(`/payment-requests/${r.id}/approve`)).status).toBe(403);
      const seen = await accounts.session.get(`/payment-requests/${r.id}`);
      expect(seen.status).toBe(200);
      const got = seen.body.request || seen.body;
      expect(got.custom.rows.map((x) => x.description)).toEqual(SUPPLIES.map((x) => x.description));
      expect(got.custom.total).toBe(1456);
      const ok = await accounts.session.post(`/payment-requests/${r.id}/approve`);
      expect(ok.status).toBe(200);
      expect((await PaymentRequest.findById(r.id).lean()).status).toBe('approved');
      expect((await ops.session.put(`/payment-requests/${r.id}`, { reason: 'Too late', custom: custom() })).status).toBe(403);
    });

    test('the admin sees it in the admin list with its rows and can approve it too', async () => {
      const r = (await raise(ops, supplies())).body.request;
      const list = await admin.session.get('/payment-requests');
      expect(list.status).toBe(200);
      expect((list.body.requests || []).map((x) => x.id)).toContain(r.id);
      const seen = await admin.session.get(`/payment-requests/${r.id}`);
      const got = seen.body.request || seen.body;
      expect(got.custom.rows).toHaveLength(3);
      expect(got.custom.total).toBe(1456);
      const ok = await admin.session.post(`/payment-requests/${r.id}/approve`);
      expect(ok.status).toBe(200);
      const saved = await PaymentRequest.findById(r.id).lean();
      expect(saved.status).toBe('approved');
      expect(String(saved.approvedBy)).toBe(admin.id);
    });
  });
});
