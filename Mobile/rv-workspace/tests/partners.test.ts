import { createPartnersApi, partnerPaths } from '../src/api/partners';
import { createMockPartnersApi } from '../src/api/partnersMock';
import {
  ACCOUNT_TABS, LISTING_TABS, approveLinkBody, approveNewBody, bpToPct, inventorySpecs, marginRuleProblem, moveLabel, overrideFields, paiseText, pctText,
  productFormFrom, productFormProblem, togglePhoto, typedPrice,
} from '../src/lib/partners';
import type { PartnersApi } from '../src/api/partners';
import type { Http } from '../src/api/http';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('supplier partners: the web panel’s own requests', () => {
  test('lists are keyset pages by status', () => {
    expect(partnerPaths.accounts('in_review')).toBe('/procurement/partners/accounts?status=in_review');
    expect(partnerPaths.accounts('approved', 'abc/1')).toBe('/procurement/partners/accounts?status=approved&after=abc%2F1');
    expect(partnerPaths.listings('submitted')).toBe('/procurement/partners/listings?status=submitted');
    expect(partnerPaths.stock('')).toBe('/procurement/partners/stock');
    expect(partnerPaths.stock('low', 'c2')).toBe('/procurement/partners/stock?stock=low&after=c2');
    expect(partnerPaths.priceReviews('pending')).toBe('/procurement/partners/price-reviews?status=pending');
  });

  test('decisions send exactly what RV web sends', async () => {
    const { http, calls } = fakeHttp({ account: { id: 'a1' }, review: { id: 'r1' } });
    const api = createPartnersApi(http);
    await api.approveAccount('a/1', { mode: 'new' });
    await api.approveAccount('a1', { mode: 'link', supplierId: 's9', copyBank: true });
    await api.accountAction('a1', 'request-changes', 'Clearer GST photo please');
    await api.accountAction('a1', 'unsuspend', '');
    await api.listingAction('l1', 'reject', 'We already sell this');
    await api.applyPrice('r1', { price: 3035 });
    await api.applyPrice('r1', { price: 2900, ...overrideFields(true, ' festival offer ') });
    await api.keepPrice('r1', overrideFields(false, 'ignored'));
    expect(calls).toEqual([
      { method: 'POST', path: '/procurement/partners/accounts/a%2F1/approve', body: { mode: 'new' } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/approve', body: { mode: 'link', supplierId: 's9', copyBank: true } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/request-changes', body: { note: 'Clearer GST photo please' } },
      { method: 'POST', path: '/procurement/partners/accounts/a1/unsuspend', body: { note: '' } },
      { method: 'POST', path: '/procurement/partners/listings/l1/reject', body: { note: 'We already sell this' } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/apply', body: { price: 3035 } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/apply', body: { price: 2900, override: true, overrideReason: 'festival offer' } },
      { method: 'POST', path: '/procurement/partners/price-reviews/r1/keep', body: {} },
    ]);
  });

  test('an empty answer is an empty page', async () => {
    const api = createPartnersApi(fakeHttp({}).http);
    await expect(api.accounts('approved', null)).resolves.toEqual({ items: [], nextCursor: null });
    await expect(api.priceReviews('pending', null)).resolves.toEqual({ items: [], nextCursor: null });
  });
});

describe('supplier partners: formatting only, no price maths', () => {
  test('the server’s paise and basis points are printed, never recalculated', () => {
    expect(paiseText(180000)).toBe('₹1,800');
    expect(paiseText(199950)).toBe('₹1,999.5');
    expect(paiseText(null)).toBe('—');
    expect(pctText(3000)).toBe('30%');
    expect(pctText(1250)).toBe('12.5%');
    expect(pctText(-340)).toBe('-3.4%');
    expect(pctText(undefined)).toBe('—');
  });

  test('a typed price is only checked for shape — whole rupees — before it is sent', () => {
    expect(typedPrice('3035')).toBe(3035);
    expect(typedPrice(' ₹3,035 ')).toBe(3035);
    expect(typedPrice('3035.50')).toBeNull();
    expect(typedPrice('0')).toBeNull();
    expect(typedPrice('-5')).toBeNull();
    expect(typedPrice('')).toBeNull();
    expect(typedPrice('abc')).toBeNull();
  });

  test('tabs and stock lines read as on RV web', () => {
    expect(ACCOUNT_TABS.map((t) => t.value)).toEqual(['approved', 'in_review', 'changes_requested', 'suspended', 'rejected']);
    expect(LISTING_TABS.map((t) => t.value)).toEqual(['submitted', 'changes_requested', 'live', 'rejected', 'withdrawn']);
    expect(moveLabel({ reason: 'received', delta: 10, variantName: '', qtyAfter: 14 })).toBe('Received +10 → 14');
    expect(moveLabel({ reason: 'sold', delta: -2, variantName: 'Black', qtyAfter: 3 })).toBe('Sold -2 (Black) → 3');
  });
});

describe('supplier partners demo: a decision is taken once', () => {
  test('a price below the floor is refused until a reason is given; a second press is a 409', async () => {
    const api = createMockPartnersApi();
    await expect(api.applyPrice('pr1', { price: 11000 })).rejects.toMatchObject({ status: 422, code: 'BELOW_COST' });
    await expect(api.applyPrice('pr1', { price: 12500 })).rejects.toMatchObject({ status: 422, code: 'BELOW_FLOOR' });
    await expect(api.applyPrice('pr1', { price: 12500, override: true, overrideReason: 'ok' })).rejects.toMatchObject({ code: 'BELOW_FLOOR' });
    expect((await api.priceReviews('pending', null)).items).toHaveLength(1);
    const done = await api.applyPrice('pr1', { price: 12500, ...overrideFields(true, 'Clearing old stock') });
    expect(done).toMatchObject({ status: 'applied', decidedPrice: 12500, note: 'Below floor: Clearing old stock' });
    expect(done).not.toHaveProperty('floorPrice');
    await expect(api.keepPrice('pr1', {})).rejects.toMatchObject({ status: 409 });
    expect((await api.counts()).priceReviews).toBe(0);
  });

  test('approving a supplier twice is refused; ask-to-fix needs words', async () => {
    const api = createMockPartnersApi();
    const r = await api.approveAccount('pa1', { mode: 'link', supplierId: 's1', copyBank: true });
    expect(r).toMatchObject({ bankChanged: true, account: { status: 'approved', supplierId: 's1' } });
    await expect(api.approveAccount('pa1', { mode: 'new' })).rejects.toMatchObject({ status: 409 });
    await expect(api.listingAction('pl1', 'request-changes', ' ')).rejects.toMatchObject({ status: 400 });
    await api.listingAction('pl1', 'reject', 'Duplicate of ours');
    await expect(api.listingAction('pl1', 'reject', 'again please')).rejects.toMatchObject({ status: 409 });
  });
});

/** A fresh demo server, so these do not depend on what the tests above decided. */
function freshDemo(): PartnersApi {
  let api!: PartnersApi;
  jest.isolateModules(() => { api = (jest.requireActual('../src/api/partnersMock') as typeof import('../src/api/partnersMock')).createMockPartnersApi(); });
  return api;
}

describe('approving a supplier’s product', () => {
  const listing = {
    rev: 3, title: 'LED fog lamp pair', description: 'Pair of 55W LED fog lamps.', brand: 'Hella', partNumber: 'HL-2291',
    specs: [{ label: 'Power', value: '55 W' }, { label: 'warranty', value: '1 year' }],
    inventory: {
      sku: '', barcode: '', hsnCode: '', mrpPaise: null, warrantyMonths: 12, warrantyNote: 'on LEDs', weightGrams: 1400, lengthMm: 220, widthMm: 160, heightMm: 120,
      fitment: [{ make: 'Toyota', model: 'Hilux', yearFrom: 2021, yearTo: null }], variants: [],
    },
  };

  test('the website form starts from the supplier’s words (RV web’s prefill)', () => {
    expect(inventorySpecs(listing.inventory)).toEqual([
      { key: 'Warranty', value: '12 months (on LEDs)' }, { key: 'Weight', value: '1.4 kg' }, { key: 'Size', value: '220 × 160 × 120 mm' }, { key: 'Fits', value: 'Toyota Hilux 2021 on' },
    ]);
    expect(inventorySpecs(undefined)).toEqual([]);
    const f = productFormFrom(listing);
    expect(f).toMatchObject({ name: 'LED fog lamp pair', brand: 'Hella', sku: 'HL-2291', categories: [], shortDescription: '' });
    // The supplier already wrote a warranty line: theirs stays, ours is not added twice.
    expect(f.specifications.map((s) => s.key)).toEqual(['Power', 'warranty', 'Weight', 'Size', 'Fits']);
    expect(productFormProblem(f)).toBe('Pick a category.');
    expect(productFormProblem({ ...f, categories: ['c1'] })).toBe('');
    expect(productFormProblem({ ...f, categories: ['c1'], name: 'ab' })).toMatch(/name/);
    expect(productFormProblem({ ...f, categories: ['c1'], description: 'short' })).toMatch(/Description/);
    expect(togglePhoto([0, 2], 1)).toEqual([0, 1, 2]);
    expect(togglePhoto([0, 1, 2], 1)).toEqual([0, 2]);
  });

  test('the bodies are RV web’s, with the listing’s `rev`; override fields only when ticked', async () => {
    const form = { ...productFormFrom(listing), categories: ['c1'] };
    const { http, calls } = fakeHttp({ listing: { id: 'l1' }, product: { id: 'p1' }, created: true, pricing: { suggestedPrice: 3035 } });
    const api = createPartnersApi(http);
    await api.quoteListing('l/1', { categories: ['c1'], price: 3035 });
    await expect(api.approveNew('l1', approveNewBody(listing, form, 3035, { keepHidden: false, imageIndexes: [0, 2], drivesStock: true, allow: false, reason: 'ignored' })))
      .resolves.toEqual({ listing: { id: 'l1' }, product: { id: 'p1' }, created: true });
    await api.approveLink('l1', approveLinkBody(listing, 'p4', { newPrice: null, allow: false, reason: '' }));
    await api.approveLink('l1', approveLinkBody(listing, 'p4', { newPrice: 2300, allow: true, reason: ' festival offer ' }));
    expect(calls).toEqual([
      { method: 'POST', path: '/procurement/partners/listings/l%2F1/quote', body: { categories: ['c1'], price: 3035 } },
      { method: 'POST', path: '/procurement/partners/listings/l1/approve-new', body: { rev: 3, product: form, price: 3035, keepHidden: false, imageIndexes: [0, 2], drivesStock: true } },
      { method: 'POST', path: '/procurement/partners/listings/l1/approve-link', body: { rev: 3, productId: 'p4', setPrice: false } },
      { method: 'POST', path: '/procurement/partners/listings/l1/approve-link', body: { rev: 3, productId: 'p4', setPrice: true, price: 2300, override: true, overrideReason: 'festival offer' } },
    ]);
    expect(api.listingImageUrl('l/1', 2)).toBe('/api/v1/procurement/partners/listings/l%2F1/images/2');
  });

  test('demo server: a stale version, a price under cost or under the floor all change nothing', async () => {
    const api = freshDemo();
    const l = await api.listing('pl1');
    const form = { ...productFormFrom(l), categories: ['c1'] };
    const o = { keepHidden: true, imageIndexes: [0], drivesStock: true, allow: false, reason: '' };
    await expect(api.approveNew('pl1', approveNewBody({ rev: l.rev - 1 }, form, 3035, o))).rejects.toMatchObject({ status: 409, code: 'LISTING_CHANGED' });
    await expect(api.approveNew('pl1', approveNewBody(l, form, 2000, o))).rejects.toMatchObject({ status: 422, code: 'BELOW_COST' });
    await expect(api.approveNew('pl1', approveNewBody(l, form, 2200, o))).rejects.toMatchObject({ status: 422, code: 'BELOW_FLOOR' });
    await expect(api.approveNew('pl1', approveNewBody(l, { ...form, categories: [] }, 3035, o))).rejects.toMatchObject({ status: 400 });
    expect((await api.listing('pl1')).status).toBe('submitted');
    // The server's figures for a typed price — the phone prints them, it does not work them out.
    expect(await api.quoteListing('pl1', { categories: ['c1'], price: 2200 })).toMatchObject({ suggestedPrice: 3035, currentPrice: 2200, currentBelowFloor: true, currentBelowCost: false });
    expect(await api.quoteListing('pl1', { categories: [], price: null })).not.toHaveProperty('currentPrice');

    const done = await api.approveNew('pl1', approveNewBody(l, form, 2200, { ...o, allow: true, reason: 'Opening offer' }));
    expect(done).toMatchObject({ created: true, product: { price: 2200, isActive: false }, listing: { status: 'live' } });
    // A second press returns the same product; nothing is made twice.
    await expect(api.approveNew('pl1', approveNewBody(l, form, 9999, o))).resolves.toMatchObject({ created: false, product: { price: 2200 } });
    await expect(api.listingAction('pl1', 'reject', 'too late now')).rejects.toMatchObject({ status: 409 });
    expect((await api.counts()).listings).toBe(0);
  });

  test('demo server: linking checks the price customers will pay, even when it is not changed', async () => {
    const api = freshDemo();
    const l = await api.listing('pl1');
    await expect(api.approveLink('pl1', approveLinkBody(l, 'p4', { newPrice: 2300, allow: false, reason: '' }))).rejects.toMatchObject({ code: 'BELOW_FLOOR' });
    const done = await api.approveLink('pl1', approveLinkBody(l, 'p4', { newPrice: null, allow: false, reason: '' }));
    expect(done).toMatchObject({ created: false, product: { id: 'p4', price: 3199 } });
    await expect(api.approveLink('pl1', approveLinkBody(l, 'other', { newPrice: null, allow: false, reason: '' }))).rejects.toMatchObject({ status: 409 });
  });
});

describe('margin rules', () => {
  test('the percents go exactly as typed; removing a rule is a DELETE', async () => {
    const { http, calls } = fakeHttp({ rules: { builtIn: { targetBp: 3000, floorBp: 1000 }, default: null, categories: [] } });
    const api = createPartnersApi(http);
    await api.setMarginRule({ categoryId: null, targetPct: '27.5', floorPct: '10' });
    await api.setMarginRule({ categoryId: 'c1', targetPct: '35', floorPct: '15' });
    await expect(api.deleteMarginRule('c/1')).resolves.toMatchObject({ categories: [] });
    expect(calls).toEqual([
      { method: 'PUT', path: '/procurement/partners/margin-rules', body: { categoryId: null, targetPct: '27.5', floorPct: '10' } },
      { method: 'PUT', path: '/procurement/partners/margin-rules', body: { categoryId: 'c1', targetPct: '35', floorPct: '15' } },
      { method: 'DELETE', path: '/procurement/partners/margin-rules/c%2F1', body: undefined },
    ]);
  });

  test('0–90%, at most two decimals, lowest not above the target', () => {
    expect(bpToPct(3000)).toBe('30');
    expect(bpToPct(2750)).toBe('27.5');
    for (const [t, f] of [['30', '10'], ['27.5', '10.25'], ['90', '90'], ['0', '0'], [' 30 ', '10']]) expect(marginRuleProblem(t, f)).toBe('');
    for (const [t, f] of [['', '10'], ['30', ''], ['91', '10'], ['30', '31'], ['30.123', '10'], ['-5', '1'], ['abc', '1'], ['100', '10']]) expect(marginRuleProblem(t, f)).not.toBe('');
  });

  test('categories are read page by page, ten pages at most', async () => {
    const paths: string[] = [];
    const http = { get: async (path: string) => { paths.push(path); return { categories: [{ _id: `c${paths.length}`, name: `Cat ${paths.length}` }], pagination: { pages: 40 } }; } } as unknown as Http;
    const cats = await createPartnersApi(http).categories();
    expect(paths).toEqual(['/categories', ...Array.from({ length: 9 }, (_, i) => `/categories?page=${i + 2}`)]);
    expect(cats[0]).toEqual({ id: 'c1', name: 'Cat 1' });
  });

  test('demo server: what is shown after a save is its own rule set', async () => {
    const api = freshDemo();
    await expect(api.setMarginRule({ categoryId: null, targetPct: '10', floorPct: '20' })).rejects.toMatchObject({ status: 400 });
    await expect(api.setMarginRule({ categoryId: null, targetPct: '95', floorPct: '20' })).rejects.toMatchObject({ status: 400 });
    expect((await api.marginRules()).default).toMatchObject({ targetBp: 3000, floorBp: 1000 });
    expect((await api.setMarginRule({ categoryId: null, targetPct: '27.5', floorPct: '12' })).default).toMatchObject({ targetBp: 2750, floorBp: 1200 });
    const added = await api.setMarginRule({ categoryId: 'c2', targetPct: '40', floorPct: '20' });
    expect(added.categories.map((c) => [c.categoryName, c.targetBp])).toEqual([['Lighting', 3500], ['Roof racks', 4000]]);
    await expect(api.setMarginRule({ categoryId: 'nope', targetPct: '40', floorPct: '20' })).rejects.toMatchObject({ status: 404 });
    expect((await api.deleteMarginRule('c2')).categories.map((c) => c.categoryId)).toEqual(['c1']);
  });
});
