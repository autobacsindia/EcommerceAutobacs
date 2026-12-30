/**
 * @jest-environment node
 */
import { getInitialSearchPage, FIRST_PAGE_TIMEOUT_MS } from './initialSearchPage';
import { searchQueryKey } from '@/lib/searchProducts';

const KEY = 'k'.repeat(32);

describe('getInitialSearchPage (server first page)', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env.INTERNAL_API_KEY = KEY;
    process.env.NEXT_PUBLIC_API_URL = 'https://api.example.test';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.INTERNAL_API_KEY;
    delete process.env.NEXT_PUBLIC_API_URL;
    (console.warn as jest.Mock).mockRestore();
  });

  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

  it('fetches page 1 with the internal key, uncached and time-limited, and tags it with the search', async () => {
    fetchMock.mockResolvedValue(ok({
      products: [{ _id: 'a', name: 'Seat cover', price: 999, description: 'x'.repeat(5000), festivalOfferSetting: { mode: 'off' } }],
      total: 41, hasNext: true, relaxed: true, corrections: [],
    }));
    const params = { q: 'seat', sort: 'price_asc', shown: '3', utm_source: 'ad' };
    const page = await getInitialSearchPage(params);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/^https:\/\/api\.example\.test\/api\/v1\/products\?/);
    const qs = new URL(url).searchParams;
    expect(qs.get('search')).toBe('seat');
    expect(qs.get('page')).toBe('1');
    expect(qs.get('sortBy')).toBe('price');
    expect(init.headers).toEqual({ 'x-internal-key': KEY });
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    expect(page?.queryKey).toBe(searchQueryKey(params));
    expect(page?.result).toMatchObject({ total: 41, hasNext: true, relaxed: true });
    // Trimmed for the HTML, but the festival price input survives.
    expect(page?.result.products[0]).toEqual({ _id: 'a', name: 'Seat cover', price: 999, festivalOfferSetting: { mode: 'off' } });
  });

  it('trims the popular products of an empty search too', async () => {
    fetchMock.mockResolvedValue(ok({
      products: [], total: 0,
      suggestedProducts: [{ _id: 'p', name: 'Best Seller', price: 5, description: 'x'.repeat(5000) }],
    }));
    const page = await getInitialSearchPage({ q: 'zzqqxv' });
    expect(page?.result.suggestedProducts).toEqual([{ _id: 'p', name: 'Best Seller', price: 5 }]);
  });

  it.each([429, 500, 503])('HTTP %s → null, so the browser loads it (never an empty result)', async (status) => {
    fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({}) });
    await expect(getInitialSearchPage({ q: 'seat' })).resolves.toBeNull();
  });

  it('network failure or timeout → null', async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
    await expect(getInitialSearchPage({ q: 'seat' })).resolves.toBeNull();
    expect(FIRST_PAGE_TIMEOUT_MS).toBeLessThanOrEqual(5000);
  });

  it('a malformed body → null rather than a crash', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } });
    await expect(getInitialSearchPage({ q: 'seat' })).resolves.toBeNull();
  });
});
