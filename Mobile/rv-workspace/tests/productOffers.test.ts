import { cataloguePaths, createCatalogueApi, type CatalogueApi, type CatalogueProduct } from '../src/api/catalogue';
import type { Http } from '../src/api/http';
import { saveWithOldLink } from '../src/catalogue/saveProduct';
import { productDraftOf, type ProductDraft } from '../src/lib/catalogueForms';
import { bulkQuestion, bulkResult, choiceLabel, festivalDraftOf, festivalOnProductOnly, festivalSave, festivalState, linkMode, parsePercent } from '../src/lib/productOffers';

const one = (over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  _id: 'p1', name: 'Rack', productType: 'simple', price: 100, stock: 'in', isActive: true, images: [], festivalOfferSetting: null, ...over,
} as CatalogueProduct);
const many = (over: Partial<CatalogueProduct> = {}) => one({
  productType: 'variable', variants: [{ _id: 'm1', label: 'Thar', price: 100, stock: 'in' }, { _id: 'm2', label: 'Jimny', price: 200, stock: 'in' }],
  festivalOfferVariantSettings: [{ variantId: 'm2', mode: 'custom', percent: 7 }], ...over,
} as Partial<CatalogueProduct>);

describe('Diwali offer', () => {
  test('whole numbers 1 to 30 only', () => {
    expect(['1', ' 30 ', '7'].map(parsePercent)).toEqual([1, 30, 7]);
    expect(['', '0', '31', '2.5', '-3', '5%'].map(parsePercent)).toEqual([null, null, null, null, null, null]);
  });
  test('one price: nothing to send until it changes; the change is said from and to', () => {
    const p = one();
    expect(festivalSave(festivalDraftOf(p), p)).toEqual({ choice: null, error: '', changes: [] });
    const r = festivalSave({ mode: 'custom', percent: '5', models: {} }, p);
    expect(r.choice).toEqual({ mode: 'custom', percent: 5, variants: [] });
    expect(r.changes[0]).toMatch(/^Diwali offer from Automatic to .*5%/);
    expect(festivalSave({ mode: 'custom', percent: '50', models: {} }, p)).toMatchObject({ choice: null, error: expect.stringMatching(/1 to 30/) });
    expect(festivalOnProductOnly(p)).toBe(true);
  });
  test('models: every model goes back, so another model’s own offer is not lost', () => {
    const p = many();
    const d = festivalDraftOf(p);
    const r = festivalSave({ ...d, models: { ...d.models, m1: { mode: 'none', percent: '' } } }, p);
    expect(r.choice).toEqual({ mode: 'auto', variants: [{ variantId: 'm1', mode: 'none' }, { variantId: 'm2', mode: 'custom', percent: 7 }] });
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatch(/^Thar from Same as product to/);
    expect(festivalSave({ ...d, models: { ...d.models, m2: { mode: 'custom', percent: '' } } }, p).error).toMatch(/^Jimny/);
    expect(festivalOnProductOnly(p)).toBe(false);
  });
  test('the guard sees someone else’s change to the offer or the models, and nothing else', () => {
    expect(festivalState(many({ name: 'Other', price: 5 }))).toBe(festivalState(many()));
    expect(festivalState(many({ festivalOfferSetting: { mode: 'none' } }))).not.toBe(festivalState(many()));
    expect(festivalState(many({ festivalOfferVariantSettings: [] }))).not.toBe(festivalState(many()));
    expect(festivalState(many({ variants: many().variants?.slice(0, 1) }))).not.toBe(festivalState(many()));
  });
});

describe('many products', () => {
  test('the question says what they have now and what they get; the answer is the server’s', () => {
    const q = bulkQuestion('Diwali offer', ['Automatic', 'Automatic', 'Custom 7%'], choiceLabel('none', null));
    expect(q).toMatch(/3 products from Automatic \(2\), Custom 7% \(1\) to /);
    expect(bulkResult({ requested: 3, updated: 1, unchanged: 1, notFound: ['x'] })).toBe('1 updated, 1 already set, 1 could not be found');
  });
  test('requests: percent only with custom, cursor and class in the address', async () => {
    const calls: unknown[] = [];
    const http = { patch: async (path: string, body: unknown) => { calls.push([path, body]); return { updated: 1 }; } } as unknown as Http;
    const api = createCatalogueApi({ http, isWeb: false });
    await expect(api.setFestivalOffers(['a'], 'none', 5)).resolves.toEqual({ requested: 0, updated: 1, unchanged: 0, notFound: [] });
    await api.setFestivalOffers(['a'], 'custom', 5);
    await api.setSizeClasses(['a'], 'auto');
    expect(calls).toEqual([
      ['/products/festival-offer-setting', { productIds: ['a'], mode: 'none' }],
      ['/products/festival-offer-setting', { productIds: ['a'], mode: 'custom', percent: 5 }],
      ['/products/shipping-class', { productIds: ['a'], shippingClass: 'auto' }],
    ]);
    expect(cataloguePaths.sizeClassList('none', 'c&1')).toBe('/products/admin/shipping-class?class=none&limit=50&cursor=c%261');
    expect(cataloguePaths.festivalExceptions('', null)).toBe('/products/admin/festival-offer-exceptions?limit=50');
  });
});

describe('the old link', () => {
  const run = async (patch: Partial<ProductDraft>, link: string | null | undefined, fail = false) => {
    const log: string[] = [];
    const p = one({ isActive: false });
    const api = {
      product: async () => p, saveProduct: async () => { log.push('product'); },
      setProductRedirect: async (_: string, to: string | null) => { if (fail) throw new Error('That product is off.'); log.push(`link ${to}`); },
    } as unknown as CatalogueApi;
    const err = await saveWithOldLink(api, 'p1', { ...productDraftOf(p), ...patch }, p, async () => ({ url: '', publicId: '' }), link, () => log.push('kept')).then(() => '', (e: Error) => e.message);
    return { log, err };
  };
  test('where it points', () => {
    expect([null, '/products/x', '/categories/y'].map(linkMode)).toEqual(['default', 'product', 'category']);
  });
  test('product first, then the link; each alone when only it changed', async () => {
    expect((await run({ price: '5' }, '/products/x')).log).toEqual(['product', 'link /products/x']);
    expect((await run({}, null)).log).toEqual(['link null']);
    expect((await run({ price: '5' }, undefined)).log).toEqual(['product']);
  });
  test('only the link failed: says the product is saved', async () => {
    const r = await run({ price: '5' }, '/products/x', true);
    expect(r.log).toEqual(['product', 'kept']);
    expect(r.err).toBe('The product is saved, but the old-link choice was not: That product is off.');
    expect((await run({}, '/products/x', true)).err).toBe('That product is off.');
  });
  test('a mistake in the form sends neither', async () => {
    const r = await run({ price: 'x' }, '/products/x');
    expect(r.log).toEqual([]);
  });
});
