import { createProductsApi, productsPaths } from '../src/api/products';
import { createMockProductsApi } from '../src/api/productsMock';
import { checkEdit, draftOf, listPrice, parseAmount, saleRunning, saveQuestion, stockLabel, type PriceStockProduct } from '../src/lib/productEdit';
import { accessFor } from '../src/lib/roles';
import type { Http } from '../src/api/http';

const STOCK = ['in', 'low', 'out', 'backorder'];
const simple = (over: Partial<PriceStockProduct> = {}): PriceStockProduct => ({
  id: 'p1', name: 'Dash cam', slug: 'dash-cam', sku: null, brand: null, isActive: true, image: null, productType: 'simple',
  price: 1000, originalPrice: 1500, saleEndsAt: null, stock: 'in', priceMin: null, priceMax: null, variants: [], stockOptions: STOCK,
  updatedAt: '2026-12-01T00:00:00.000Z', ...over,
});
const variable = (): PriceStockProduct => simple({
  productType: 'variable', originalPrice: null,
  variants: [
    { id: 'v1', label: 'Black', sku: null, price: 1000, originalPrice: 1200, saleEndsAt: null, stock: 'in' },
    { id: 'v2', label: 'Red', sku: null, price: 1100, originalPrice: null, saleEndsAt: null, stock: 'low' },
  ],
});

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('product price + stock: the checks and the PATCH body', () => {
  test('amounts: rupees with at most 2 decimals', () => {
    expect(parseAmount('1250')).toBe(1250);
    expect(parseAmount(' 1,249.50 ')).toBe(1249.5);
    for (const bad of ['', 'abc', '12.345', '-5', '1e3', '12.', '.5']) expect(parseAmount(bad)).toBeNull();
  });

  test('nothing changed → nothing to send', () => {
    const p = simple();
    expect(checkEdit(p, draftOf(p))).toEqual({ errors: {}, changes: [], body: null });
    const v = variable();
    expect(checkEdit(v, draftOf(v)).body).toBeNull();
  });

  test('a simple product sends only the fields changed, as numbers, with the updatedAt loaded', () => {
    const p = simple();
    const d = draftOf(p);
    const r = checkEdit(p, { ...d, top: { ...d.top, price: '1250' } });
    expect(r.body).toEqual({ updatedAt: p.updatedAt, price: 1250 });
    expect(r.changes).toEqual(['Price ₹1,000 → ₹1,250']);
    expect(saveQuestion(r.changes)).toBe('Price ₹1,000 → ₹1,250. This changes the live website.');
    const s = checkEdit(p, { ...d, top: { ...d.top, stock: 'out' } });
    expect(s.body).toEqual({ updatedAt: p.updatedAt, stock: 'out' });
    expect(s.changes).toEqual(['Stock In stock → Out of stock']);
    // Typing the same amount another way is not a change.
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '1000.00', originalPrice: '1,500' } }).body).toBeNull();
  });

  test('clearing the was price sends null; adding one sends the number', () => {
    const p = simple();
    const d = draftOf(p);
    const cleared = checkEdit(p, { ...d, top: { ...d.top, originalPrice: '' } });
    expect(cleared.body).toEqual({ updatedAt: p.updatedAt, originalPrice: null });
    expect(cleared.changes).toEqual(['Was price ₹1,500 → removed']);
    const none = simple({ originalPrice: null });
    const added = checkEdit(none, { ...draftOf(none), top: { ...draftOf(none).top, originalPrice: '1800' } });
    expect(added.body).toEqual({ updatedAt: none.updatedAt, originalPrice: 1800 });
    // Empty stays empty: no field is sent for a was price that was never there.
    expect(checkEdit(none, draftOf(none)).body).toBeNull();
  });

  test('the was price must be higher than the price — against the values that will stand', () => {
    const p = simple();
    const d = draftOf(p);
    // Raising the price past the saved was price.
    const up = checkEdit(p, { ...d, top: { ...d.top, price: '1500' } });
    expect(up.body).toBeNull();
    expect(up.errors.originalPrice).toMatch(/must be higher/);
    // …fine once the was price is cleared or raised with it.
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '1500', originalPrice: '' } }).body).toEqual({ updatedAt: p.updatedAt, price: 1500, originalPrice: null });
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '1500', originalPrice: '1800' } }).body).toEqual({ updatedAt: p.updatedAt, price: 1500, originalPrice: 1800 });
    expect(checkEdit(p, { ...d, top: { ...d.top, originalPrice: '900' } }).errors.originalPrice).toMatch(/must be higher/);
    // A stock-only save is never blocked by a price pair the phone did not touch.
    const odd = simple({ price: 2000, originalPrice: 1500 });
    expect(checkEdit(odd, { ...draftOf(odd), top: { ...draftOf(odd).top, stock: 'low' } }).body).toEqual({ updatedAt: odd.updatedAt, stock: 'low' });
  });

  test('bad input is refused with a plain message and nothing is sent', () => {
    const p = simple();
    const d = draftOf(p);
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '' } })).toMatchObject({ body: null, errors: { price: 'The price cannot be empty.' } });
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '0' } }).errors.price).toMatch(/more than ₹0/);
    expect(checkEdit(p, { ...d, top: { ...d.top, price: '12.345' } }).errors.price).toMatch(/amount in rupees/);
    expect(checkEdit(p, { ...d, top: { ...d.top, originalPrice: 'x' } }).errors.originalPrice).toMatch(/amount in rupees/);
    expect(checkEdit(p, { ...d, top: { ...d.top, stock: 'plenty' } })).toMatchObject({ body: null, errors: { stock: 'Choose one of the stock choices.' } });
  });

  test('a product with models sends only `variants`, and only the models changed', () => {
    const p = variable();
    const d = draftOf(p);
    const r = checkEdit(p, { ...d, top: { ...d.top, price: '5' }, variants: { ...d.variants, v2: { ...d.variants.v2, price: '1150', stock: 'out' } } });
    expect(r.body).toEqual({ updatedAt: p.updatedAt, variants: [{ id: 'v2', price: 1150, stock: 'out' }] });
    expect(r.changes).toEqual(['Red: Price ₹1,100 → ₹1,150', 'Red: Stock Low stock → Out of stock']);
    const c = checkEdit(p, { ...d, variants: { ...d.variants, v1: { ...d.variants.v1, originalPrice: '' } } });
    expect(c.body).toEqual({ updatedAt: p.updatedAt, variants: [{ id: 'v1', originalPrice: null }] });
    // One model wrong → nothing is sent at all, and the error names that model.
    const bad = checkEdit(p, { ...d, variants: { v1: { ...d.variants.v1, price: '1300' }, v2: { ...d.variants.v2, stock: 'out' } } });
    expect(bad.body).toBeNull();
    expect(Object.keys(bad.errors)).toEqual(['v1:originalPrice']);
  });

  test('labels and notes', () => {
    expect(['in', 'low', 'out', 'backorder'].map(stockLabel)).toEqual(['In stock', 'Low stock', 'Out of stock', 'On backorder']);
    expect(stockLabel('preorder')).toBe('preorder');
    expect(stockLabel(null)).toBe('—');
    const now = Date.parse('2026-12-07T00:00:00Z');
    expect(saleRunning({ saleEndsAt: '2026-12-08T00:00:00Z' }, now)).toBe(true);
    expect(saleRunning({ saleEndsAt: '2026-12-06T00:00:00Z' }, now)).toBe(false);
    expect(saleRunning({ saleEndsAt: null, variants: [{ saleEndsAt: '2026-12-09T00:00:00Z' }] }, now)).toBe(true);
    expect(saleRunning({ saleEndsAt: null, variants: [] }, now)).toBe(false);
    expect(listPrice({ price: 3499, productType: 'variable', priceMin: 3499, priceMax: 4299 })).toBe('₹3,499 – ₹4,299');
    expect(listPrice({ price: 3499, productType: 'simple', priceMin: 1, priceMax: 2 })).toBe('₹3,499');
  });
});

describe('products: requests and access', () => {
  test('the list is one bounded page with a server-side search; the edit paths', () => {
    expect(productsPaths.list(1, '')).toBe('/products/admin/list?page=1&limit=20');
    expect(productsPaths.list(2, ' dash cam ')).toBe('/products/admin/list?page=2&limit=20&search=dash%20cam');
    expect(productsPaths.priceStock('a/b')).toBe('/products/a%2Fb/price-stock');
  });

  test('the save PATCHes exactly the body built, and reads the server’s answer', async () => {
    const p = simple();
    const { http, calls } = fakeHttp({ product: p, changed: true });
    const api = createProductsApi(http);
    await expect(api.savePriceStock('p1', { updatedAt: p.updatedAt, price: 1250 })).resolves.toEqual({ product: p, changed: true });
    await api.priceStock('p1');
    expect(calls).toEqual([
      { method: 'PATCH', path: '/products/p1/price-stock', body: { updatedAt: p.updatedAt, price: 1250 } },
      { method: 'GET', path: '/products/p1/price-stock', body: undefined },
    ]);
    await expect(createProductsApi(fakeHttp({}).http).list({ page: 3, search: '' })).resolves.toEqual({ products: [], page: 3, pages: 1, total: 0 });
    await expect(createProductsApi(fakeHttp({ products: [{ _id: 'x', name: 'X' }], total: 41, pages: 3, currentPage: 2 }).http).list({ page: 2, search: '' }))
      .resolves.toEqual({ products: [{ _id: 'x', name: 'X' }], page: 2, pages: 3, total: 41 });
  });

  test('demo: a stale updatedAt is refused (409); a fresh one saves and moves updatedAt', async () => {
    const api = createMockProductsApi();
    const p = await api.priceStock('pd1');
    await expect(api.savePriceStock('pd1', { updatedAt: '2020-01-01T00:00:00.000Z', price: 1 })).rejects.toMatchObject({ status: 409 });
    const same = await api.savePriceStock('pd1', { updatedAt: p.updatedAt, price: p.price });
    expect(same.changed).toBe(false);
    const saved = await api.savePriceStock('pd1', { updatedAt: p.updatedAt, stock: 'low' });
    expect(saved.changed).toBe(true);
    expect(saved.product.stock).toBe('low');
    expect(saved.product.updatedAt).not.toBe(p.updatedAt);
    await expect(api.savePriceStock('pd2', { updatedAt: (await api.priceStock('pd2')).updatedAt, price: 5 })).rejects.toMatchObject({ status: 400 });
  });

  test('who sees Products: the marketing team and the admin', () => {
    const staff = (team: 'marketing' | 'sales' | 'accounts') => ({ role: 'staff' as const, staff: { team, teamLabel: team, isHead: false, canSell: false } });
    expect(accessFor({ role: 'admin', staff: null }).productEdit).toBe(true);
    expect(accessFor(staff('marketing')).productEdit).toBe(true);
    expect(accessFor(staff('sales')).productEdit).toBe(false);
    expect(accessFor(staff('accounts')).productEdit).toBe(false);
  });
});
