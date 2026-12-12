/**
 * Order export (GET /api/v1/staff/orders/export — services/orderExportService.js),
 * against a real in-memory Mongo and the real Express app.
 *
 * What must hold:
 *   - the range is IST days: "to 2 Dec" includes 23:59 IST on 2 Dec and excludes
 *     00:10 IST on 3 Dec; "from 2 Nov" excludes 23:59 IST on 1 Nov
 *   - an empty range is a clear 404 NO_ORDERS; a range over a year is a 400
 *   - no login → 401 (never a 200); HR / Developer → 403
 *   - each role exports exactly its list: Operations the paid team orders without
 *     the GSTIN, Accounts the same with it, Admin every order, a GTM seller their own
 *   - refund, return, extra-charge and price-correction fields come through, from
 *     the order's snapshot and the related records — never the live catalogue
 *   - a cell that starts with = + - @ cannot run as a formula in the CSV
 *   - Excel is a real two-sheet workbook (Orders + Items)
 */

import { jest } from '@jest/globals';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { unzipSync, strFromU8 } from 'fflate';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue,
  getOrderQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue,
  getMediaQueue: () => mockQueue,
  variantJobId: () => 'x',
  enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');
const { default: OrderExtraCharge } = await import('../models/OrderExtraCharge.js');
const { default: ReturnRequest } = await import('../models/ReturnRequest.js');
const svc = await import('../services/orderExportService.js');
const cells = await import('../utils/spreadsheetCells.js');
const xlsx = await import('../utils/xlsxStreamWriter.js');
const { orderExportRateLimit } = await import('../middleware/rateLimitMiddleware.js');

jest.setTimeout(120000);
afterAll(() => {
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

const ist = (s) => new Date(`${s}+05:30`);
const PASSWORD = 'SecurePass123!';
let hash;
let n = 0;

async function staff(team, { isHead = false } = {}) {
  hash ??= await bcrypt.hash(PASSWORD, 4);
  n += 1;
  return User.create({
    name: `${team} ${n}`, email: `oe-${team}${n}@autobacs.test`, phone: '9000000001', passwordHash: hash,
    role: 'staff', staff: { team, isHead, active: true },
  });
}
async function admin() {
  hash ??= await bcrypt.hash(PASSWORD, 4);
  n += 1;
  return User.create({ name: `Admin ${n}`, email: `oe-admin${n}@autobacs.test`, passwordHash: hash, role: 'admin' });
}
async function auth(user) {
  const res = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { Authorization: `Bearer ${cookie.split(';')[0].slice('accessToken='.length)}` };
}

/**
 * An order written straight to the collection, so createdAt and every snapshot
 * field are exactly what the test says (no hooks re-deriving them).
 */
async function order({ createdAt, paid = true, team = true, name = 'Ravi Kumar', ...extra } = {}) {
  const _id = new mongoose.Types.ObjectId();
  const customer = await User.create({ name, email: `cust${++n}@example.com`, phone: '9876543210', passwordHash: 'x' });
  await Order.collection.insertOne({
    _id,
    user: customer._id,
    source: 'web',
    items: [
      { _id: new mongoose.Types.ObjectId(), product: new mongoose.Types.ObjectId(), name: 'Seat cover', variantLabel: 'Black', price: 4000, listPrice: 5000, quantity: 2 },
      { _id: new mongoose.Types.ObjectId(), product: new mongoose.Types.ObjectId(), name: 'Floor mat', price: 1000, quantity: 1 },
    ],
    shippingAddress: { fullName: name, phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 9000, discount: 500, couponCode: 'NOV10', couponDiscount: 500, tax: 1296, shippingCost: 150, totalAmount: 8650,
    status: paid ? 'processing' : 'awaiting_payment',
    paymentStatus: paid ? 'paid' : 'pending',
    ...(paid ? { paidAt: new Date(createdAt.getTime() + 60_000), razorpayOrderId: 'order_TEST1', paymentVerification: { source: 'razorpay', reference: 'pay_TEST1', verifiedAt: createdAt } } : {}),
    ...(paid && team ? { workflow: { enteredAt: createdAt } } : {}),
    createdAt,
    updatedAt: createdAt,
    ...extra,
  });
  return _id;
}

const exportCsv = async (user, query) => request(app)
  .get('/api/v1/staff/orders/export')
  .query({ format: 'csv', ...query })
  .set(await auth(user));

/** Minimal CSV reader (quoted fields, doubled quotes) for asserting on cells. */
function parseCsv(text) {
  const body = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; } else if (ch === '\r') { /* CRLF */ } else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows;
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
const refOf = (id) => `AB-${String(id).slice(-8).toUpperCase()}`;

// ── Pure parts ───────────────────────────────────────────────────────────────

describe('the date range (IST days)', () => {
  it('runs from 00:00 IST on From to 23:59:59.999 IST on To', () => {
    const r = svc.parseExportRange({ from: '2026-11-02', to: '2026-12-02' });
    expect(r.start.toISOString()).toBe('2026-11-01T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-02T18:29:59.999Z');
    expect(r.days).toBe(31);
  });

  it('allows a single day and exactly a year, refuses more', () => {
    expect(svc.parseExportRange({ from: '2026-12-02', to: '2026-12-02' }).days).toBe(1);
    expect(svc.parseExportRange({ from: '2025-12-12', to: '2026-12-12' }).days).toBe(366);
    expect(() => svc.parseExportRange({ from: '2025-12-11', to: '2026-12-12' })).toThrow(/at most 366 days/);
  });

  it('refuses missing, impossible and back-to-front dates in plain words', () => {
    expect(() => svc.parseExportRange({ from: '2026-11-02' })).toThrow(/From and a To/);
    expect(() => svc.parseExportRange({ from: '2026-02-30', to: '2026-03-02' })).toThrow(/real days/);
    expect(() => svc.parseExportRange({ from: '02/11/2026', to: '2026-12-02' })).toThrow(/real days/);
    expect(() => svc.parseExportRange({ from: '2026-12-03', to: '2026-12-02' })).toThrow(/after the To/);
  });

  it('knows only csv and xlsx', () => {
    expect(svc.parseExportFormat(undefined)).toBe('csv');
    expect(svc.parseExportFormat('XLSX')).toBe('xlsx');
    expect(() => svc.parseExportFormat('pdf')).toThrow(/csv or xlsx/);
  });
});

describe('formula injection', () => {
  it.each(['=1+1', '+91 98', '-2+3', '@SUM(A1)', '\t=x', '\r=x'])('neutralises %j', (v) => {
    expect(cells.neutraliseFormula(v)).toBe(`'${v}`);
  });

  it('leaves ordinary text alone and quotes commas, quotes and newlines', () => {
    const columns = [{ header: 'A', type: 'text', get: (r) => r.a }, { header: 'B', type: 'money', get: (r) => r.b }];
    expect(cells.csvLine(columns, { a: 'Ravi, "RK"\nKochi', b: -12.5 })).toBe('"Ravi, ""RK""\nKochi",-12.50\r\n');
    expect(cells.csvLine(columns, { a: '=cmd|calc', b: null })).toBe("'=cmd|calc,\r\n");
  });

  it('writes dates in IST', () => {
    expect(cells.istDateTime(new Date('2026-12-02T18:29:00Z'))).toBe('2026-12-02 23:59');
  });
});

describe('the Excel writer', () => {
  it('escapes markup and drops characters XML forbids (a pasted control char must not corrupt the file)', () => {
    expect(xlsx.escapeXml('A & B <x> "q"\u0007\u0000end')).toBe('A &amp; B &lt;x&gt; &quot;q&quot;end');
  });

  it('names columns past Z the way Excel does', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(xlsx.columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });
});

describe('the rate limit', () => {
  it('is keyed per person, so one office IP does not share a bucket', () => {
    const key = orderExportRateLimit.keyGenerator({ user: { id: 'u1' }, headers: {} });
    expect(key).toBe('rate_limit:order-export:u1');
  });
});

// ── Through the API ──────────────────────────────────────────────────────────

describe('GET /staff/orders/export', () => {
  let ops;
  let accounts;
  let boss;
  let inRange;
  let lastMinute;
  let tooEarly;
  let tooLate;
  let unpaid;
  let gtmOrder;
  let seller;
  let otherSeller;

  // Seeded per test: tests/setup.js empties every collection after each one.
  beforeEach(async () => {
    ops = await staff('operations');
    accounts = await staff('accounts');
    boss = await admin();
    seller = await staff('sales');
    otherSeller = await staff('sales');

    inRange = await order({
      createdAt: ist('2026-11-10T11:00:00'),
      name: '=HYPERLINK("http://evil.test","click")',
      buyer: { type: 'enterprise', legalName: 'Acme Motors Pvt Ltd', gstin: '32ABCDE1234F1Z5' },
      shipments: [{ sequence: 1, status: 'delivered', lines: [], carrier: { name: 'Delhivery' }, trackingNumber: 'AWB123', createdAt: ist('2026-11-11T10:00:00'), shippedAt: ist('2026-11-12T09:00:00'), deliveredAt: ist('2026-11-15T16:00:00') }],
      status: 'delivered',
      refundDetails: { amount: 1000, status: 'completed', refundType: 'partial', processedAt: ist('2026-11-20T12:00:00') },
      cancellations: [{ sequence: 1, lines: [], reason: 'Out of stock', cancelledAt: ist('2026-11-11T12:00:00'), refund: { amountPaise: 100000, status: 'completed' } }],
      priceCorrections: [
        { sequence: 1, clientKey: 'pc1', amountPaise: 25000, status: 'paid', reason: 'overcharged', lineName: 'Floor mat' },
        { sequence: 2, clientKey: 'pc2', amountPaise: 99900, status: 'cancelled', reason: 'overcharged', lineName: 'Floor mat' },
      ],
      notes: 'Call before delivery',
    });
    lastMinute = await order({ createdAt: ist('2026-12-02T23:59:00') });
    tooEarly = await order({ createdAt: ist('2026-11-01T23:59:00') });
    tooLate = await order({ createdAt: ist('2026-12-03T00:10:00') });
    unpaid = await order({ createdAt: ist('2026-11-15T10:00:00'), paid: false });
    gtmOrder = await order({ createdAt: ist('2026-11-20T10:00:00'), salesUser: seller._id, team: false });
    await order({ createdAt: ist('2026-11-21T10:00:00'), salesUser: otherSeller._id, team: false });

    const base = { orderNumber: '', user: null, customer: { name: '', city: '' }, customerConfirmed: true, requestedBy: boss._id, requestedByName: 'Admin', links: [] };
    await OrderExtraCharge.collection.insertMany([
      { ...base, order: inRange, sequence: 1, clientKey: 'x1', amount: 750, reason: 'Fitting at home', status: 'paid', paidVia: 'razorpay', paidAt: ist('2026-11-13T10:00:00'), createdAt: new Date() },
      { ...base, order: inRange, sequence: 2, clientKey: 'x2', amount: 9999, reason: 'Withdrawn', status: 'rejected', createdAt: new Date() },
    ]);
    await ReturnRequest.collection.insertOne({
      order: inRange, status: 'refunded', origin: 'staff', items: [], createdAt: ist('2026-11-16T10:00:00'),
      refund: { finalAmount: 4000, status: 'completed', completedAt: ist('2026-11-18T10:00:00') },
    });
  });

  it('needs a login: 401, never a 200', async () => {
    const res = await request(app).get('/api/v1/staff/orders/export').query({ from: '2026-11-02', to: '2026-12-02' });
    expect(res.status).toBe(401);
  });

  it.each(['hr', 'developer'])('refuses the %s team (their panel has no orders list)', async (team) => {
    const res = await exportCsv(await staff(team), { from: '2026-11-02', to: '2026-12-02' });
    expect(res.status).toBe(403);
    expect(res.headers['content-disposition']).toBeUndefined();
  });

  it('Operations: the paid team orders in the IST range, both edges right, no GSTIN', async () => {
    const res = await exportCsv(ops, { from: '2026-11-02', to: '2026-12-02' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="autobacs-orders-2026-11-02-to-2026-12-02.csv"');
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.text.charCodeAt(0)).toBe(0xFEFF);

    const rows = parseCsv(res.text);
    const refs = rows.map((r) => r['Order ID']);
    expect(refs).toEqual([refOf(inRange), refOf(gtmOrder), expect.any(String), refOf(lastMinute)]); // oldest first
    expect(refs).not.toContain(refOf(tooEarly));
    expect(refs).not.toContain(refOf(tooLate));
    expect(refs).not.toContain(refOf(unpaid)); // unpaid is not on the paid list
    expect(Object.keys(rows[0])).not.toContain('GSTIN');
    expect(rows[0]['B2B / B2C']).toBe('B2B');
    expect(rows[3]['Ordered (IST)']).toBe('2026-12-02 23:59');
  });

  it('carries the money snapshot, stage dates, refunds, returns, extras and corrections', async () => {
    const [row] = parseCsv((await exportCsv(ops, { from: '2026-11-10', to: '2026-11-10' })).text);
    expect(row).toMatchObject({
      'Items': 'Seat cover (Black) × 2 @ ₹4,000; Floor mat × 1 @ ₹1,000',
      'Units': '3',
      'Subtotal (₹)': '9000.00',
      'Discount (₹)': '500.00',
      'Coupon': 'NOV10',
      'GST (₹)': '1296.00',
      'Delivery fee charged (₹)': '150.00',
      'Order total (₹)': '8650.00',
      'Paid at checkout (₹)': '8650.00',
      'Extra charges (count)': '1', // the rejected one never counted
      'Extra charges paid (₹)': '750.00',
      'Total received (₹)': '9400.00',
      'Price corrections (₹)': '250.00', // the cancelled correction is left out
      'Payment status': 'paid',
      'Order status': 'delivered',
      'Razorpay order ID': 'order_TEST1',
      'Payment ID / UTR': 'pay_TEST1',
      'Ordered (IST)': '2026-11-10 11:00',
      'Packed (IST)': '2026-11-11 10:00',
      'Dispatched (IST)': '2026-11-12 09:00',
      'Delivered (IST)': '2026-11-15 16:00',
      'Courier': 'Delhivery',
      'AWB / tracking': 'AWB123',
      'Order refund (₹)': '1000.00',
      'Order refund status': 'completed',
      'Order refund date (IST)': '2026-11-20 12:00',
      'Line cancellation refunds (₹)': '1000.00',
      'Return status': 'refunded',
      'Return requested (IST)': '2026-11-16 10:00',
      'Return refund (₹)': '4000.00',
      'Return refund status': 'completed',
      'Return refunded (IST)': '2026-11-18 10:00',
      'Notes': 'Call before delivery',
    });
    expect(row['Extra charges detail']).toMatch(/Extra 1: ₹750 paid — Fitting at home/);
    expect(row['Line cancellations detail']).toMatch(/Cancel 1: refund ₹1,000 completed — Out of stock/);
  });

  it('never lets a customer-typed formula run in the CSV', async () => {
    const res = await exportCsv(ops, { from: '2026-11-10', to: '2026-11-10' });
    expect(parseCsv(res.text)[0].Customer).toBe('\'=HYPERLINK("http://evil.test","click")');
  });

  it('Accounts: the same list, with the GSTIN', async () => {
    const rows = parseCsv((await exportCsv(accounts, { from: '2026-11-02', to: '2026-12-02' })).text);
    expect(rows).toHaveLength(4);
    expect(rows[0].GSTIN).toBe('32ABCDE1234F1Z5');
  });

  it('Admin: every order, unpaid included', async () => {
    const refs = parseCsv((await exportCsv(boss, { from: '2026-11-02', to: '2026-12-02' })).text).map((r) => r['Order ID']);
    expect(refs).toContain(refOf(unpaid));
    expect(refs).toHaveLength(5);
  });

  it('a GTM seller: only their own orders', async () => {
    const rows = parseCsv((await exportCsv(seller, { from: '2026-11-02', to: '2026-12-02' })).text);
    expect(rows.map((r) => r['Order ID'])).toEqual([refOf(gtmOrder)]);
    expect(rows[0].Source).toBe('GTM (sales panel)');
    expect(rows[0]['Sold by']).toBe(seller.name);
  });

  it('an empty range is a clear 404, not an empty file', async () => {
    const res = await exportCsv(ops, { from: '2026-06-01', to: '2026-06-30' });
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, code: 'NO_ORDERS' });
  });

  it('a range over a year is a 400 with the reason', async () => {
    const res = await exportCsv(ops, { from: '2025-01-01', to: '2026-12-02' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/at most 366 days/);
  });

  it('Excel: an Orders sheet and an Items sheet, text kept as text', async () => {
    const res = await request(app)
      .get('/api/v1/staff/orders/export')
      .query({ format: 'xlsx', from: '2026-11-10', to: '2026-11-10' })
      .set(await auth(ops))
      .buffer(true)
      .parse((r, cb) => { const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/\.xlsx"$/);
    const files = unzipSync(new Uint8Array(res.body));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']));
    expect(strFromU8(files['xl/workbook.xml'])).toMatch(/<sheet name="Orders".*<sheet name="Items"/);
    const orders = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(orders).toContain(refOf(inRange));
    // An inline string, escaped — stored as text, never a formula.
    expect(orders).toContain('t="inlineStr"');
    expect(orders).toContain('=HYPERLINK(&quot;http://evil.test&quot;,&quot;click&quot;)');
    expect(orders).not.toContain('<f>');
    expect(orders).not.toContain('GSTIN');
    const items = strFromU8(files['xl/worksheets/sheet2.xml']);
    expect(items).toContain('Seat cover');
    expect(items).toContain('Floor mat');
    expect(items.match(/<row /g)).toHaveLength(3); // header + 2 lines
  });

  it('reads in batches without losing or repeating an order at a batch edge', async () => {
    const scope = svc.exportScopeFor(boss);
    const queries = svc.exportQuery(scope, svc.parseExportRange({ from: '2026-11-02', to: '2026-12-02' }));
    const seen = [];
    for await (const rows of svc.exportRowBatches(queries, scope, { batchSize: 2 })) {
      expect(rows.length).toBeLessThanOrEqual(2);
      seen.push(...rows.map((r) => r.id));
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it.each([['admin', () => boss], ['operations', () => ops], ['GTM seller', () => seller]])(
    'the %s export reads its named index — no collection scan, never sorts whole documents in memory',
    async (_label, who) => {
      // A SORT above a FETCH holds whole orders in memory: the expensive case. (A
      // seller's read may sort index keys only — one person's orders, cheap.)
      const sortsDocuments = (node) => {
        if (!node || typeof node !== 'object') return false;
        const below = JSON.stringify(node.inputStage || node.inputStages || {});
        if (node.stage === 'SORT' && below.includes('"FETCH"')) return true;
        return [node.inputStage, ...(node.inputStages || [])].some(sortsDocuments);
      };
      const queries = svc.exportQuery(svc.exportScopeFor(who()), svc.parseExportRange({ from: '2026-11-02', to: '2026-12-02' }));
      for (const { filter, hint } of queries) {
        const winning = (await Order.find(filter).sort({ createdAt: 1 }).hint(hint).explain('queryPlanner')).queryPlanner.winningPlan;
        const plan = JSON.stringify(winning);
        expect(plan).toContain(`"indexName":"${hint}"`);
        expect(plan).not.toContain('COLLSCAN');
        expect(sortsDocuments(winning)).toBe(false);
      }
    },
  );

  it('the paid list merges its two halves by date and lists an order in both halves once', async () => {
    // A GTM order that also entered the team workflow matches both halves.
    await Order.collection.updateOne({ _id: gtmOrder }, { $set: { 'workflow.enteredAt': ist('2026-11-20T10:00:00') } });
    const rows = parseCsv((await exportCsv(ops, { from: '2026-11-02', to: '2026-12-02' })).text);
    expect(rows.filter((r) => r['Order ID'] === refOf(gtmOrder))).toHaveLength(1);
    expect(rows).toHaveLength(4);
    const dates = rows.map((r) => r['Ordered (IST)']);
    expect(dates).toEqual([...dates].sort());
  });

  it('still exports, unhinted, on a cluster where a named index is missing', async () => {
    const scope = svc.exportScopeFor(boss);
    const queries = svc.exportQuery(scope, svc.parseExportRange({ from: '2026-11-02', to: '2026-12-02' }))
      .map((q) => ({ ...q, hint: 'no_such_index' }));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const seen = [];
    for await (const rows of svc.exportRowBatches(queries, scope)) seen.push(...rows);
    expect(seen).toHaveLength(5);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no_such_index missing/));
    warn.mockRestore();
  });
});
