import { serializeCart, linePriceChange } from '../../../utils/cartSerializer.js';

// Two failure modes matter here, and both are invisible in normal use:
//   • a wrong/absent catalogue id → checkout ad events match no Merchant Center
//     or Meta catalogue offer, so remarketing silently reports nothing;
//   • a leaked wpId → an internal WooCommerce migration id shipped to browsers.

const populatedProduct = (over = {}) => ({
  _id: 'p1',
  name: 'Roof Rack',
  price: 4999,
  wpId: 11466,
  productType: 'simple',
  ...over,
});

describe('serializeCart', () => {
  test('attaches the catalogue id derived from wpId', () => {
    const out = serializeCart({ items: [{ product: populatedProduct(), quantity: 1 }] });
    expect(out.items[0].metaContentId).toBe('11466');
  });

  test('resolves the VARIANT catalogue id when the line has a variantId', () => {
    const product = populatedProduct({
      productType: 'variable',
      variants: [
        { _id: 'v1', wpVariationId: 11469 },
        { _id: 'v2', wpVariationId: 11475 },
      ],
    });

    const out = serializeCart({ items: [{ product, variantId: 'v2', quantity: 1 }] });
    expect(out.items[0].metaContentId).toBe('11475');
  });

  test('never leaks wpId to the client', () => {
    const out = serializeCart({ items: [{ product: populatedProduct(), quantity: 1 }] });

    expect(out.items[0].product).not.toHaveProperty('wpId');
    expect(JSON.stringify(out)).not.toContain('wpId');
    // …while keeping everything the cart UI already renders.
    expect(out.items[0].product).toMatchObject({ _id: 'p1', name: 'Roof Rack', price: 4999 });
  });

  test('keeps variants — cart consumers render variant choices from them', () => {
    const product = populatedProduct({ variants: [{ _id: 'v1', label: 'Petrol', wpVariationId: 1 }] });
    const out = serializeCart({ items: [{ product, quantity: 1 }] });
    expect(out.items[0].product.variants).toHaveLength(1);
  });

  test('an UNpopulated product ref yields a null id, never "ab_undefined"', () => {
    const out = serializeCart({ items: [{ product: 'someObjectId', quantity: 1 }] });
    expect(out.items[0].metaContentId).toBeNull();
  });

  test('converts a Mongoose document via toObject()', () => {
    const doc = {
      toObject: () => ({ items: [{ product: populatedProduct(), quantity: 2 }], total: 9998 }),
    };
    const out = serializeCart(doc);
    expect(out.total).toBe(9998);
    expect(out.items[0].metaContentId).toBe('11466');
  });

  test('passes through empty and missing carts without throwing', () => {
    expect(serializeCart(null)).toBeNull();
    expect(serializeCart({ items: [] }).items).toEqual([]);
    expect(serializeCart({ couponCode: 'X' })).toEqual({ couponCode: 'X' });
  });
});

/*
  The cart line stored the price it was added at, the total was re-priced from the live
  catalogue, and nothing told the shopper the two had drifted (live check 2026-12-08:
  a line read ₹11,150 under a total built from ₹11,950). The flag is decided on the
  server so the browser only prints it.
*/
describe('linePriceChange / serializeCart priceChange', () => {
  const line = (product, over = {}) => ({ product, quantity: 1, price: 11150, ...over });
  const NOW = new Date('2026-12-08T00:00:00Z');

  test('price went UP → from the stored price to the live one', () => {
    const out = serializeCart({ items: [line(populatedProduct({ price: 11950 }))] });
    expect(out.items[0].priceChange).toEqual({ from: 11150, to: 11950 });
  });

  test('price went DOWN is reported too', () => {
    const out = serializeCart({ items: [line(populatedProduct({ price: 9999 }))] });
    expect(out.items[0].priceChange).toEqual({ from: 11150, to: 9999 });
  });

  test('unchanged price → null (no notice)', () => {
    const out = serializeCart({ items: [line(populatedProduct({ price: 11150 }))] });
    expect(out.items[0].priceChange).toBeNull();
  });

  test('a variable line compares against ITS variant, never the parent price', () => {
    const product = populatedProduct({
      productType: 'variable',
      price: 500, // parent / range minimum — must be ignored
      variants: [{ _id: 'v1', price: 11150 }, { _id: 'v2', price: 20999 }],
    });
    expect(linePriceChange(line(product, { variantId: 'v1' }))).toBeNull();
    expect(linePriceChange(line(product, { variantId: 'v2', price: 19999 }))).toEqual({ from: 19999, to: 20999 });
  });

  test('a sale that has ENDED counts as a change up to the list price', () => {
    const product = populatedProduct({ price: 11150, originalPrice: 12500, saleEndsAt: '2026-12-01T00:00:00Z' });
    expect(linePriceChange(line(product), NOW)).toEqual({ from: 11150, to: 12500 });
    // …and a sale still running does not.
    const running = populatedProduct({ price: 11150, originalPrice: 12500, saleEndsAt: '2026-12-31T00:00:00Z' });
    expect(linePriceChange(line(running), NOW)).toBeNull();
  });

  test('nothing to compare → null, never a made-up figure', () => {
    // variant deleted since the line was added
    const gone = populatedProduct({ productType: 'variable', variants: [{ _id: 'v1', price: 100 }] });
    expect(linePriceChange(line(gone, { variantId: 'v9' }))).toBeNull();
    // line with no stored price, and an unpopulated product ref
    expect(linePriceChange({ product: populatedProduct(), quantity: 1 })).toBeNull();
    expect(serializeCart({ items: [{ product: 'abc123', quantity: 1, price: 5 }] }).items[0].priceChange).toBeNull();
  });

  test('a paise-level float difference is not a price change', () => {
    const out = serializeCart({ items: [line(populatedProduct({ price: 0.1 + 0.2 }), { price: 0.3 })] });
    expect(out.items[0].priceChange).toBeNull();
  });
});

describe('lineTotal: the server multiplies, no client does', () => {
  const total = (price, quantity) => serializeCart({ items: [{ product: populatedProduct(), price, quantity }] }).items[0].lineTotal;

  test('price x quantity, exact to the paise', () => {
    expect(total(29500, 1)).toBe(29500);
    expect(total(7200, 3)).toBe(21600);
    expect(total(0.1, 3)).toBe(0.3);
    expect(total(1999.99, 3)).toBe(5999.97);
  });

  test('uses the price stored on the line, so lines add up to the cart total', () => {
    const items = [{ product: populatedProduct({ price: 450 }), price: 500, quantity: 2 }];
    expect(serializeCart({ items }).items[0].lineTotal).toBe(1000);
  });

  test('missing price or quantity gives null, never NaN; an unpopulated line still has a total', () => {
    expect(total(undefined, 2)).toBeNull();
    expect(total(500, undefined)).toBeNull();
    expect(serializeCart({ items: [{ product: 'abc123', quantity: 2, price: 5 }] }).items[0].lineTotal).toBe(10);
  });
});
