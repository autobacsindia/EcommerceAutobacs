import { soleVariantId } from './soleVariant';

describe('soleVariantId', () => {
  it('a variable product with exactly one model → that model', () => {
    expect(soleVariantId({ productType: 'variable', variants: [{ _id: 'v1' }] })).toBe('v1');
  });

  it('several models → the shopper must choose, even if only one is in stock', () => {
    const variants = [{ _id: 'v1', stock: 'in' }, { _id: 'v2', stock: 'out' }];
    expect(soleVariantId({ productType: 'variable', variants })).toBeNull();
  });

  it('simple products, no models, and no product → nothing to select', () => {
    expect(soleVariantId({ productType: 'simple', variants: [{ _id: 'v1' }] })).toBeNull();
    expect(soleVariantId({ productType: 'variable', variants: [] })).toBeNull();
    expect(soleVariantId({ productType: 'variable', variants: null })).toBeNull();
    expect(soleVariantId({ productType: 'variable' })).toBeNull();
    expect(soleVariantId(null)).toBeNull();
  });
});
