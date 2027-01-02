import {
  buildSearchProductsQuery,
  normalizeSearchResponse,
  searchQueryKey,
  toSearchCardProduct,
  toSearchParamRecord,
} from './searchProducts';

describe('searchProducts', () => {
  it('sends the term as `search` whether the URL used q or search', () => {
    expect(new URLSearchParams(buildSearchProductsQuery({ q: 'storm' }, 1)).get('search')).toBe('storm');
    expect(new URLSearchParams(buildSearchProductsQuery({ search: 'storm' }, 2)).get('search')).toBe('storm');
    expect(new URLSearchParams(buildSearchProductsQuery({ q: 'storm' }, 2)).get('page')).toBe('2');
  });

  it.each([
    ['price_asc', 'price', 'asc'],
    ['price_desc', 'price', 'desc'],
    ['name_asc', 'name', 'asc'],
    ['createdAt_desc', 'createdAt', 'desc'],
    ['rating_desc', 'averageRating', 'desc'],
    ['sales_desc', 'salesScore', 'desc'],
    ['relevance', 'relevance', null],
  ])('maps sort %s', (sort, sortBy, order) => {
    const qs = new URLSearchParams(buildSearchProductsQuery({ q: 'x', sort }, 1));
    expect(qs.get('sortBy')).toBe(sortBy);
    expect(qs.get('order')).toBe(order);
  });

  it('passes filters through and drops UI-only/unknown params', () => {
    const qs = new URLSearchParams(buildSearchProductsQuery(
      { q: 'x', brand: 'b', category: 'c', minPrice: '1', maxPrice: '9', inStock: 'true', rating: '4', vehicleMake: 'm', vehicleModel: 'n', shown: '3', utm_source: 'ad' }, 1));
    expect(Object.fromEntries(qs)).toEqual({
      category: 'c', search: 'x', page: '1', minPrice: '1', maxPrice: '9', inStock: 'true', rating: '4', brand: 'b', vehicleMake: 'm', vehicleModel: 'n',
    });
  });

  it('a search key ignores `shown` and param order, so server and browser agree', () => {
    expect(searchQueryKey({ q: 'a', sort: 'price_asc', shown: '3' })).toBe(searchQueryKey({ sort: 'price_asc', q: 'a' }));
    expect(searchQueryKey({ q: 'a' })).not.toBe(searchQueryKey({ q: 'b' }));
    expect(searchQueryKey(toSearchParamRecord(new URLSearchParams('sort=x&q=a&shown=2'))))
      .toBe(searchQueryKey(toSearchParamRecord({ q: ['a', 'ignored'], sort: 'x' })));
  });

  it('ignores tracking tags, which some in-app browsers hide from the page', () => {
    // Regression: the server saw fbclid, the page did not, so its results were dropped (React #418).
    expect(searchQueryKey({ q: 'thar', fbclid: 'abc', utm_source: 'ig', gclid: 'x' })).toBe(searchQueryKey({ q: 'thar' }));
  });

  it('counts every param the product query reads as part of the search', () => {
    const read = new Set<string>();
    const spy = new Proxy({} as Record<string, string | undefined>, {
      get: (_t, key) => { read.add(String(key)); return undefined; },
    });
    buildSearchProductsQuery(spy, 1);
    expect(read.size).toBeGreaterThan(5);
    for (const key of read) expect(searchQueryKey({ [key]: 'x' })).toBe(`${key}=x`);
  });

  it('normalizes a partial or broken body to safe defaults', () => {
    expect(normalizeSearchResponse(null)).toEqual({ products: [], total: 0, hasNext: false, relaxed: false, corrections: [], correctedQuery: null, suggestedProducts: [] });
    expect(normalizeSearchResponse({ products: 'nope', total: '5' }).total).toBe(0);
  });

  it('trims a product to card fields, keeping what the festival price needs', () => {
    const card = toSearchCardProduct({
      _id: 'p', name: 'n', price: 10, description: 'long', specifications: {}, seo: {},
      festivalOfferSetting: { a: 1 }, festivalOfferVariantSettings: [],
      variants: [{ _id: 'v', price: 5, sku: 'S', stock: 'in' }],
    });
    expect(card).toEqual({
      _id: 'p', name: 'n', price: 10, festivalOfferSetting: { a: 1 }, festivalOfferVariantSettings: [],
      variants: [{ _id: 'v', price: 5 }],
    });
  });
});
