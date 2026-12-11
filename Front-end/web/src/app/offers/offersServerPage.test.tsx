/**
 * app/offers/page.tsx — the server fetch that puts the first page of deals in the HTML.
 * (Named offersServerPage, not page.test: the client suite is OffersClient.test.tsx.)
 */
jest.mock('@/lib/server-api', () => ({ getServerApiBase: () => 'http://api.test/api/v1' }));
jest.mock('./OffersClient', () => ({ __esModule: true, default: () => null }));

import OffersPage from './page';

const backend = (body: unknown, ok = true) => {
  const fetchMock = jest.fn().mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};
const render = (searchParams: Record<string, string | string[]>) =>
  OffersPage({ searchParams: Promise.resolve(searchParams) }) as Promise<{ props: { initialData?: { products: unknown[] }; initialPage: number } }>;

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

describe('/offers server page', () => {
  it('fetches the page from the URL at the shared page size, cached under the product:list tag', async () => {
    const fetchMock = backend({ success: true, products: [{ _id: 'a', name: 'A' }], total: 30, pages: 2, currentPage: 2 });
    const el = await render({ page: '2' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test/api/v1/products/offers?page=2&limit=24',
      { next: { revalidate: 300, tags: ['product:list'] } },
    );
    expect(el.props.initialPage).toBe(2);
    expect(el.props.initialData?.products).toHaveLength(1);
  });

  it.each([[{}], [{ page: 'abc' }], [{ page: '-1' }], [{ page: ['3', '1'] }]])('%j is read as page 1', async (sp) => {
    const fetchMock = backend({ success: true, products: [] });
    const el = await render(sp);
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('page')).toBe('1');
    expect(el.props.initialPage).toBe(1);
  });

  it('a backend error or a network failure leaves the grid to fetch in the browser', async () => {
    backend({}, false);
    expect((await render({})).props.initialData).toBeUndefined();
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNRESET')) as unknown as typeof fetch;
    expect((await render({})).props.initialData).toBeUndefined();
  });
});
