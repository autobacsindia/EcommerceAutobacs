import { cataloguePaths, createCatalogueApi } from '../src/api/catalogue';
import { createMockCatalogueApi } from '../src/api/catalogueMock';
import type { Http } from '../src/api/http';
import { EMPTY_SEO } from '../src/lib/catalogueForms';

jest.mock('expo-file-system', () => ({ File: class {}, UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 } }));

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  const upload = async (path: string, form: FormData, method = 'POST') => {
    calls.push({ method: `${method} multipart`, path, body: Object.fromEntries((form as unknown as { entries(): Iterable<[string, unknown]> }).entries()) });
    return answer;
  };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE'), upload } as unknown as Http, calls };
}

describe('catalogue: RV web’s own requests', () => {
  test('lists are bounded pages with server-side search, as on RV web', () => {
    expect(cataloguePaths.products(1, '', 'all')).toBe('/products/admin/list?page=1&limit=20');
    expect(cataloguePaths.products(2, ' venom led ', 'inactive')).toBe('/products/admin/list?page=2&limit=20&search=venom%20led&status=inactive');
    expect(cataloguePaths.brands(1, '', false)).toBe('/brands?page=1&limit=20&make=false&active=true');
    expect(cataloguePaths.brands(3, 'arb', true)).toBe('/brands?page=3&limit=20&make=false&search=arb');
    expect(cataloguePaths.vehicles(1, 'thar')).toBe('/vehicles/admin/all?page=1&limit=20&search=thar');
    expect(cataloguePaths.posts(1, 'all')).toBe('/media/admin/articles?page=1&limit=20&type=blog');
    expect(cataloguePaths.posts(2, 'draft')).toBe('/media/admin/articles?page=2&limit=20&type=blog&status=draft');
    expect(cataloguePaths.comments(1, 'false')).toBe('/media/admin/comments?page=1&limit=50&type=blog&approved=false');
    // Pickers: the same admin-scoped, uncached reads the web form uses.
    expect(cataloguePaths.brandOptions).toBe('/brands?make=false&active=true&limit=500');
    expect(cataloguePaths.categoriesAll(false)).toBe('/categories/admin/all?counts=false');
    expect(cataloguePaths.vehicleOptions).toBe('/vehicles/admin/list');
  });

  test('a product save is one JSON PUT of exactly the body; uploads are signed into the product’s folder', async () => {
    const { http, calls } = fakeHttp({});
    const api = createCatalogueApi({ http, isWeb: false });
    await api.saveProduct('p/1', { price: 100, productType: 'simple' });
    await api.productImageTarget('64b0f0f0f0f0f0f0f0f0f0f0', 'image/jpeg');
    await api.postCoverTarget('a1', 'image/png');
    await api.savePost('a1', { status: 'published' });
    await api.savePageSeo('/contact', { ...EMPTY_SEO, metaTitle: 'Contact' });
    await api.toggleComment('m1');
    expect(calls).toEqual([
      { method: 'PUT', path: '/products/p%2F1', body: { price: 100, productType: 'simple' } },
      { method: 'POST', path: '/uploads/signature', body: { folder: 'products', subId: '64b0f0f0f0f0f0f0f0f0f0f0', files: [{ contentType: 'image/jpeg' }] } },
      { method: 'POST', path: '/uploads/signature', body: { folder: 'articles', subId: 'a1', files: [{ contentType: 'image/png' }] } },
      { method: 'PUT', path: '/media/admin/articles/a1', body: { status: 'published' } },
      { method: 'PUT', path: '/page-seo/admin', body: { path: '/contact', seo: { ...EMPTY_SEO, metaTitle: 'Contact' } } },
      { method: 'PATCH', path: '/media/admin/comments/m1/approve', body: {} },
    ]);
  });

  test('brand / category / vehicle saves are multipart text fields like RV web (no picture → no file part)', async () => {
    const { http, calls } = fakeHttp({});
    const api = createCatalogueApi({ http, isWeb: false });
    await api.updateBrand('b1', { isActive: 'false' }, null);
    await api.createCategory({ name: 'X', slug: 'x' }, null);
    await api.updateVehicle('v1', { model: 'Hilux GR' }, null);
    expect(calls).toEqual([
      { method: 'PUT multipart', path: '/brands/b1', body: { isActive: 'false' } },
      { method: 'POST multipart', path: '/categories', body: { name: 'X', slug: 'x' } },
      { method: 'PUT multipart', path: '/vehicles/v1', body: { model: 'Hilux GR' } },
    ]);
  });

  test('answers are unwrapped the way RV web reads them; a missing list is an empty page', async () => {
    const api = createCatalogueApi({ http: fakeHttp({}).http, isWeb: false });
    await expect(api.products({ page: 2, search: '', status: 'all' })).resolves.toEqual({ products: [], page: 2, pages: 1, total: 0 });
    await expect(api.brands({ page: 1, search: '', inactiveToo: false })).resolves.toEqual({ brands: [], page: 1, pages: 1, total: 0 });
    await expect(api.posts({ page: 1, status: 'all' })).resolves.toEqual({ posts: [], page: 1, pages: 1, total: 0 });
    await expect(api.pageSeo()).resolves.toEqual([]);
    await expect(api.product('p1')).rejects.toThrow(/not found/);
    const listed = createCatalogueApi({ http: fakeHttp({ products: [{ _id: 'p' }], currentPage: 3, pages: 4, total: 70 }).http, isWeb: false });
    await expect(listed.products({ page: 3, search: '', status: 'all' })).resolves.toMatchObject({ page: 3, pages: 4, total: 70 });
  });
});

describe('catalogue demo data', () => {
  test('a save applies the same partial update and leaves the rest alone', async () => {
    const api = createMockCatalogueApi();
    const before = await api.product('p1');
    await api.saveProduct('p1', { stock: 'out' });
    const after = await api.product('p1');
    expect(after.stock).toBe('out');
    expect(after.seo).toEqual(before.seo);
    expect(after.price).toBe(before.price);
  });
  test('a duplicate post URL is a 409 with the server’s words', async () => {
    const api = createMockCatalogueApi();
    await expect(api.savePost('a2', { slug: 'monsoon-upgrades' })).rejects.toMatchObject({ status: 409, message: 'Another post already uses this URL.' });
  });
});
