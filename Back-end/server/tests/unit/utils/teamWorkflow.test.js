/**
 * utils/teamWorkflow.js — a line's stage is derived from the team's decision AND what
 * physically happened (parcels, cancellations), with the physical facts winning.
 */

import mongoose from 'mongoose';
import { lineStage, workflowView, initialWorkflow, unshippedQuantity, returnRefundState, cancelRefundState, cancelledLabel, STAGE, STAGE_LABELS, RETURN_REFUND, CANCEL_REFUND } from '../../../utils/teamWorkflow.js';

const oid = () => new mongoose.Types.ObjectId();

function orderWith({ qty = 2, stock = 'pending', shipments = [], cancellations = [], status = 'processing', extra = {} } = {}) {
  const itemId = oid();
  return {
    status,
    items: [{ _id: itemId, name: 'Mat', quantity: qty, price: 100 }],
    shipments,
    cancellations,
    workflow: { enteredAt: new Date(), open: true, lines: [{ itemId, stock, ...extra }], history: [] },
    itemId,
  };
}

describe('lineStage', () => {
  it('follows the stock decision while units are still owed', () => {
    for (const [stock, stage] of [
      ['pending', STAGE.STOCK_CHECK], ['in_stock', STAGE.TO_SHIP],
      ['ordered', STAGE.WITH_SUPPLIER], ['out_of_stock', STAGE.CUSTOMER_DECISION],
    ]) {
      const o = orderWith({ stock });
      expect(lineStage(o, o.workflow.lines[0])).toBe(stage);
    }
  });

  it('puts a refund request with accounts', () => {
    const o = orderWith({ stock: 'out_of_stock', extra: { refundRequestedAt: new Date() } });
    expect(lineStage(o, o.workflow.lines[0])).toBe(STAGE.ACCOUNTS_APPROVAL);
  });

  it('lets what physically happened win over the stock decision', () => {
    const shipped = orderWith({ stock: 'pending' });
    shipped.shipments = [{ status: 'shipped', lines: [{ itemId: shipped.itemId, quantity: 2 }] }];
    expect(lineStage(shipped, shipped.workflow.lines[0])).toBe(STAGE.SHIPPED);

    const delivered = orderWith({ stock: 'out_of_stock' });
    delivered.shipments = [{ status: 'delivered', lines: [{ itemId: delivered.itemId, quantity: 2 }] }];
    expect(lineStage(delivered, delivered.workflow.lines[0])).toBe(STAGE.DELIVERED);

    const cancelled = orderWith({ stock: 'in_stock' });
    cancelled.cancellations = [{ lines: [{ itemId: cancelled.itemId, quantity: 2 }] }];
    expect(lineStage(cancelled, cancelled.workflow.lines[0])).toBe(STAGE.CANCELLED);
  });

  it('keeps a partly shipped line open for the rest', () => {
    const o = orderWith({ qty: 3, stock: 'in_stock' });
    o.shipments = [{ status: 'shipped', lines: [{ itemId: o.itemId, quantity: 1 }] }];
    expect(lineStage(o, o.workflow.lines[0])).toBe(STAGE.TO_SHIP);
    expect(unshippedQuantity(o, o.itemId)).toBe(2);
  });

  it('treats a cancelled remainder as done: 1 shipped + 1 cancelled of 2 is shipped', () => {
    const o = orderWith({ qty: 2, stock: 'in_stock' });
    o.shipments = [{ status: 'shipped', lines: [{ itemId: o.itemId, quantity: 1 }] }];
    o.cancellations = [{ lines: [{ itemId: o.itemId, quantity: 1 }] }];
    expect(lineStage(o, o.workflow.lines[0])).toBe(STAGE.SHIPPED);
  });

  it('returns a lost parcel\'s units to the team', () => {
    const o = orderWith({ stock: 'in_stock' });
    o.shipments = [{ status: 'lost', lines: [{ itemId: o.itemId, quantity: 2 }] }];
    expect(lineStage(o, o.workflow.lines[0])).toBe(STAGE.TO_SHIP);
  });
});

describe('workflowView', () => {
  it('is null for an order that never entered the workflow', () => {
    expect(workflowView({ status: 'processing', items: [] })).toBeNull();
  });

  it('lists the teams with work, including operations for a parcel in transit', () => {
    const o = orderWith({ stock: 'pending' });
    expect(workflowView(o).needs).toEqual(['procurement']);
    o.shipments = [{ _id: oid(), status: 'shipped', lines: [{ itemId: o.itemId, quantity: 2 }] }];
    expect(workflowView(o).needs).toEqual(['operations']);
    o.shipments[0].status = 'delivered';
    const view = workflowView(o);
    expect(view.needs).toEqual([]);
    expect(view.open).toBe(false);
  });

  it('closes a finished order whatever the lines say', () => {
    const cancelled = orderWith({ stock: 'pending', status: 'cancelled' });
    expect(workflowView(cancelled)).toMatchObject({ open: false, needs: [] });
    expect(workflowView(cancelled).lines[0].stage).toBe(STAGE.CANCELLED);

    // Legacy: marked delivered with no parcels.
    const delivered = orderWith({ stock: 'pending', status: 'delivered' });
    expect(workflowView(delivered).lines[0].stage).toBe(STAGE.DELIVERED);
    expect(workflowView(delivered).open).toBe(false);
  });

  it('summarises the most urgent stage, with a count for multi-line orders', () => {
    const o = orderWith({ stock: 'in_stock' });
    o.items.push({ _id: oid(), name: 'Cover', quantity: 1 });
    o.workflow.lines.push({ itemId: o.items[1]._id, stock: 'pending' });
    expect(workflowView(o).summary).toBe('New Order (1 of 2)');
  });
});

describe('returned orders keep their journey (regression: #10B90E07 read "Cancelled / refunded")', () => {
  // Delivered by parcel, then sent back: Order.status 'returned'.
  const returnedOrder = () => {
    const o = orderWith({ stock: 'in_stock', status: 'returned' });
    o.shipments = [{ _id: oid(), status: 'delivered', lines: [{ itemId: o.itemId, quantity: 2 }] }];
    return o;
  };

  it('shows Returned — refund pending, never cancelled, while the refund has not gone out', () => {
    const view = workflowView(returnedOrder(), { returnRefund: RETURN_REFUND.PENDING });
    expect(view.lines[0].stage).toBe(STAGE.RETURNED);
    expect(view.lines[0].stageLabel).toBe('Returned — refund pending');
    expect(view).toMatchObject({ summary: 'Returned — refund pending', summaryStage: STAGE.RETURNED, returnRefund: 'pending', open: false, needs: [] });
    expect(JSON.stringify(view)).not.toMatch(/refunded/i);
  });

  it('shows Returned — refunded once the refund is done', () => {
    const view = workflowView(returnedOrder(), { returnRefund: RETURN_REFUND.REFUNDED });
    expect(view.lines[0].stageLabel).toBe('Returned — refunded');
    expect(view.summary).toBe('Returned — refunded');
  });

  it('says plain "Returned" when the caller does not know the refund state', () => {
    const view = workflowView(returnedOrder());
    expect(view.summary).toBe('Returned');
    expect(view.summaryStage).toBe(STAGE.RETURNED);
  });

  it('keeps a line that was genuinely cancelled as cancelled on a returned order', () => {
    const o = returnedOrder();
    o.items.push({ _id: oid(), name: 'Cover', quantity: 1 });
    o.workflow.lines.push({ itemId: o.items[1]._id, stock: 'pending' });
    o.cancellations = [{ lines: [{ itemId: o.items[1]._id, quantity: 1 }] }];
    const view = workflowView(o, { returnRefund: RETURN_REFUND.PENDING });
    expect(view.lines.map((l) => l.stage)).toEqual([STAGE.RETURNED, STAGE.CANCELLED]);
    expect(view.summaryStage).toBe(STAGE.RETURNED);
  });

  it('leaves cancelled and delivered orders exactly as before', () => {
    const cancelled = orderWith({ stock: 'in_stock', status: 'cancelled' });
    cancelled.shipments = [{ _id: oid(), status: 'delivered', lines: [{ itemId: cancelled.itemId, quantity: 2 }] }];
    expect(workflowView(cancelled, { returnRefund: RETURN_REFUND.REFUNDED })).toMatchObject({
      summary: 'Cancelled', summaryStage: STAGE.CANCELLED, returnRefund: null,
    });
    const delivered = orderWith({ stock: 'in_stock', status: 'delivered' });
    delivered.shipments = [{ _id: oid(), status: 'delivered', lines: [{ itemId: delivered.itemId, quantity: 2 }] }];
    expect(workflowView(delivered)).toMatchObject({ summary: 'Delivered', summaryStage: STAGE.DELIVERED, returnRefund: null });
  });
});

describe('returnRefundState', () => {
  const rr = (status, refundStatus) => ({ status, refund: refundStatus ? { status: refundStatus } : undefined });

  it('is refunded only when every live return\'s refund has completed', () => {
    expect(returnRefundState({}, [rr('refunded', 'completed')])).toBe('refunded');
    expect(returnRefundState({}, [rr('refunded', 'completed'), rr('received', 'pending')])).toBe('pending');
  });

  it('treats an initiated (processing) refund or a payout waiting for the admin as pending', () => {
    expect(returnRefundState({}, [rr('refunded', 'processing')])).toBe('pending');
    expect(returnRefundState({}, [{ status: 'received', refund: { status: 'pending' }, payoutStatus: 'waiting_admin' }])).toBe('pending');
    expect(returnRefundState({}, [rr('received', 'failed')])).toBe('pending');
  });

  it('ignores rejected / withdrawn returns', () => {
    expect(returnRefundState({}, [rr('refunded', 'completed'), rr('rejected'), rr('cancelled')])).toBe('refunded');
  });

  it('reads the order\'s own refund only for a legacy order with no return request', () => {
    // A live return wins over a stale mirror on the order.
    expect(returnRefundState({ refundDetails: { status: 'completed' } }, [rr('received', 'pending')])).toBe('pending');
    expect(returnRefundState({ refundDetails: { status: 'completed' } }, [])).toBe('refunded');
    expect(returnRefundState({ refundDetails: { status: 'pending' } }, [])).toBe('pending');
    expect(returnRefundState({}, [])).toBe('unknown');
  });
});

describe('initialWorkflow', () => {
  it('opens one pending line per order item and records the entry', () => {
    const items = [{ _id: oid() }, { _id: oid() }];
    const wf = initialWorkflow({ items });
    expect(wf.open).toBe(true);
    expect(wf.lines.map((l) => [String(l.itemId), l.stock])).toEqual(items.map((i) => [String(i._id), 'pending']));
    expect(wf.history[0].action).toBe('entered');
  });
});

describe('a cancelled line says "refunded" only when the money has gone back (owner rule, 2026-12-08)', () => {
  // Approved by Accounts → the line is cancelled at once; the refund is a separate fact.
  const cancelledWith = (refund, { paymentStatus = 'paid', status = 'processing' } = {}) => {
    const o = orderWith({ stock: 'out_of_stock', status });
    o.paymentStatus = paymentStatus;
    o.cancellations = [{ lines: [{ itemId: o.itemId, quantity: 2 }], refund }];
    return o;
  };

  it.each([
    ['pending', 'Cancelled — refund not sent yet'],
    ['failed', 'Cancelled — refund failed'],
    ['processing', 'Cancelled — refund on its way'],
  ])('refund %s → "%s", and the word refunded appears nowhere', (refundStatus, label) => {
    for (const status of ['processing', 'cancelled']) {
      const view = workflowView(cancelledWith({ status: refundStatus, productValuePaise: 2429000 }, { status }));
      expect(view.lines[0]).toMatchObject({ stage: STAGE.CANCELLED, stageLabel: label });
      expect(view.summary).toBe(label);
      expect(JSON.stringify(view)).not.toMatch(/refunded/i);
    }
  });

  it('refund completed → "Cancelled — refunded" (even though paymentStatus is still "paid")', () => {
    const view = workflowView(cancelledWith({ status: 'completed', razorpayRefundId: 'rfnd_x' }, { status: 'cancelled' }));
    expect(view.lines[0].stageLabel).toBe('Cancelled — refunded');
    expect(view.summary).toBe('Cancelled — refunded');
  });

  it('nothing was owed (unpaid order) → plain "Cancelled"', () => {
    const view = workflowView(cancelledWith({ status: 'not_applicable' }, { paymentStatus: 'pending', status: 'cancelled' }));
    expect(view.lines[0].stageLabel).toBe('Cancelled');
    // …and a paid order whose record says nothing is owed is not turned into "pending".
    expect(cancelRefundState(cancelledWith({ status: 'not_applicable' }))).toBe(CANCEL_REFUND.NONE);
  });

  it('the order pill shows the least-settled refund of its cancelled lines', () => {
    const o = cancelledWith({ status: 'completed' }, { status: 'cancelled' });
    const second = oid();
    o.items.push({ _id: second, name: 'Cover', quantity: 1 });
    o.workflow.lines.push({ itemId: second, stock: 'out_of_stock' });
    o.cancellations.push({ lines: [{ itemId: second, quantity: 1 }], refund: { status: 'failed' } });
    const view = workflowView(o);
    expect(view.lines.map((l) => l.stageLabel)).toEqual(['Cancelled — refunded', 'Cancelled — refund failed']);
    expect(view.summary).toBe('Cancelled — refund failed');
  });

  it('a whole-order cancel (no per-line records) reads the order-level refund', () => {
    const whole = (over) => ({ ...orderWith({ status: 'cancelled' }), ...over });
    expect(cancelRefundState(whole({ paymentStatus: 'refunded' }))).toBe(CANCEL_REFUND.REFUNDED);
    expect(cancelRefundState(whole({ paymentStatus: 'paid' }))).toBe(CANCEL_REFUND.PENDING);
    expect(cancelRefundState(whole({ paymentStatus: 'paid', refundDetails: { requestedAt: new Date(), status: 'failed' } }))).toBe(CANCEL_REFUND.FAILED);
    expect(cancelRefundState(whole({ paymentStatus: 'paid', refundDetails: { requestedAt: new Date(), status: 'completed' } }))).toBe(CANCEL_REFUND.REFUNDED);
    // A legacy phantom status (no requestedAt) is not a refund record.
    expect(cancelRefundState(whole({ paymentStatus: 'pending', refundDetails: { status: 'completed' } }))).toBe(CANCEL_REFUND.NONE);
    expect(cancelRefundState(whole({ paymentStatus: 'pending' }))).toBe(CANCEL_REFUND.NONE);
  });

  it('the fallback labels never claim a refund', () => {
    expect(STAGE_LABELS[STAGE.CANCELLED]).toBe('Cancelled');
    expect(cancelledLabel(undefined)).toBe('Cancelled');
  });
});
