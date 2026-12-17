import { customerFeeLines } from './customerFeeLines';

// The pilot order (owner screenshot, 2026-12-17).
const PILOT = [
  { code: 'shipping', label: 'Shipping fee', amount: 500 },
  { code: 'packing', label: 'Packing fee', amount: 60 },
  { code: 'handling', label: 'Handling fee', amount: 6.3 },
  { code: 'docket', label: 'Docket / Processing fee', amount: 150 },
  { code: 'fuel', label: 'Fuel surcharge', amount: 30 },
  { code: 'payment', label: 'Platform / Payment fee', amount: 98.93 },
  { code: 'gst', label: 'GST on fees', amount: 152.14 },
];
const paise = (l: { amount: number }[]) => l.reduce((s, x) => s + Math.round(x.amount * 100), 0);

describe('customerFeeLines', () => {
  it('pilot order: Shipping fee ₹778.93, total still ₹997.37', () => {
    const out = customerFeeLines(PILOT);
    expect(out.map((l) => [l.label, l.amount])).toEqual([
      ['Shipping fee', 778.93], ['Packing fee', 60], ['Handling fee', 6.3], ['GST on fees', 152.14],
    ]);
    expect(paise(out)).toBe(99737);
  });
  it('makes a Shipping fee line when there is none', () => {
    expect(customerFeeLines([{ code: 'docket', label: 'D', amount: 0.1 }, { code: 'fuel', label: 'F', amount: 0.2 }]))
      .toEqual([{ code: 'shipping', label: 'Shipping fee', amount: 0.3 }]);
  });
  it('nothing to fold → same lines; input untouched', () => {
    const copy = JSON.parse(JSON.stringify(PILOT));
    customerFeeLines(PILOT);
    expect(PILOT).toEqual(copy);
    expect(customerFeeLines([])).toEqual([]);
  });
});
