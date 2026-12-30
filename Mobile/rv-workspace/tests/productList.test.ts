import { cataloguePaths, createCatalogueApi } from '../src/api/catalogue';
import { createMockCatalogueApi } from '../src/api/catalogueMock';
import type { Http } from '../src/api/http';
import { festivalSettingLabel, productUrl, SEO_REVIEW, seoReviewStatus, sizeClassLabel } from '../src/lib/catalogueForms';
import { computeSeoScore, productSeoScore, seoDataFromProduct, seoRating } from '../src/lib/seoScore';
// RV web's own file: the two must give the same number.
import { productSeoScore as webScore } from '../../../Front-end/web/src/lib/seoScore';

jest.mock('expo-file-system', () => ({ File: class {}, UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 } }));

describe('product list filters', () => {
  test('type and category go to the server; "all" sends nothing', async () => {
    expect(cataloguePaths.products(1, '', 'all', { type: 'all', category: '' })).toBe('/products/admin/list?page=1&limit=20');
    expect(cataloguePaths.products(2, 'led', 'active', { type: 'variable', category: 'c/1' }))
      .toBe('/products/admin/list?page=2&limit=20&search=led&status=active&productType=variable&category=c%2F1');
    const paths: string[] = [];
    const api = createCatalogueApi({ http: { get: async (p: string) => { paths.push(p); return { products: [], total: 0, pages: 1 }; } } as unknown as Http, isWeb: false });
    await api.products({ page: 1, search: '', status: 'all', filters: { category: 'c1' } });
    expect(paths).toEqual(['/products/admin/list?page=1&limit=20&category=c1']);
  });
  test('demo data: a main category also finds its subcategories’ products', async () => {
    const api = createMockCatalogueApi();
    const ids = async (filters: object) => (await api.products({ page: 1, search: '', status: 'all', filters })).products.map((p) => p._id);
    expect(await ids({ category: 'c1' })).toEqual(['p1']);
    expect(await ids({ category: 'c3' })).toEqual(['p2', 'p3']);
    expect(await ids({ type: 'variable' })).toEqual(['p3']);
  });
});

describe('product list facts use RV web’s words', () => {
  test('Diwali setting, SEO work, size class', () => {
    expect([null, { mode: 'none' as const }, { mode: 'custom' as const, percent: 7 }].map(festivalSettingLabel)).toEqual(['Automatic', 'No offer', 'Custom 7%']);
    expect(seoReviewStatus(null)).toBe('todo');
    expect(seoReviewStatus({ status: 'odd' as never })).toBe('todo');
    expect(SEO_REVIEW[seoReviewStatus({ status: 'done' })].label).toBe('Completed');
    expect(sizeClassLabel({})).toBe('Not set');
    expect(sizeClassLabel({ shippingClass: 'xl', shippingClassSource: 'auto' })).toBe('XL (automatic)');
    expect(sizeClassLabel({ shippingClass: 'small', shippingClassSource: 'manual' })).toBe('Small');
  });
  test('only a live product has a website page', () => {
    expect(productUrl({ slug: 'venom', isActive: true })).toBe('https://autobacsindia.com/products/venom');
    expect(productUrl({ slug: 'venom', isActive: false })).toBeNull();
    expect(productUrl({})).toBeNull();
  });
  test('the SEO score is RV web’s number', () => {
    const rich = {
      name: 'Lightforce Venom LED driving light 210 mm', slug: 'lightforce-venom-led', brand: 'Lightforce', categories: ['c1'], tags: ['a', 'b', 'c'],
      description: `<h2>About</h2><ul><li>${'word '.repeat(90)}</li></ul>`, shortDescription: 'x'.repeat(60), features: ['a', 'b', 'c'], whyChoose: ['a'],
      images: [{ url: 'u', public_id: 'p', alt: 'Light' }, { url: 'v', public_id: 'q' }],
    };
    for (const p of [{}, { name: 'Horn' }, rich]) expect(productSeoScore(p)).toBe(webScore(p));
    expect(productSeoScore(rich)).toBeGreaterThan(productSeoScore({}));
    expect(computeSeoScore(seoDataFromProduct(rich)).groups).toHaveLength(6);
    expect([70, 69, 39].map((n) => seoRating(n).label)).toEqual(['Good', 'Needs Work', 'Poor']);
  });
});
