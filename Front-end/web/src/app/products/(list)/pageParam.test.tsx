/**
 * /products?page=… edge cases (live check 2026-12-08).
 *
 *   ?page=abc, ?page=-1  → answered 200 with an EMPTY grid; they are page 1.
 *   ?page=999            → answered 200 with an empty grid; it is not a page.
 *
 * Named pageParam (not page.test) because jest.ci.config.js quarantines the old
 * `products/(list)/page.test.tsx` path.
 */

import React from 'react';
import { buildProductsQuery, isPastLastPage, parsePageParam } from '@/lib/productQuery';

const notFound = jest.fn(() => { throw new Error('NEXT_NOT_FOUND'); });
jest.mock('next/navigation', () => ({ notFound: () => notFound() }));
jest.mock('@/lib/server-api', () => ({ getServerApiBase: () => 'http://api.test/api/v1' }));
jest.mock('./ProductsClient', () => ({ __esModule: true, default: () => null }));

import ProductsPage from './page';

const PAGE = (n: number, pages = 50, count = 20) => ({
  success: true,
  products: Array.from({ length: count }, (_, i) => ({ _id: `p${n}-${i}`, name: 'P' })),
  total: 990, pages, currentPage: n, hasNext: n < pages, hasPrev: n > 1, count,
});
const backend = (body: unknown, ok = true, status = ok ? 200 : 500) => {
  const fetchMock = jest.fn().mockResolvedValue({ ok, status, json: async () => body });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};
const render = (searchParams: Record<string, string | string[]>) =>
  ProductsPage({ searchParams: Promise.resolve(searchParams) });
/** The page now returns <><JsonLd/><Listing/></>: the listing element, by its props. */
const listingOf = (el: unknown, prop: string) =>
  (([] as unknown[]).concat((el as { props: { children: unknown } }).props.children) as Array<{ props: Record<string, unknown> }>)
    .find((c) => c && typeof c === 'object' && prop in (c.props ?? {}))!;
const requestedUrl = (fetchMock: jest.Mock) => new URL(fetchMock.mock.calls[0][0]);

beforeEach(() => { notFound.mockClear(); jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); });

describe('parsePageParam', () => {
  it.each([
    ['1', 1], ['2', 2], ['50', 50], ['007', 7],
  ])('%s → page %i', (raw, page) => expect(parsePageParam(raw)).toBe(page));

  it.each([
    ['abc'], ['-1'], ['0'], ['1.5'], ['2x'], ['x2'], [' 2'], ['1e3'], [''], ['99999999999999999999'],
  ])('%j is page 1', (raw) => expect(parsePageParam(raw)).toBe(1));

  it('absent is page 1', () => {
    expect(parsePageParam(undefined)).toBe(1);
    expect(parsePageParam(null)).toBe(1);
  });
});

describe('buildProductsQuery page', () => {
  const pageOf = (params: Record<string, string>) => new URLSearchParams(buildProductsQuery(params)).get('page');

  it('sends a junk page to the backend as page 1, never as typed', () => {
    expect(pageOf({ page: 'abc' })).toBe('1');
    expect(pageOf({ page: '-1' })).toBe('1');
  });

  it('leaves a real page and every other param alone', () => {
    expect(pageOf({ page: '3' })).toBe('3');
    expect(pageOf({})).toBeNull();
    const q = new URLSearchParams(buildProductsQuery({ page: 'abc', category: 'interior', brand: 'bmc' }));
    expect(q.get('category')).toBe('interior');
    expect(q.get('brand')).toBe('bmc');
  });
});

describe('isPastLastPage', () => {
  const data = (pages: unknown) => ({ products: [], pagination: { pages } }) as never;

  it('true only beyond a KNOWN last page', () => {
    expect(isPastLastPage(51, data(50))).toBe(true);
    expect(isPastLastPage(50, data(50))).toBe(false);
    expect(isPastLastPage(1, data(50))).toBe(false);
  });

  it('page 1 of a filter that matches nothing is a valid empty listing; page 2 of it is not', () => {
    expect(isPastLastPage(1, data(0))).toBe(false);
    expect(isPastLastPage(2, data(0))).toBe(true);
  });

  it('an unknown page count never 404s', () => {
    expect(isPastLastPage(999, undefined)).toBe(false);
    expect(isPastLastPage(999, data(undefined))).toBe(false);
    expect(isPastLastPage(999, data(NaN))).toBe(false);
  });
});

describe('/products page', () => {
  it.each([['abc'], ['-1'], ['0']])('?page=%s is served as page 1', async (page) => {
    const fetchMock = backend(PAGE(1));
    const element = await render({ page });

    expect(requestedUrl(fetchMock).searchParams.get('page')).toBe('1');
    expect(notFound).not.toHaveBeenCalled();
    expect((listingOf(element, 'initialParams').props.initialData as { products: unknown[] }).products).toHaveLength(20);
  });

  it('a page past the last one is not found', async () => {
    backend(PAGE(999, 50, 0));
    await expect(render({ page: '999' })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it('the page just past the end (51 of 50) is not found; the last page is fine', async () => {
    backend(PAGE(51, 50, 0));
    await expect(render({ page: '51' })).rejects.toThrow('NEXT_NOT_FOUND');

    notFound.mockClear();
    backend(PAGE(50, 50, 10));
    await render({ page: '50' });
    expect(notFound).not.toHaveBeenCalled();
  });

  it('respects filters: page 3 of a 2-page category is not found', async () => {
    const fetchMock = backend(PAGE(3, 2, 0));
    await expect(render({ page: '3', category: 'interior' })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(requestedUrl(fetchMock).searchParams.get('category')).toBe('interior');
  });

  it('a page so deep the backend refuses it (?page=999, depth cap) is not found', async () => {
    backend({ success: false, message: 'Pagination depth is capped', errors: [{ field: 'page', message: 'capped', value: '999' }] }, false, 400);
    await expect(render({ page: '999' })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('a 400 about another field is not a 404 — the client grid shows the error', async () => {
    backend({ success: false, errors: [{ field: 'minPrice', message: 'bad' }] }, false, 400);
    await render({ page: '2', minPrice: 'abc' });
    expect(notFound).not.toHaveBeenCalled();
  });

  it('no page param, and an empty filter result on page 1, render normally', async () => {
    backend(PAGE(1));
    await render({});
    backend(PAGE(1, 0, 0));
    await render({ category: 'nothing-here' });
    expect(notFound).not.toHaveBeenCalled();
  });

  it('a backend failure never becomes a 404 — the client grid retries', async () => {
    backend({}, false);
    const element = await render({ page: '999' });
    expect(notFound).not.toHaveBeenCalled();
    expect(listingOf(element, 'initialParams').props.initialData).toBeUndefined();

    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNRESET')) as unknown as typeof fetch;
    await render({ page: '999' });
    expect(notFound).not.toHaveBeenCalled();
  });
});
