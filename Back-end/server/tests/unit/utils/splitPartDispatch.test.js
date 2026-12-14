/**
 * Dispatch per supplier part — the pure rules.
 *
 * An item bought from two suppliers (Part 1 "Item" from RK NEW POPULAR, Part 2
 * "Comfort Shackles" from India Motor Stores) leaves in two parcels, one per
 * supplier, each with its own courier and AWB. What must hold:
 *   - one part's parcel is NOT the item: the item (and the order) is shipped /
 *     delivered only once every active part has gone / arrived
 *   - a part cannot be shipped twice; a whole-item parcel cannot follow part parcels
 *   - readers without the workflow (customer pages, emails) still never count one
 *     part as the whole item (partCount snapshot)
 *   - items never split, and old orders whose split item went as ONE parcel, read
 *     exactly as before
 *   - the shipped email names the part and says the rest is still to come
 */
import mongoose from 'mongoose';
import {
  SHIPMENT_STATUS, remainingToShip, shippedQuantityByItem, deliveredQuantityByItem, isFullyShipped,
  isFullyDelivered, rollUpStatus, validateProposedShipment, deliveredAtForItem, remainingForPart, fulfilmentSummary,
} from '../../../utils/orderFulfilment.js';
import { workflowView, STAGE } from '../../../utils/teamWorkflow.js';
import { orderStatusEmail } from '../../../utils/emailTemplates.js';

const id = () => new mongoose.Types.ObjectId();
const itemId = id();
const otherId = id();
const p1 = id();
const p2 = id();
const now = new Date('2026-12-12T10:00:00Z');

const part = (_id, supplierName, what, extra = {}) => ({ _id, supplierName, what, status: 'active', orderedAt: now, ...extra });

const order = ({ shipments = [], parts = [part(p1, 'RK NEW POPULAR', 'Item'), part(p2, 'India Motor Stores', 'Comfort Shackles')], workflow = true, items } = {}) => ({
  _id: id(),
  status: 'processing',
  paymentStatus: 'paid',
  shippingAddress: { fullName: 'Asha K' },
  items: items || [{ _id: itemId, name: 'Profender Thunder Series Suspension Kit', quantity: 1, price: 220918 }],
  cancellations: [],
  shipments,
  ...(workflow ? { workflow: { enteredAt: now, lines: [{ itemId, stock: 'in_stock', parts }] } } : {}),
});

const partParcel = (seq, partId, partNo, status = SHIPMENT_STATUS.SHIPPED, extra = {}) => ({
  _id: id(), sequence: seq, status,
  lines: [{ itemId, quantity: 1, partId, partNo, partCount: 2, partWhat: partNo === 1 ? 'Item' : 'Comfort Shackles' }],
  trackingNumber: partNo === 1 ? 'D123' : '456', carrier: { name: partNo === 1 ? 'DTDC' : 'Delhivery' },
  ...(status === SHIPMENT_STATUS.DELIVERED ? { deliveredAt: new Date(`2026-12-1${3 + partNo}T10:00:00Z`) } : {}),
  ...extra,
});

describe('one part of two shipped', () => {
  const o = order({ shipments: [partParcel(1, p1, 1)] });

  it('is not the item: still owed, not fully shipped, labelled "1 of 2 parts shipped"', () => {
    expect(shippedQuantityByItem(o).get(String(itemId))).toBe(0);
    expect(remainingToShip(o)).toEqual([expect.objectContaining({ itemId: String(itemId), quantity: 1 })]);
    expect(isFullyShipped(o)).toBe(false);
    expect(remainingForPart(o, itemId, p1)).toBe(0);
    expect(remainingForPart(o, itemId, p2)).toBe(1);
    // The order is shipped (a parcel is moving) — the item is not.
    expect(rollUpStatus(o)).toBe('shipped');
    const line = workflowView(o).lines[0];
    expect(line).toMatchObject({ stage: STAGE.WITH_SUPPLIER, stageLabel: 'Ordered From Supplier (1 of 2 parts shipped)', shipByPart: true });
    expect(line.supplierParts.map((p) => [p.partNo, p.parcel?.trackingNumber ?? null, p.unshipped])).toEqual([[1, 'D123', 0], [2, null, 1]]);
  });

  it('the same part again is refused; the other part is accepted; a whole-item parcel is refused', () => {
    expect(validateProposedShipment(o, { lines: [{ itemId, quantity: 1, partId: p1 }] }))
      .toEqual({ valid: false, message: 'This supplier part has already been shipped.' });
    expect(validateProposedShipment(o, { lines: [{ itemId, quantity: 1, partId: p2 }] })).toEqual({ valid: true });
    expect(validateProposedShipment(o, { lines: [{ itemId, quantity: 1 }] }).message).toMatch(/part by part/);
    // A part that is no longer on the item (supplier changed / removed).
    expect(validateProposedShipment(o, { lines: [{ itemId, quantity: 1, partId: id() }] }).message).toMatch(/no longer on this item/);
  });

  it('without the workflow loaded (customer reads, emails), the parcel\'s part count still holds it back', () => {
    const bare = order({ shipments: [partParcel(1, p1, 1)], workflow: false });
    expect(shippedQuantityByItem(bare).get(String(itemId))).toBe(0);
    expect(fulfilmentSummary(bare).label).toBe('Preparing');
  });
});

describe('both parts shipped, then delivered one at a time', () => {
  it('item shipped once both went; delivered (and return window) only once both arrived', () => {
    const both = order({ shipments: [partParcel(1, p1, 1), partParcel(2, p2, 2)] });
    expect(isFullyShipped(both)).toBe(true);
    expect(workflowView(both).lines[0]).toMatchObject({ stage: STAGE.SHIPPED, stageLabel: 'Dispatched' });

    const oneArrived = order({ shipments: [partParcel(1, p1, 1, SHIPMENT_STATUS.DELIVERED), partParcel(2, p2, 2)] });
    expect(deliveredQuantityByItem(oneArrived).get(String(itemId))).toBe(0);
    expect(isFullyDelivered(oneArrived)).toBe(false);
    expect(rollUpStatus(oneArrived)).toBe('shipped');
    expect(deliveredAtForItem(oneArrived, itemId)).toBeNull();
    expect(workflowView(oneArrived).lines[0].stageLabel).toBe('Dispatched (1 of 2 parts delivered)');

    const bothArrived = order({ shipments: [partParcel(1, p1, 1, SHIPMENT_STATUS.DELIVERED), partParcel(2, p2, 2, SHIPMENT_STATUS.DELIVERED)] });
    expect(rollUpStatus(bothArrived)).toBe('delivered');
    // The later of the two dates: the customer had the whole item only then.
    expect(deliveredAtForItem(bothArrived, itemId)).toEqual(new Date('2026-12-15T10:00:00Z'));
  });

  it('a lost part parcel puts that part back to ship; the other stays shipped', () => {
    const o = order({ shipments: [partParcel(1, p1, 1, SHIPMENT_STATUS.LOST), partParcel(2, p2, 2)] });
    expect(remainingForPart(o, itemId, p1)).toBe(1);
    expect(remainingForPart(o, itemId, p2)).toBe(0);
    expect(isFullyShipped(o)).toBe(false);
  });
});

describe('unchanged', () => {
  it('an item never split ships and reads exactly as before', () => {
    const o = order({ parts: undefined, items: [{ _id: itemId, name: 'Wax', quantity: 2 }] });
    o.workflow.lines[0] = { itemId, stock: 'ordered' };
    const one = { ...o, shipments: [{ _id: id(), sequence: 1, status: 'shipped', lines: [{ itemId, quantity: 2 }] }] };
    expect(isFullyShipped(one)).toBe(true);
    const line = workflowView(one).lines[0];
    expect(line).toMatchObject({ stage: STAGE.SHIPPED, stageLabel: 'Dispatched', shipByPart: false });
    expect(validateProposedShipment(o, { lines: [{ itemId, quantity: 2 }] })).toEqual({ valid: true });
  });

  it('an old order whose split item went as ONE parcel (before part dispatch) still reads shipped / delivered', () => {
    const o = order({ shipments: [{ _id: id(), sequence: 1, status: 'delivered', deliveredAt: now, trackingNumber: 'OLD1', lines: [{ itemId, quantity: 1 }] }] });
    expect(isFullyDelivered(o)).toBe(true);
    expect(rollUpStatus(o)).toBe('delivered');
    expect(deliveredAtForItem(o, itemId)).toEqual(now);
    expect(remainingForPart(o, itemId, p2)).toBe(0); // the one parcel carried every part
  });

  it('one split item beside an ordinary one: shipping the ordinary one does not finish the order', () => {
    const o = order({ items: [{ _id: itemId, name: 'Kit', quantity: 1 }, { _id: otherId, name: 'Wax', quantity: 1 }],
      shipments: [partParcel(1, p1, 1), { _id: id(), sequence: 2, status: 'shipped', lines: [{ itemId: otherId, quantity: 1 }] }] });
    expect(isFullyShipped(o)).toBe(false);
    expect(remainingToShip(o).map((l) => l.itemId)).toEqual([String(itemId)]);
  });
});

describe('the shipped email for one part', () => {
  it('names the part, its own tracking number, and says the rest is still to come', () => {
    const s1 = partParcel(1, p1, 1);
    const o = order({ shipments: [s1], workflow: false });
    const { subject, text } = orderStatusEmail({ order: o, status: 'shipped', shipment: s1, company: { name: 'Autobacs India' } });
    expect(subject).toMatch(/^Parcel 1 is on its way/);
    expect(text).toContain('Profender Thunder Series Suspension Kit — Part 1 of 2 · Item × 1');
    expect(text).toContain('D123');
    expect(text).toMatch(/Still to come in a separate parcel:\n {2}• Profender Thunder Series Suspension Kit — the remaining part\(s\) × 1/);
  });

  it('the second part\'s email carries ITS tracking number (part 1, not arrived yet, is still to come)', () => {
    const s1 = partParcel(1, p1, 1);
    const s2 = partParcel(2, p2, 2);
    const o = order({ shipments: [s1, s2], workflow: false });
    const { subject, text } = orderStatusEmail({ order: o, status: 'shipped', shipment: s2, company: { name: 'Autobacs India' } });
    expect(subject).toMatch(/^Parcel 2 of 2 is on its way/);
    expect(text).toContain('Part 2 of 2 · Comfort Shackles');
    expect(text).toContain('456');
    expect(text).not.toContain('D123');
    // Same rule as any split order: what has not ARRIVED is still coming.
    expect(text).toContain('the remaining part(s)');
    // Once part 1 has arrived, part 2's email has nothing still to come.
    const done = order({ shipments: [{ ...s1, status: 'delivered', deliveredAt: now }, s2], workflow: false });
    expect(orderStatusEmail({ order: done, status: 'shipped', shipment: s2, company: {} }).text).not.toContain('Still to come');
  });
});
