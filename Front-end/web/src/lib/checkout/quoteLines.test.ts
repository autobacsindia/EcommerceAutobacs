import { findQuoteLine, resolveLinePrice } from './quoteLines';

const LINES = [
  { product: 'p1', variantId: null, quantity: 2, unitPrice: 11950, lineTotal: 23900 },
  { product: 'p2', variantId: 'v1', quantity: 1, unitPrice: 20999, lineTotal: 20999 },
  { product: 'p2', variantId: 'v2', quantity: 3, unitPrice: 31000, lineTotal: 93000 },
];

describe('findQuoteLine', () => {
  it('matches on product AND variant', () => {
    expect(findQuoteLine({ lines: LINES }, 'p1')?.unitPrice).toBe(11950);
    expect(findQuoteLine({ lines: LINES }, 'p1', undefined)?.lineTotal).toBe(23900);
    expect(findQuoteLine({ lines: LINES }, 'p2', 'v2')?.unitPrice).toBe(31000);
    expect(findQuoteLine({ lines: LINES }, 'p2', null)).toBeNull();
    expect(findQuoteLine({ lines: LINES }, 'nope')).toBeNull();
  });

  it('is null with no quote, or a quote from an API that predates `lines`', () => {
    expect(findQuoteLine(null, 'p1')).toBeNull();
    expect(findQuoteLine({}, 'p1')).toBeNull();
  });
});

describe('resolveLinePrice', () => {
  const item = { product: { _id: 'p1', price: 11150 }, quantity: 2, price: 11150 };

  it("uses the server's line — never the price stored on the cart line", () => {
    expect(resolveLinePrice({ lines: LINES }, item)).toEqual({ unitPrice: 11950, lineTotal: 23900 });
  });

  it("uses the server's line total as sent, not unit × quantity", () => {
    const odd = [{ product: 'p1', variantId: null, quantity: 3, unitPrice: 33.33, lineTotal: 99.99 }];
    expect(resolveLinePrice({ lines: odd }, { ...item, quantity: 3 }).lineTotal).toBe(99.99);
  });

  it('before the quote lands, a flagged change already shows the current price', () => {
    expect(resolveLinePrice(null, { ...item, priceChange: { from: 11150, to: 11950 } }))
      .toEqual({ unitPrice: 11950, lineTotal: 23900 });
  });

  it('before the quote lands and with no change, the stored price shows as before', () => {
    expect(resolveLinePrice(null, item)).toEqual({ unitPrice: 11150, lineTotal: 22300 });
    // a variable line: its own price, not the parent's range minimum
    expect(resolveLinePrice(null, { product: { _id: 'p2', price: 500 }, variantId: 'v1', quantity: 1, price: 20999 }).unitPrice).toBe(20999);
  });

  it('an older API (no `lines`) still gets the festival offer price', () => {
    const quote = { festivalOfferLines: [{ product: 'p1', variantId: null, quantity: 2, percent: 5, basePrice: 11950, priceBeforeOffer: 11950, discount: 597.5, finalPrice: 11352.5 }] };
    expect(resolveLinePrice(quote, item).unitPrice).toBe(11352.5);
  });
});
