import { cataloguePaths, type CatalogueApi, type CatalogueProduct } from '../src/api/catalogue';
import type { Coupon } from '../src/api/marketing';
import { linkChosen, linkQuestion, unlinkOne, type ChosenProduct } from '../src/catalogue/linkProducts';
import { StaleError } from '../src/lib/catalogueForms';
import { couponBody, couponChanges, couponDraftOf, couponMoved, couponSummary, EMPTY_COUPON, type CouponDraft } from '../src/lib/marketingForms';

function fake(brands: Record<string, string | undefined>) {
  const log: string[] = [];
  const api = {
    product: async (id: string) => ({ _id: id, brand: brands[id] } as CatalogueProduct),
    linkProducts: async (k: string, id: string, ids: string[]) => { log.push(`add ${k} ${id} ${ids.join()}`); return ids.length; },
    unlinkProduct: async (k: string, id: string, pid: string) => { log.push(`off ${k} ${id} ${pid}`); },
  } as unknown as CatalogueApi;
  return { api, log };
}
const A: ChosenProduct = { _id: 'a', name: 'Rack', brand: 'ARB' };
const B: ChosenProduct = { _id: 'b', name: 'Lamp' };

describe('products of a brand or a vehicle', () => {
  test('a brand change is said from and to, and refused when the brand moved meanwhile', async () => {
    expect(linkQuestion('brand', 'Ironman', [A, B])).toBe('Change the brand to Ironman: Rack (now ARB), Lamp (now no brand)?');
    const ok = fake({ a: 'arb', b: '' });
    await expect(linkChosen(ok.api, 'brand', 'br1', [A, B])).resolves.toBe(2);
    expect(ok.log).toEqual(['add brand br1 a,b']);
    const moved = fake({ a: 'Lightforce', b: '' });
    await expect(linkChosen(moved.api, 'brand', 'br1', [A, B])).rejects.toBeInstanceOf(StaleError);
    expect(moved.log).toEqual([]);
  });
  test('taking one off: only while it still has this brand; a vehicle needs no such check', async () => {
    const f = fake({ a: 'Other' });
    await expect(unlinkOne(f.api, 'brand', 'br1', 'ARB', 'a')).rejects.toBeInstanceOf(StaleError);
    await unlinkOne(f.api, 'vehicle', 'v1', 'Hilux', 'a');
    expect(f.log).toEqual(['off vehicle v1 a']);
  });
  test('nothing chosen or too many: nothing is sent', async () => {
    const f = fake({});
    await expect(linkChosen(f.api, 'brand', 'x', [])).resolves.toBe(0);
    await expect(linkChosen(f.api, 'brand', 'x', Array(21).fill(B))).rejects.toThrow('at most 20');
    expect(f.log).toEqual([]);
  });
  test('addresses', () => {
    expect(cataloguePaths.vehicleProducts('v1', 2, ' a&b ')).toBe('/vehicles/v1/products?page=2&limit=20&search=a%26b');
    expect(cataloguePaths.brandProducts('b1', 1)).toBe('/brands/b1/products?page=1&limit=20');
  });
});

describe('a coupon for chosen vehicles', () => {
  // The app writes "Today" for today's date, so the clock is fixed: the coupon below ends on 31 Dec.
  beforeAll(() => { jest.useFakeTimers({ now: Date.parse('2026-12-20T06:00:00.000Z') }); });
  afterAll(() => { jest.useRealTimers(); });

  const saved: Coupon = {
    _id: 'c1', code: 'HILUX5', type: 'percentage', value: 5, maxDiscountAmount: null, minCartValue: 0, visibility: 'public', usageLimit: 10, usedCount: 3, startsAt: null,
    expiresAt: '2026-12-31T18:29:07.000Z', isActive: true, description: 'Hilux parts', appliesTo: { vehicles: ['v1'], categories: ['cat1'], brandSlugs: ['arb'], products: ['p1'] },
  };
  const edit = (patch: Partial<CouponDraft>) => couponBody({ ...couponDraftOf(saved), ...patch }, saved).body!;
  test('the vehicles change; every other limit goes back as saved', () => {
    expect(edit({ vehicles: ['v2', 'v3'] }).appliesTo).toEqual({ vehicles: ['v2', 'v3'], categories: ['cat1'], brandSlugs: ['arb'], products: ['p1'] });
    expect(edit({ vehicles: [] }).appliesTo).toEqual({ vehicles: [], categories: ['cat1'], brandSlugs: ['arb'], products: ['p1'] });
    expect(couponSummary(couponBody({ ...EMPTY_COUPON, code: 'A', vehicles: ['v1'] }).body!)).toContain('only on parts for 1 chosen vehicle');
  });
  test('every change is said from and to; no change says nothing', () => {
    const name = (id: string) => ({ v1: 'Hilux', v2: 'Thar' })[id] ?? '?';
    expect(couponChanges(edit({}), saved)).toEqual([]);
    expect(couponChanges(edit({ value: '7', vehicles: ['v2'], minCartValue: '1500', usageLimit: '' }), saved, name)).toEqual([
      'discount from 5% to 7%', 'min cart value from none to ₹1,500', 'total uses from 10 to unlimited', 'vehicles from Hilux to Thar',
    ]);
    expect(couponChanges(edit({ type: 'fixed', value: '750' }), saved)).toEqual(['type from percentage to fixed amount', 'discount from 5% to ₹750']);
    expect(couponChanges(edit({ expires: { date: '', time: '' } }), saved)[0]).toMatch(/^end from 31 Dec.* to no end date$/);
  });
  test('someone else’s change is seen; a use of the coupon is not a change', () => {
    expect(couponMoved(saved, { ...saved, usedCount: 9 })).toBe(false);
    expect(couponMoved(saved, { ...saved, value: 6 })).toBe(true);
    expect(couponMoved(saved, { ...saved, isActive: false })).toBe(true);
    expect(couponMoved(saved, { ...saved, appliesTo: { ...saved.appliesTo, products: [] } })).toBe(true);
    expect(couponMoved(saved, { ...saved, expiresAt: '2026-12-31T18:29:40.000Z' })).toBe(true);
  });
});
