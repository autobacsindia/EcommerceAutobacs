/**
 * @jest-environment node
 */

/**
 * vehicleListingSeed — the server fetch behind the /model/<slug> product HTML.
 * Bounded, active-only, cached + tagged like the category first page, and it
 * never throws (null hands the grid back to the client).
 */

import { vehicleListingSeed } from './vehicleMetadata';

jest.mock('react', () => ({ ...jest.requireActual('react'), cache: (fn: unknown) => fn }));

const row = (i: number, extra: Record<string, unknown> = {}) => ({
  _id: `p${i}`,
  slug: `part-${i}`,
  name: `Part ${i}`,
  price: 100,
  isActive: true,
  description: 'x'.repeat(500),
  ...extra,
});

function mockFetch(res: { ok?: boolean; body?: unknown } | Error) {
  global.fetch = jest.fn(async () => {
    if (res instanceof Error) throw res;
    return { ok: res.ok ?? true, status: res.ok === false ? 500 : 200, json: async () => res.body };
  }) as unknown as typeof fetch;
}

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('vehicleListingSeed', () => {
  it('asks for one bounded, default-sorted page and tags it for purge-on-write', async () => {
    mockFetch({ body: { products: [row(1)], total: 1 } });
    await vehicleListingSeed('toyota-hilux-travo', 3);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toContain('/products/by-vehicle/toyota-hilux-travo?');
    const qs = new URL(url).searchParams;
    expect(Object.fromEntries(qs)).toEqual({ page: '3', limit: '12', sortBy: 'createdAt', order: 'desc' });
    expect(init.next).toEqual({ revalidate: 300, tags: ['product:list'] });
  });

  it('trims to card fields and keeps the total', async () => {
    mockFetch({ body: { products: [row(1)], total: 30 } });
    const seed = await vehicleListingSeed('x', 1);
    expect(seed).toMatchObject({ page: 1, total: 30 });
    expect(seed!.products[0]).not.toHaveProperty('description');
    expect(seed!.products[0]).toMatchObject({ _id: 'p1', slug: 'part-1' });
  });

  it('inlines only the image a card shows', async () => {
    mockFetch({ body: { products: [row(1, { images: [{ url: '/a.png' }, { url: '/b.png' }, { url: '/c.png' }] })], total: 1 } });
    const seed = await vehicleListingSeed('x', 1);
    expect(seed!.products[0].images).toEqual([{ url: '/a.png' }]);
  });

  it('never lets an inactive product into the HTML, and never more than a page', async () => {
    const rows = [row(0, { isActive: false }), ...Array.from({ length: 20 }, (_, i) => row(i + 1))];
    mockFetch({ body: { products: rows, total: 21 } });
    const seed = await vehicleListingSeed('x', 1);
    expect(seed!.products).toHaveLength(12);
    expect(seed!.products.map((p) => p._id)).not.toContain('p0');
  });

  it.each([
    ['a 5xx', { ok: false, body: {} }],
    ['a body with no product list', { body: { success: false } }],
    ['a network error', new Error('ECONNRESET')],
  ])('returns null — never throws — on %s', async (_label, res) => {
    mockFetch(res as never);
    await expect(vehicleListingSeed('x', 1)).resolves.toBeNull();
  });
});
