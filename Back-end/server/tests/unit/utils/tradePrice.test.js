import { shapeTradePricing, toStoredTradePricing, tradeEntryFor, TradePriceError } from '../../../utils/tradePrice.js';

const simple = { productType: 'simple', price: 1000, originalPrice: 1200 };
const model = { productType: 'variable', price: 500, variants: [{ _id: 'a', label: 'Red', price: 500 }, { _id: 'b', label: 'Blue', price: 900 }] };

describe('toStoredTradePricing', () => {
  it.each([
    ['text', { price: 'abc' }], ['zero', { price: 0 }], ['negative', { price: -5 }], ['NaN', { price: NaN }],
    ['three decimals', { price: 10.555 }], ['above the website price', { price: 1200.01 }], ['object', { price: {} }],
    ['breaks without a price', { breaks: [{ minQty: 5, price: 10 }] }],
    ['break of 1', { price: 900, breaks: [{ minQty: 1, price: 800 }] }],
    ['fraction quantity', { price: 900, breaks: [{ minQty: 2.5, price: 800 }] }],
    ['repeated quantity', { price: 900, breaks: [{ minQty: 5, price: 800 }, { minQty: 5, price: 700 }] }],
    ['unsorted', { price: 900, breaks: [{ minQty: 10, price: 800 }, { minQty: 5, price: 700 }] }],
    ['same price for more', { price: 900, breaks: [{ minQty: 5, price: 900 }] }],
    ['dearer for more', { price: 900, breaks: [{ minQty: 5, price: 800 }, { minQty: 10, price: 850 }] }],
    ['too many', { price: 900, breaks: [2, 3, 4, 5, 6, 7].map((q) => ({ minQty: q, price: 900 - q })) }],
    ['breaks not a list', { price: 900, breaks: 'x' }],
    ['models on a simple product', { variants: [{ variantId: 'a', price: 5 }] }],
  ])('refuses %s', (_n, input) => {
    expect(() => toStoredTradePricing(input, simple)).toThrow(TradePriceError);
  });

  it('allows up to the regular price while the product is on sale', () => {
    expect(toStoredTradePricing({ price: 1100 }, simple)).toEqual({ price: 1100, breaks: [] });
  });

  it('checks each model against its own price, and names it', () => {
    expect(() => toStoredTradePricing({ variants: [{ variantId: 'a', price: 600 }] }, model)).toThrow(/Red/);
    expect(toStoredTradePricing({ variants: [{ variantId: 'b', price: 600 }, { variantId: 'a', price: '' }] }, model))
      .toEqual({ variants: [{ variantId: 'b', price: 600, breaks: [] }] });
    expect(() => toStoredTradePricing({ variants: [{ variantId: 'b', price: 1 }, { variantId: 'b', price: 2 }] }, model)).toThrow(/once/);
    expect(toStoredTradePricing({ variants: [] }, model)).toBeNull();
  });
});

describe('tradeEntryFor', () => {
  it('null (ask for price) unless this exact product or model has one', () => {
    expect(tradeEntryFor(simple)).toBeNull();
    expect(tradeEntryFor({ ...simple, tradePricing: { price: 900 } })).toEqual({ price: 900, breaks: [] });
    const m = { ...model, tradePricing: { price: 1, variants: [{ variantId: 'a', price: 400 }] } };
    expect(tradeEntryFor(m, 'a')).toEqual({ price: 400, breaks: [] });
    expect(tradeEntryFor(m, 'b')).toBeNull(); // never another model's, nor the product-level price
    expect(tradeEntryFor(m)).toBeNull();
    // A product that lost its models does not inherit a model's price.
    expect(tradeEntryFor({ ...simple, tradePricing: { variants: [{ variantId: 'a', price: 400 }] } })).toBeNull();
    expect(shapeTradePricing(m).price).toBeNull();
  });
});
