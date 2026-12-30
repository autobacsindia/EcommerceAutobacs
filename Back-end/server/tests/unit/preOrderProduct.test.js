import { applyPreOrderSetting, hasBackorderStock, isPreOrderable } from '../../utils/preOrderProduct.js';

const kit = { isActive: true, productType: 'simple', stock: 'backorder', price: 185000, preOrder: { enabled: true } };

describe('isPreOrderable', () => {
  it('needs the deliberate setting, backorder stock and an active product', () => {
    expect(isPreOrderable(kit)).toBe(true);
    expect(isPreOrderable({ ...kit, preOrder: undefined })).toBe(false); // backorder alone is never enough
    expect(isPreOrderable({ ...kit, preOrder: { enabled: false } })).toBe(false);
    expect(isPreOrderable({ ...kit, isActive: false })).toBe(false);
    for (const stock of ['in', 'low', 'out']) expect(isPreOrderable({ ...kit, stock })).toBe(false);
    expect(isPreOrderable(null)).toBe(false);
  });

  it('is decided per model for a product sold in models', () => {
    const p = { ...kit, productType: 'variable', stock: 'in' };
    expect(isPreOrderable(p, { stock: 'backorder' })).toBe(true);
    expect(isPreOrderable(p, { stock: 'in' })).toBe(false);
    expect(isPreOrderable(p)).toBe(false);
  });
});

describe('applyPreOrderSetting', () => {
  it('leaves a save that does not mention it alone, and drops dotted keys', () => {
    const fields = { name: 'x', 'preOrder.enabled': true };
    applyPreOrderSetting(fields, kit);
    expect(fields).toEqual({ name: 'x' });
  });

  it('keeps only the on/off choice', () => {
    const fields = { preOrder: { enabled: 'true', tokenPercent: 1 } };
    applyPreOrderSetting(fields, kit);
    expect(fields.preOrder).toEqual({ enabled: true });
  });

  it.each([null, 'junk', {}, { enabled: 'false' }])('reads %p as off', (preOrder) => {
    const fields = { preOrder };
    applyPreOrderSetting(fields, kit);
    expect(fields.preOrder).toEqual({ enabled: false });
  });

  it('refuses to switch on without backorder stock or a price', () => {
    expect(() => applyPreOrderSetting({ preOrder: { enabled: true }, stock: 'in' }, kit)).toThrow(/On Backorder/);
    expect(() => applyPreOrderSetting({ preOrder: { enabled: true } }, null)).toThrow(/On Backorder/);
    expect(() => applyPreOrderSetting({ preOrder: { enabled: true }, price: 0 }, kit)).toThrow(/price/);
  });

  it('counts any model on backorder', () => {
    expect(hasBackorderStock({ productType: 'variable', variants: [{ stock: 'in' }, { stock: 'backorder' }] })).toBe(true);
    expect(hasBackorderStock({ productType: 'variable', stock: 'backorder', variants: [{ stock: 'in' }] })).toBe(false);
  });
});
