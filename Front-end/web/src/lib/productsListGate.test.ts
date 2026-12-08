/**
 * @jest-environment node
 */

/**
 * The real-404 gate for /products?page=N (see lib/productsListGate.ts).
 *
 * Three parts are pinned here: what the middleware forwards, what the layout decides
 * from it, and that the layout's backend call is the SAME call the page makes — the
 * property that keeps this to one backend request.
 */
jest.mock('jose', () => ({ jwtVerify: jest.fn() }));

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
jest.mock('next/navigation', () => ({ notFound: () => notFound() }));
let mockForwarded: string | null = null;
jest.mock('next/headers', () => ({
  headers: async () => ({ get: (name: string) => (name === 'x-products-list-query' ? mockForwarded : null) }),
}));
jest.mock('@/lib/server-api', () => ({ getServerApiBase: () => 'http://api.test/api/v1' }));
jest.mock('@/app/products/(list)/ProductsClient', () => ({ __esModule: true, default: () => null }));

import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { PRODUCTS_QUERY_HEADER, forwardedProductsQuery, requestsPagePastEnd } from './productsListGate';
import ProductsListLayout from '@/app/products/(list)/layout';
import ProductsPage from '@/app/products/(list)/page';

const body = (pages: number, count = 0) => ({
  products: Array.from({ length: count }, (_, i) => ({ _id: `p${i}` })),
  total: 990, pages, currentPage: 1, hasNext: false, hasPrev: false, count,
});
const backend = (json: unknown, ok = true, status = ok ? 200 : 500) => {
  const fetchMock = jest.fn().mockResolvedValue({ ok, status, json: async () => json });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

beforeEach(() => { notFound.mockClear(); mockForwarded = null; });

describe('forwardedProductsQuery (what the middleware hands the layout)', () => {
  it('forwards the query of a paged /products request', () => {
    expect(forwardedProductsQuery('/products', '?page=999')).toBe('page=999');
    expect(forwardedProductsQuery('/products', '?category=interior&page=3')).toBe('category=interior&page=3');
  });

  it('forwards nothing without a page param, or for any other route', () => {
    expect(forwardedProductsQuery('/products', '')).toBeNull();
    expect(forwardedProductsQuery('/products', '?category=interior')).toBeNull();
    expect(forwardedProductsQuery('/products/some-slug', '?page=2')).toBeNull();
    expect(forwardedProductsQuery('/products/search', '?page=2')).toBeNull();
    expect(forwardedProductsQuery('/categories/interior', '?page=2')).toBeNull();
    expect(forwardedProductsQuery('/checkout', '?page=2')).toBeNull();
  });

  it('does not forward an absurdly long query', () => {
    expect(forwardedProductsQuery('/products', `?page=2&x=${'a'.repeat(3000)}`)).toBeNull();
  });
});

describe('middleware wiring', () => {
  const forwardedBy = async (url: string, init?: RequestInit) => {
    const res = await middleware(new NextRequest(new Request(url, init)));
    // NextResponse.next({ request: { headers } }) reports each forwarded request
    // header as `x-middleware-request-<name>`.
    return res.headers.get(`x-middleware-request-${PRODUCTS_QUERY_HEADER}`);
  };

  it('sets the header on /products?page=N', async () => {
    expect(await forwardedBy('https://shop.test/products?page=999')).toBe('page=999');
  });

  it('sets nothing on /products without a page, or on a product page', async () => {
    expect(await forwardedBy('https://shop.test/products')).toBeNull();
    expect(await forwardedBy('https://shop.test/products/some-slug?page=2')).toBeNull();
  });

  it("never passes on a client's own copy of the header", async () => {
    const spoof = { headers: { [PRODUCTS_QUERY_HEADER]: 'page=999' } };
    expect(await forwardedBy('https://shop.test/products', spoof)).toBeNull();
    expect(await forwardedBy('https://shop.test/products?page=2', spoof)).toBe('page=2');
  });
});

describe('requestsPagePastEnd', () => {
  it('true for a page beyond the known last page', async () => {
    backend(body(50));
    expect(await requestsPagePastEnd('page=999')).toBe(true);
    backend(body(50));
    expect(await requestsPagePastEnd('page=51')).toBe(true);
  });

  it('false for the last page and anything before it', async () => {
    backend(body(50, 10));
    expect(await requestsPagePastEnd('page=50')).toBe(false);
  });

  it('page 1, a junk page and no header never touch the backend', async () => {
    const fetchMock = backend(body(50, 20));
    for (const q of ['page=1', 'page=abc', 'page=-1', 'page=0', '', null, undefined]) {
      expect(await requestsPagePastEnd(q)).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('an unknown page count is never a 404', async () => {
    backend({}, false);
    expect(await requestsPagePastEnd('page=999')).toBe(false);
    backend({ unexpected: true });
    expect(await requestsPagePastEnd('page=999')).toBe(false);
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNRESET')) as unknown as typeof fetch;
    expect(await requestsPagePastEnd('page=999')).toBe(false);
  });

  /*
    Found on the production build: ?page=51 answered 404 but ?page=999 still 200,
    because the API refuses a very deep page with a 400 on `page` instead of
    returning an empty page with a count.
  */
  it('a page the backend refuses outright (depth cap) is past the end', async () => {
    backend({ success: false, message: 'Pagination depth is capped', errors: [{ field: 'page', message: 'capped', value: '999' }] }, false, 400);
    expect(await requestsPagePastEnd('page=999')).toBe(true);
  });

  it('a 400 about some OTHER field is not a missing page', async () => {
    backend({ success: false, errors: [{ field: 'minPrice', message: 'must be a number' }] }, false, 400);
    expect(await requestsPagePastEnd('minPrice=abc&page=2')).toBe(false);
    backend({ success: false, message: 'Bad request' }, false, 400);
    expect(await requestsPagePastEnd('page=2')).toBe(false);
  });

  it('keeps filters: page 3 of a 2-page category is past the end', async () => {
    const fetchMock = backend(body(2));
    expect(await requestsPagePastEnd('category=interior&page=3')).toBe(true);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('category')).toBe('interior');
  });
});

describe('(list)/layout.tsx', () => {
  it('404s above the skeleton for a page past the end', async () => {
    backend(body(50));
    mockForwarded = 'page=999';
    await expect(ProductsListLayout({ children: null })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders its children untouched for page 1, a valid page, and no header', async () => {
    const fetchMock = backend(body(50, 20));
    expect(await ProductsListLayout({ children: 'kids' })).toBe('kids');
    mockForwarded = 'page=1';
    expect(await ProductsListLayout({ children: 'kids' })).toBe('kids');
    expect(fetchMock).not.toHaveBeenCalled();          // page 1 never waits on the backend
    mockForwarded = 'page=7';
    expect(await ProductsListLayout({ children: 'kids' })).toBe('kids');
    expect(notFound).not.toHaveBeenCalled();
  });

  it('makes the SAME backend request as the page, so the two dedupe into one call', async () => {
    const fetchMock = backend(body(50, 20));
    const query = 'category=interior&sort=price_asc&page=7&brand=bmc';

    mockForwarded = query;
    await ProductsListLayout({ children: null });
    await ProductsPage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(query))) });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [fromLayout, fromPage] = fetchMock.mock.calls;
    expect(fromLayout[0]).toBe(fromPage[0]);            // identical URL
    expect(fromLayout[1]).toEqual(fromPage[1]);         // identical cache options + tag
  });
});
