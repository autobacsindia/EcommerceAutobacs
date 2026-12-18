/**
 * Several bank transfers paying one order (services/bankTransferService.js
 * cleanPayments / paymentRows). The rows add up to the order total to the paisa;
 * every UTR pays one thing — across transfers (enforced by a unique index on
 * payments.referenceKey) and never twice in one entry; transfers recorded before
 * rows existed still count and still show.
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const rz = { cancelled: [], failCancel: false, afterPaid: [], created: [] };
jest.unstable_mockModule('../services/razorpayService.js', () => ({
  default: {
    createPaymentLink: async () => {
      const id = `plink_new_${rz.created.length + 1}`;
      rz.created.push(id);
      return { id, shortUrl: `https://rzp.io/i/${id}` };
    },
    cancelPaymentLink: async (id) => {
      if (rz.failCancel) throw new Error('Failed to cancel payment link: paid');
      rz.cancelled.push(id);
      return { id, status: 'cancelled' };
    },
    fetchPaymentLinkStatus: async () => ({ status: 'paid' }),
    _afterOrderPaid: (orderId) => { rz.afterPaid.push(String(orderId)); },
  },
}));

const stored = new Map();
const storageMock = {
  resourceTypeFor: (t) => (String(t).startsWith('image/') ? 'image' : 'raw'),
  putPrivateAsset: async ({ buffer, folder, basename }) => {
    const publicId = `${folder}/${basename}`;
    stored.set(publicId, buffer);
    return { publicId, provider: 'r2', bytes: buffer.length, url: '' };
  },
  deletePrivateAsset: async ({ publicId }) => { stored.delete(publicId); return true; },
  readPrivateAsset: async (ref) => stored.get(ref.publicId),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: BankTransfer } = await import('../models/BankTransfer.js');
const { default: ChatMessage } = await import('../models/ChatMessage.js');
const bt = await import('../services/bankTransferService.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 1)]);
const shot = (buffer = JPEG, name = 'transfer.jpg', mimetype = 'image/jpeg') => ({ buffer, originalname: name, mimetype });

let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({ name: name || `${role} ${n}`, email: `pp${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role, ...(staff && { staff: { active: true, isHead: false, ...staff } }) });
};
const DAY = 24 * 60 * 60 * 1000;
const isoDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

async function salesOrder(seller, total = 185000) {
  return Order.create({
    user: new mongoose.Types.ObjectId(), source: 'offline', salesUser: seller._id,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Roof tent', price: total, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9812345678', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: total, totalAmount: total, status: 'awaiting_payment', paymentStatus: 'pending',
  });
}

// The owner's example: ₹1,85,000 paid as ₹1,00,000 by NEFT, then ₹85,000 by UPI two days later.
const TWO = () => [
  { reference: 'NEFTA1000001', amount: 100000, paidOn: isoDay(-3) },
  { reference: 'UPIB8500002', amount: 85000, paidOn: isoDay(-1) },
];
const record = (who, order, payments, extra = {}) => bt.recordBankTransfer(who, order._id, { amount: order.totalAmount, payments: JSON.stringify(payments), note: 'two transfers', ...extra }, [shot()], req);

let admin, accounts, lead;
beforeAll(async () => { await BankTransfer.init(); });
beforeEach(async () => {
  rz.cancelled.length = 0; rz.afterPaid.length = 0; rz.created.length = 0; rz.failCancel = false;
  stored.clear();
  admin = await person('admin', null, 'Owner');
  accounts = await person('staff', { team: 'accounts' }, 'Anu');
  lead = await person('staff', { team: 'sales' }, 'Sam');
});

describe('one order paid in several bank transfers', () => {
  it('records both payments as one entry; accounts confirms once and the order is paid', async () => {
    const order = await salesOrder(lead);
    const t = await record(lead, order, TWO());

    expect(t).toMatchObject({ status: 'pending', amount: 185000, reference: 'NEFTA1000001, UPIB8500002' });
    expect(t.payments.map((p) => [p.reference, p.amount])).toEqual([['NEFTA1000001', 100000], ['UPIB8500002', 85000]]);
    // The order counts as paid on the day the last piece arrived.
    expect(new Date(t.paidOn).toISOString().slice(0, 10)).toBe(isoDay(-1));
    const chat = await ChatMessage.findOne({ kind: 'system', text: /2 payments/ }).lean();
    expect(chat.text).toMatch(/NEFTA1000001 ₹1,00,000.*\+ UPIB8500002 ₹85,000/);
    expect((await Order.findById(order._id).lean()).paymentStatus).toBe('pending');

    await bt.confirmBankTransfer(accounts, t.id, req);
    const paid = await Order.findById(order._id).lean();
    expect(paid).toMatchObject({ status: 'processing', paymentStatus: 'paid' });
    expect(paid.offlinePayment).toMatchObject({ reference: 'NEFTA1000001, UPIB8500002', amount: 185000 });
    expect(paid.offlinePayment.paidOn.toISOString().slice(0, 10)).toBe(isoDay(-1));
    expect(paid.paymentVerification).toMatchObject({ source: 'bank_transfer', reference: 'NEFTA1000001, UPIB8500002' });
    expect(rz.afterPaid).toEqual([String(order._id)]);
  });

  it('three pieces in paise add up exactly', async () => {
    const order = await salesOrder(lead, 1000.5);
    const t = await record(lead, order, [
      { reference: 'UTRP0000001', amount: 333.17, paidOn: isoDay(0) },
      { reference: 'UTRP0000002', amount: 333.17, paidOn: isoDay(0) },
      { reference: 'UTRP0000003', amount: 334.16, paidOn: isoDay(0) },
    ]);
    expect(t.payments).toHaveLength(3);
  });

  it('refuses rows that do not add up to the order total, and records nothing', async () => {
    const order = await salesOrder(lead);
    const short = TWO(); short[1].amount = 80000;
    await expect(record(lead, order, short)).rejects.toThrow('₹5,000 short');
    const over = TWO(); over[1].amount = 90000;
    await expect(record(lead, order, over)).rejects.toThrow('₹5,000 more than');
    expect(await BankTransfer.countDocuments()).toBe(0);
    expect((await Order.findById(order._id).lean()).bankTransferPendingAt).toBeFalsy();
  });

  it('checks every row: UTR, amount, date; at most 5; the same UTR not twice', async () => {
    const order = await salesOrder(lead);
    const bad = (i, patch) => { const rows = TWO(); Object.assign(rows[i], patch); return rows; };
    await expect(record(lead, order, bad(1, { reference: 'x' }))).rejects.toThrow(/^Payment 2: Enter the UTR/);
    await expect(record(lead, order, bad(0, { amount: 0 }))).rejects.toThrow(/^Payment 1: Enter the amount/);
    await expect(record(lead, order, bad(0, { amount: 100000.555 }))).rejects.toThrow(/2 decimals/);
    await expect(record(lead, order, bad(1, { paidOn: isoDay(5) }))).rejects.toThrow(/Payment 2: .*future/);
    await expect(record(lead, order, bad(1, { reference: 'nefta-1000001' }))).rejects.toThrow('typed twice');
    const six = Array.from({ length: 6 }, (_, i) => ({ reference: `UTRSIX00000${i}`, amount: 185000 / 6, paidOn: isoDay(0) }));
    await expect(record(lead, order, six)).rejects.toThrow('At most 5');
    await expect(record(lead, order, [])).rejects.toThrow('Add the payment');
    await expect(bt.recordBankTransfer(lead, order._id, { payments: '{not json' }, [shot()], req)).rejects.toThrow('Add the payment');
    expect(await BankTransfer.countDocuments()).toBe(0);
  });

  it('one UTR pays one thing: a piece already used anywhere is refused — even an older single-UTR record', async () => {
    const a = await salesOrder(lead);
    await record(lead, a, TWO());
    const b = await salesOrder(lead, 85000);
    // UPIB8500002 is the SECOND piece of order A's transfer.
    await expect(bt.recordBankTransfer(lead, b._id, { amount: 85000, reference: 'upib 8500002', paidOn: isoDay(0) }, [shot()], req))
      .rejects.toThrow(`This UTR is already recorded on order`);

    // A transfer recorded before rows existed (no `payments`).
    const c = await salesOrder(lead, 50000);
    const oldUtr = 'OLDUTR123456';
    await BankTransfer.collection.insertOne({
      order: c._id, orderNumber: 'OLD1', amount: 50000, reference: oldUtr, referenceKey: oldUtr,
      paidOn: new Date(), status: 'confirmed', active: true, files: [], history: [], createdAt: new Date(), updatedAt: new Date(),
    });
    const d = await salesOrder(lead);
    const rows = TWO(); rows[0].reference = 'FRESH0000001'; rows[1].reference = 'OLDUTR123456';
    await expect(record(lead, d, rows)).rejects.toThrow('UTR OLDUTR123456 is already recorded on order OLD1');
  });

  it('two people at once sharing one piece: the database lets only one through', async () => {
    const a = await salesOrder(lead);
    const b = await salesOrder(lead);
    const rowsB = [{ reference: 'OTHER000001', amount: 100000, paidOn: isoDay(-2) }, TWO()[1]];
    const results = await Promise.allSettled([record(lead, a, TWO()), record(admin, b, rowsB)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(String(results.find((r) => r.status === 'rejected').reason.message)).toMatch(/UTR/);
    expect(await BankTransfer.countDocuments({ 'payments.referenceKey': 'UPIB8500002', active: true })).toBe(1);
  });

  it('a rejected entry frees all its UTRs', async () => {
    const a = await salesOrder(lead);
    const t = await record(lead, a, TWO());
    await bt.rejectBankTransfer(accounts, t.id, { note: 'second credit not in the bank' }, req);
    const again = await record(lead, a, TWO());
    expect(again.status).toBe('pending');
  });

  it('the older single-UTR form still works and is stored as one row', async () => {
    const order = await salesOrder(lead, 52000);
    const t = await bt.recordBankTransfer(lead, order._id, { amount: 52000, reference: 'HDFC12345678', paidOn: isoDay(0) }, [shot()], req);
    expect(t.payments).toEqual([expect.objectContaining({ reference: 'HDFC12345678', amount: 52000 })]);
    expect((await BankTransfer.findById(t.id).lean()).payments).toHaveLength(1);
  });

  it('an older transfer without rows shows its one UTR as one payment', () => {
    const shaped = bt.shape({ _id: new mongoose.Types.ObjectId(), reference: 'OLD1', referenceKey: 'OLD1', amount: 500, paidOn: new Date('2026-11-01'), status: 'confirmed' }, accounts);
    expect(shaped.payments).toEqual([{ reference: 'OLD1', amount: 500, paidOn: new Date('2026-11-01') }]);
  });
});

describe('correcting the payments', () => {
  it('the recorder splits it differently and fixes a UTR; the history says what changed', async () => {
    const order = await salesOrder(lead);
    const t = await record(lead, order, TWO());
    const rows = [{ reference: 'NEFTA1000001', amount: 90000, paidOn: isoDay(-3) }, { reference: 'UPIB8500099', amount: 95000, paidOn: isoDay(-1) }];
    const fixed = await bt.editBankTransfer(lead, t.id, { payments: rows }, req);
    expect(fixed.payments.map((p) => [p.reference, p.amount])).toEqual([['NEFTA1000001', 90000], ['UPIB8500099', 95000]]);
    expect(fixed.reference).toBe('NEFTA1000001, UPIB8500099');
    const saved = await BankTransfer.findById(t.id).lean();
    expect(saved.history.at(-1).note).toMatch(/payments NEFTA1000001 ₹1,00,000.* → NEFTA1000001 ₹90,000/);
    // The freed UTR can now be used elsewhere.
    const other = await salesOrder(lead, 85000);
    await expect(bt.recordBankTransfer(lead, other._id, { amount: 85000, reference: 'UPIB8500002', paidOn: isoDay(0) }, [shot()], req)).resolves.toBeTruthy();
  });

  it('refuses a split that does not add up, or a UTR used on another order', async () => {
    const a = await salesOrder(lead);
    const t = await record(lead, a, TWO());
    const b = await salesOrder(lead, 52000);
    await bt.recordBankTransfer(lead, b._id, { amount: 52000, reference: 'TAKEN1234567', paidOn: isoDay(0) }, [shot()], req);
    const rows = TWO(); rows[0].amount = 1;
    await expect(bt.editBankTransfer(lead, t.id, { payments: rows }, req)).rejects.toThrow('short');
    const taken = TWO(); taken[1].reference = 'TAKEN1234567';
    await expect(bt.editBankTransfer(lead, t.id, { payments: taken }, req)).rejects.toThrow('UTR TAKEN1234567 is already recorded');
  });

  it('an older app sending one UTR: refused on a several-payment entry, unless it only changes the note', async () => {
    const order = await salesOrder(lead);
    const t = await record(lead, order, TWO());
    await expect(bt.editBankTransfer(lead, t.id, { reference: 'NEWONE123456', paidOn: isoDay(-1) }, req)).rejects.toThrow('several payments');
    const noted = await bt.editBankTransfer(lead, t.id, { reference: t.reference, paidOn: isoDay(-1), note: 'customer called' }, req);
    expect(noted).toMatchObject({ note: 'customer called' });
    expect(noted.payments).toHaveLength(2);
  });

  it('accounts corrects a confirmed one: the order\'s copy follows; an old date may stay', async () => {
    const order = await salesOrder(lead);
    const t = await record(lead, order, TWO());
    await bt.confirmBankTransfer(accounts, t.id, req);
    // The first piece is now "older than 90 days" — keeping it is still allowed.
    await BankTransfer.updateOne({ _id: t.id }, { $set: { 'payments.0.paidOn': new Date(Date.now() - 120 * DAY) } });
    const old = (await BankTransfer.findById(t.id).lean()).payments[0].paidOn.toISOString().slice(0, 10);
    const rows = [{ reference: 'NEFTA1000001', amount: 100000, paidOn: old }, { reference: 'UPIB8500003', amount: 85000, paidOn: isoDay(-1) }];
    await bt.editBankTransfer(accounts, t.id, { payments: rows, reason: 'typo in the second UTR' }, req);
    const paid = await Order.findById(order._id).lean();
    expect(paid.offlinePayment.reference).toBe('NEFTA1000001, UPIB8500003');
    expect(paid.paymentVerification.reference).toBe('NEFTA1000001, UPIB8500003');
    expect(paid.paymentStatus).toBe('paid');
  });
});
