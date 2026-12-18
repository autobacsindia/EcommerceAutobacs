/**
 * "Transfer to another order" (services/orderTransferService.js).
 * Razorpay and the queue are doubles; Mongo (with transactions), the order status
 * machine, the refund maths and the payment-part service are real.
 *
 * What must hold:
 *   - no money made or lost: A's refund due falls by exactly what B gains
 *   - a double click / retry with the same form key is ONE transfer
 *   - two different transfers racing for the same money: at most the due moves
 *   - over-transfer (more than A owes, more than B has to pay) is refused, not trimmed
 *   - same order, a different customer, a paid or cancelled target: refused
 *   - B covered in full is paid at once; a part transfer leaves a balance only on a
 *     GTM order, whose payment parts then ask for exactly that balance
 *   - a moved rupee can never be refunded: the refund ceiling falls with it
 *   - undo puts back exactly what was taken, and only while B is unpaid
 *   - an order holding moved money cannot be cancelled until the move is undone
 *   - admin only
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

const rz = { afterPaid: [], created: [], refunds: [] };
jest.unstable_mockModule('../services/razorpayService.js', () => ({
  default: {
    createPaymentLink: async (order, c, { part } = {}) => {
      const id = `plink_${rz.created.length + 1}`;
      rz.created.push({ id, amount: part?.amount });
      return { id, shortUrl: `https://rzp.io/i/${id}` };
    },
    cancelPaymentLink: async (id) => ({ id, status: 'cancelled' }),
    refundPayment: async (...a) => { rz.refunds.push(a); throw new Error('no refunds in this test'); },
    _afterOrderPaid: (orderId) => { rz.afterPaid.push(String(orderId)); },
  },
}));

const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const svc = await import('../services/orderTransferService.js');
const payments = await import('../services/salesPaymentService.js');
const { remainingRefundable } = await import('../services/refundMathService.js');
const { refundableValuePaise, transfersInPaise } = await import('../utils/orderTransfer.js');
const { default: orderStatusService } = await import('../services/orderStatusService.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({
    name: name || `${role} ${n}`, email: `t${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
};
const addr = { fullName: 'Lal', phone: '8837056991', addressLine1: 'N-26', city: 'Aizawl', state: 'Mizoram', postalCode: '796017' };
const itemOf = (price, name = 'Part') => ({ product: new mongoose.Types.ObjectId(), name, price, quantity: 1 });

/** Order A: paid ₹total offline, cancelled, one cancellation owing `due`. */
async function paidCancelled(user, { total = 185000, due = total, cancellations, items } = {}) {
  const item = itemOf(total);
  item._id = new mongoose.Types.ObjectId();
  return Order.create({
    user: user._id, source: 'offline', items: items || [item], shippingAddress: addr,
    subtotal: total, totalAmount: total, status: 'cancelled', paymentStatus: 'paid',
    cancellations: cancellations || [{
      sequence: 1, lines: [{ itemId: item._id, quantity: 1 }], reason: 'Duplicate order', cancelledAt: new Date(),
      refund: { productValuePaise: Math.round(due * 100), status: 'pending' },
    }],
  });
}

/** Order B: unpaid. `seller` set = a GTM order whose balance is asked for in payment parts. */
const unpaid = (user, { total = 250000, seller = null, ...over } = {}) => Order.create({
  user: user._id, source: 'offline', items: [itemOf(total, 'Costlier part')], shippingAddress: addr,
  subtotal: total, totalAmount: total, status: 'awaiting_payment', paymentStatus: 'pending',
  ...(seller && { salesUser: seller._id }), ...over,
});

let key = 0;
const form = (b, over = {}) => ({ targetOrderId: String(b._id), reason: 'Customer wants a costlier product', clientKey: `form-key-${++key}-xyz`, ...over });
const fresh = (o) => Order.findById(o._id).lean();
const owedPaise = (o) => (o.cancellations || []).filter((c) => ['pending', 'failed'].includes(c.refund.status))
  .reduce((s, c) => s + refundableValuePaise(c), 0);

let admin, seller, customer, other;
beforeEach(async () => {
  rz.afterPaid.length = 0; rz.created.length = 0; rz.refunds.length = 0;
  admin = await person('admin', null, 'Owner');
  seller = await person('staff', { team: 'sales' }, 'Sam');
  customer = await person('customer', null, 'Lal');
  other = await person('customer', null, 'Someone else');
});

describe('moving the money', () => {
  test('₹1,85,000 to a ₹2,50,000 GTM order: A owes ₹0, B has ₹65,000 to pay, nothing refunded', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    const res = await svc.transferToOrder(admin, String(a._id), form(b), req);
    expect(res.transfer.amount).toBe(185000);
    expect(res.targetPaid).toBe(false);

    const A = await fresh(a); const B = await fresh(b);
    expect(owedPaise(A)).toBe(0);
    expect(A.cancellations[0].refund.status).toBe('not_applicable');
    expect(A.cancellations[0].refund.transferredPaise).toBe(18500000);
    expect(remainingRefundable(A).remainingRupees).toBe(0); // a moved rupee can never be refunded
    expect(transfersInPaise(B)).toBe(18500000);
    expect(B.paymentStatus).toBe('pending');
    expect(A.statusHistory.at(-1).reason).toBe('money_transferred_out');
    expect(B.statusHistory.at(-1).reason).toBe('money_transferred_in');
    expect(rz.refunds).toHaveLength(0);

    // GTM asks for the balance only.
    expect(payments.paymentSummary(B).amountToRequest).toBe(65000);
    await expect(payments.requestPayment(seller, String(b._id), [250000], req)).rejects.toThrow(/65,000/);
    const sum = await payments.requestPayment(seller, String(b._id), [65000], req);
    expect(sum.amountToRequest).toBe(0);
    expect(rz.created.map((l) => l.amount)).toEqual([65000]);
  });

  test('B costs less (₹1,50,000, not a GTM order): ₹1,50,000 moves, B is paid, ₹35,000 stays refund due', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { total: 150000 });
    const res = await svc.transferToOrder(admin, String(a._id), form(b), req);
    expect(res.transfer.amount).toBe(150000);
    expect(res.targetPaid).toBe(true);
    expect(rz.afterPaid).toEqual([String(b._id)]);

    const A = await fresh(a); const B = await fresh(b);
    expect(B.paymentStatus).toBe('paid');
    expect(B.status).toBe('processing');
    expect(owedPaise(A)).toBe(3500000);
    expect(A.cancellations[0].refund.status).toBe('pending');
    expect(remainingRefundable(A).remainingRupees).toBe(35000);
  });

  test('a part amount: ₹1,00,000 of ₹1,85,000 moves; ₹85,000 stays refund due', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    await svc.transferToOrder(admin, String(a._id), form(b, { amount: 100000 }), req);
    const A = await fresh(a);
    expect(owedPaise(A)).toBe(8500000);
    expect(payments.paymentSummary(await fresh(b)).amountToRequest).toBe(150000);
  });

  test('money is spread over several owed cancellations, oldest first', async () => {
    const id1 = new mongoose.Types.ObjectId(); const id2 = new mongoose.Types.ObjectId();
    const a = await paidCancelled(customer, {
      total: 100000,
      items: [{ ...itemOf(60000), _id: id1 }, { ...itemOf(40000), _id: id2 }],
      cancellations: [
        { sequence: 2, lines: [{ itemId: id2, quantity: 1 }], refund: { productValuePaise: 4000000, status: 'failed' } },
        { sequence: 1, lines: [{ itemId: id1, quantity: 1 }], refund: { productValuePaise: 6000000, status: 'pending' } },
      ],
    });
    const b = await unpaid(customer, { seller });
    await svc.transferToOrder(admin, String(a._id), form(b, { amount: 70000 }), req);
    const A = await fresh(a);
    const bySeq = Object.fromEntries(A.cancellations.map((c) => [c.sequence, c.refund]));
    expect(bySeq[1]).toMatchObject({ transferredPaise: 6000000, status: 'not_applicable' });
    expect(bySeq[2]).toMatchObject({ transferredPaise: 1000000, status: 'failed' });
    expect(owedPaise(A)).toBe(3000000);
  });
});

describe('one transfer per click', () => {
  test('the same form key twice (double click / retry) is one transfer', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    const body = form(b, { amount: 50000 });
    const [r1, r2] = await Promise.all([
      svc.transferToOrder(admin, String(a._id), body, req),
      svc.transferToOrder(admin, String(a._id), body, req).catch((e) => e),
    ]);
    const r3 = await svc.transferToOrder(admin, String(a._id), body, req);
    expect(r3.alreadyDone).toBe(true);
    expect([r1, r2].filter((r) => r && r.alreadyDone === false)).toHaveLength(1);
    const A = await fresh(a); const B = await fresh(b);
    expect(A.transfersOut).toHaveLength(1);
    expect(B.transfersIn).toHaveLength(1);
    expect(owedPaise(A)).toBe(13500000);
  });

  test('two different transfers racing for all the money: only what is owed ever moves', async () => {
    const a = await paidCancelled(customer);
    const b1 = await unpaid(customer, { seller });
    const b2 = await unpaid(customer, { seller });
    const out = await Promise.allSettled([
      svc.transferToOrder(admin, String(a._id), form(b1, { amount: 185000 }), req),
      svc.transferToOrder(admin, String(a._id), form(b2, { amount: 185000 }), req),
    ]);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const moved = transfersInPaise(await fresh(b1)) + transfersInPaise(await fresh(b2));
    expect(moved).toBe(18500000);
    expect(owedPaise(await fresh(a))).toBe(0);
  });
});

describe('refused', () => {
  test('more than A owes, or more than B has to pay', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller, total: 300000 });
    await expect(svc.transferToOrder(admin, String(a._id), form(b, { amount: 185000.01 }), req)).rejects.toThrow(/still to refund/);
    const small = await unpaid(customer, { seller, total: 100000 });
    await expect(svc.transferToOrder(admin, String(a._id), form(small, { amount: 120000 }), req)).rejects.toThrow(/still has to pay/);
    expect(owedPaise(await fresh(a))).toBe(18500000);
  });

  test('the same order, another customer, a paid or a cancelled order', async () => {
    const a = await paidCancelled(customer);
    await expect(svc.transferToOrder(admin, String(a._id), form(a), req)).rejects.toThrow(/same order/);
    const theirs = await unpaid(other, { seller });
    await expect(svc.transferToOrder(admin, String(a._id), form(theirs), req)).rejects.toThrow(/different customer/);
    const paid = await unpaid(customer, { seller, status: 'processing', paymentStatus: 'paid' });
    await expect(svc.transferToOrder(admin, String(a._id), form(paid), req)).rejects.toThrow(/already paid, cancelled/);
    const gone = await unpaid(customer, { seller, status: 'cancelled', paymentStatus: 'cancelled' });
    await expect(svc.transferToOrder(admin, String(a._id), form(gone), req)).rejects.toThrow(/already paid, cancelled/);
    const live = await unpaid(customer, { paymentLinkId: 'plink_x', paymentLinkExpiresAt: new Date(Date.now() + 3600e3) });
    await expect(svc.transferToOrder(admin, String(a._id), form(live), req)).rejects.toThrow(/live payment link/);
    expect((await fresh(a)).transfersOut).toBeUndefined();
  });

  test('a balance that could not be asked for (not a GTM order) is refused', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer); // no seller
    await expect(svc.transferToOrder(admin, String(a._id), form(b), req)).rejects.toThrow(/no way to ask for it/);
  });

  test('an unpaid A, or nothing owed', async () => {
    const a = await paidCancelled(customer);
    await Order.updateOne({ _id: a._id }, { paymentStatus: 'pending' });
    const b = await unpaid(customer, { seller });
    await expect(svc.transferToOrder(admin, String(a._id), form(b), req)).rejects.toThrow(/not paid/);
    const done = await paidCancelled(customer);
    await Order.updateOne({ _id: done._id }, { 'cancellations.0.refund.status': 'completed', 'cancellations.0.refund.amountPaise': 18500000 });
    await expect(svc.transferToOrder(admin, String(done._id), form(b), req)).rejects.toThrow(/Nothing is left/);
  });

  test('admin only; bad input', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    await expect(svc.transferToOrder(seller, String(a._id), form(b), req)).rejects.toThrow(/Only the admin/);
    await expect(svc.transferToOrder(admin, String(a._id), form(b, { reason: '' }), req)).rejects.toThrow(/reason/);
    await expect(svc.transferToOrder(admin, String(a._id), form(b, { clientKey: 'x' }), req)).rejects.toThrow(/form key/);
    await expect(svc.transferToOrder(admin, String(a._id), form(b, { amount: -5 }), req)).rejects.toThrow(/more than ₹0/);
  });
});

describe('order B after the move', () => {
  test('cannot be cancelled while it holds moved money', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    await svc.transferToOrder(admin, String(a._id), form(b), req);
    const r = await orderStatusService.updateOrderStatus(String(b._id), 'cancelled', { userId: admin._id, isAdmin: true });
    expect(r.success).toBe(false);
    expect(r.blocked).toBe('money_transferred_in');
    expect((await fresh(b)).status).toBe('awaiting_payment');
  });

  test('the options list shows only this customer\'s unpaid orders, with what each can take', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    await unpaid(other, { seller });
    await unpaid(customer, { seller, status: 'processing', paymentStatus: 'paid' });
    const opt = await svc.transferOptions(admin, String(a._id));
    expect(opt.movable).toBe(185000);
    expect(opt.targets.map((t) => t.id)).toEqual([String(b._id)]);
    expect(opt.targets[0]).toMatchObject({ room: 250000, problem: '', fullOnly: false });
  });
});

describe('undo', () => {
  test('puts back exactly what was taken, on both orders', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    const res = await svc.transferToOrder(admin, String(a._id), form(b), req);
    const u = await svc.undoTransfer(admin, String(b._id), res.transfer.transferId, { reason: 'Wrong order' }, req);
    expect(u.amount).toBe(185000);
    const A = await fresh(a); const B = await fresh(b);
    expect(A.cancellations[0].refund).toMatchObject({ status: 'pending', transferredPaise: 0 });
    expect(owedPaise(A)).toBe(18500000);
    expect(transfersInPaise(B)).toBe(0);
    expect(B.transfersIn[0].status).toBe('undone');
    // twice = no-op
    expect((await svc.undoTransfer(admin, String(a._id), res.transfer.transferId, { reason: 'again' }, req)).alreadyDone).toBe(true);
    // and the money can be moved again
    await svc.transferToOrder(admin, String(a._id), form(b, { amount: 1000 }), req);
    expect(owedPaise(await fresh(a))).toBe(18400000);
  });

  test('refused once B is paid', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { total: 150000 });
    const res = await svc.transferToOrder(admin, String(a._id), form(b), req);
    await expect(svc.undoTransfer(admin, String(a._id), res.transfer.transferId, { reason: 'oops' }, req)).rejects.toThrow(/already paid/);
  });

  test('refused when the rest of A was refunded meanwhile', async () => {
    const a = await paidCancelled(customer);
    const b = await unpaid(customer, { seller });
    const res = await svc.transferToOrder(admin, String(a._id), form(b, { amount: 100000 }), req);
    await Order.updateOne({ _id: a._id }, { 'cancellations.0.refund.status': 'completed', 'cancellations.0.refund.amountPaise': 8500000 });
    await expect(svc.undoTransfer(admin, String(a._id), res.transfer.transferId, { reason: 'oops' }, req)).rejects.toThrow(/settled after the transfer/);
  });
});
