import { customerFeeLines } from '../../../utils/customerFeeLines.js';
import { deliveryFeeBreakdown } from '../../../utils/deliveryFeeBreakdown.js';

// The pilot order (owner screenshot, 2026-12-17), PIN 682019.
const PILOT = [
  { code: 'shipping', label: 'Shipping fee', amount: 500 },
  { code: 'packing', label: 'Packing fee', amount: 60 },
  { code: 'handling', label: 'Handling fee', amount: 6.3 },
  { code: 'docket', label: 'Docket / Processing fee', amount: 150 },
  { code: 'fuel', label: 'Fuel surcharge', amount: 30 },
  { code: 'payment', label: 'Platform / Payment fee', amount: 98.93 },
  { code: 'gst', label: 'GST on fees', amount: 152.14 },
];
const paise = (lines) => lines.reduce((s, l) => s + Math.round(l.amount * 100), 0);

describe('customerFeeLines — docket, fuel and platform fees shown inside "Shipping fee"', () => {
  it('pilot order: Shipping ₹500 + ₹150 + ₹30 + ₹98.93 = ₹778.93; total ₹997.37 unchanged', () => {
    const out = customerFeeLines(PILOT);
    expect(out.map((l) => [l.label, l.amount])).toEqual([
      ['Shipping fee', 778.93], ['Packing fee', 60], ['Handling fee', 6.3], ['GST on fees', 152.14],
    ]);
    expect(paise(out)).toBe(paise(PILOT));
    expect(paise(out)).toBe(99737);
  });
  it('keeps the remote-area fee as its own line', () => {
    const out = customerFeeLines([...PILOT, { code: 'remote', label: 'Remote area fee', amount: 100 }]);
    expect(out.map((l) => l.code)).toEqual(['shipping', 'packing', 'handling', 'gst', 'remote']);
  });
  it('no shipping line: a "Shipping fee" line is made from the folded ones', () => {
    const out = customerFeeLines([{ code: 'fuel', label: 'Fuel surcharge', amount: 0.1 }, { code: 'payment', label: 'P', amount: 0.2 }]);
    expect(out).toEqual([{ code: 'shipping', label: 'Shipping fee', amount: 0.3 }]);
  });
  it('nothing to fold → the same lines; empty / missing → empty', () => {
    const plain = [{ code: 'shipping', label: 'Shipping fee', amount: 10 }];
    expect(customerFeeLines(plain)).toEqual(plain);
    expect(customerFeeLines([])).toEqual([]);
    expect(customerFeeLines(undefined)).toEqual([]);
  });
  it('does not change the lines it was given', () => {
    const copy = JSON.parse(JSON.stringify(PILOT));
    customerFeeLines(PILOT);
    expect(PILOT).toEqual(copy);
  });
});

describe('deliveryFeeBreakdown (order email + order summary PDF) shows the customer lines', () => {
  it('folds the lines; total, charged and payable are untouched', () => {
    const order = {
      totalAmount: 4200, tax: 640.68,
      deliveryFees: { lines: PILOT, total: 997.37, charged: 0, offer: { applied: true, code: 'christmas', saving: 997.37 } },
    };
    const b = deliveryFeeBreakdown(order);
    expect(b.lines.map((l) => l.label)).toEqual(['Shipping fee', 'Packing fee', 'Handling fee', 'GST on fees']);
    expect(b.total).toBe(997.37);
    expect(b.charged).toBe(0);
    expect(b.saving).toBe(997.37);
    expect(b.payable.total).toBe(4200);
    // The stored snapshot is not rewritten.
    expect(order.deliveryFees.lines).toHaveLength(7);
  });
});
