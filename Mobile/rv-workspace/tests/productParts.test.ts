import type { CatalogueApi, CatalogueProduct, ProductBody } from '../src/api/catalogue';
import { createNewProduct, saveProductChanges } from '../src/catalogue/saveProduct';
import {
  descriptionForEditing, mergeVehicles, newProductBody, newProductDraft, newProductSummary, productBody, productDraftOf, productSummary, StaleError, type ProductDraft,
} from '../src/lib/catalogueForms';
import { attributeNameOf, modelErrors, modelsLocked, newModel, sizeError, yearsBody, yearsError } from '../src/lib/productParts';

const NOW = Date.parse('2026-12-20T06:00:00.000Z');

const simple = (over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  _id: 'p1', name: 'Venom LED light', productType: 'simple', price: 38999, originalPrice: 42999, stock: 'in', isActive: true, brand: 'Lightforce', slug: 'venom', sku: 'LF-1',
  description: '<p>Long words</p>', shortDescription: 'Bright.', categories: [{ _id: 'c2', name: 'LED' }],
  compatibleVehicles: [{ _id: 'v1', make: 'Toyota', model: 'Hilux' }, { _id: 'v2', make: 'Mahindra', model: 'Thar' }], vehicleFitYears: [{ vehicle: 'v1', yearFrom: 2016, yearTo: null }],
  images: [{ url: 'https://cdn/a.jpg', public_id: 'a', isPrimary: true }], tags: ['led', 'light'], features: ['Bright'], whyChoose: ['Strong'], packageContents: ['1 lamp'],
  specifications: [{ key: 'Watts', value: '60' }], isFeatured: false, isFastMoving: true, isOfferFeatured: false, packingFee: null,
  returnPolicy: { returnable: false, cancellable: true, nonReturnReason: 'electrical' }, shippingSize: { weightKg: 2, lengthCm: 30, breadthCm: 20, heightCm: 10 },
  listedSize: { weightKg: null, sourceUrl: 'https://maker.example/x', estimated: true }, shippingClass: 'small', shippingClassSource: 'manual', ...over,
});
const V1 = { _id: 'm1', wpVariationId: 77, label: 'Thar', attributes: [{ name: 'models', option: 'Thar' }, { name: 'colour', option: 'Black' }], price: 18000, originalPrice: 21000, salePrice: 17500, stock: 'in' as const, sku: 'RR-T', imageKey: 'pic-thar' };
const V2 = { _id: 'm2', label: 'Jimny', attributes: [{ name: 'models', option: 'Jimny' }], price: 19500, originalPrice: null, stock: 'low' as const };
const variable = (over: Partial<CatalogueProduct> = {}) => simple({ productType: 'variable', price: 18000, originalPrice: null, variants: [V1, V2], ...over });
const body = (p: CatalogueProduct, patch: Partial<ProductDraft>) => productBody({ ...productDraftOf(p), ...patch }, p, NOW);
const withModel = (p: CatalogueProduct, i: number, patch: object) => productDraftOf(p).models.map((m, n) => (n === i ? { ...m, ...patch } : m));

describe('a field the phone was not asked to change is never sent', () => {
  test('every field, one at a time, simple product', () => {
    const cases: [Partial<ProductDraft>, ProductBody][] = [
      [{ slug: 'venom-led' }, { slug: 'venom-led' }],
      [{ sku: 'LF-2' }, { sku: 'LF-2' }],
      [{ tags: 'led,light, 4x4' }, { tags: ['led', 'light', '4x4'] }],
      [{ features: ['Bright', '  ', 'Long '] }, { features: ['Bright', 'Long'] }],
      [{ whyChoose: [] }, { whyChoose: [] }],
      [{ packageContents: ['2 lamps'] }, { packageContents: ['2 lamps'] }],
      [{ specs: [{ key: 'Watts', value: '70' }] }, { specifications: [{ key: 'Watts', value: '70' }] }],
      [{ isFeatured: true }, { isFeatured: true }],
      [{ isFastMoving: false }, { isFastMoving: false }],
      [{ packingFee: '1,250' }, { packingFee: 1250 }],
      [{ returnable: true }, { returnPolicy: { returnable: true, cancellable: true, nonReturnReason: null } }],
      [{ cancellable: false }, { returnPolicy: { returnable: false, cancellable: false, nonReturnReason: 'electrical' } }],
      [{ shippingSize: { weightKg: '3', lengthCm: '30', breadthCm: '20', heightCm: '' } }, { shippingSize: { weightKg: 3, lengthCm: 30, breadthCm: 20, heightCm: null } }],
      [{ shippingClass: '' }, { shippingClass: '' }],
      [{ years: { v1: { from: '2016', to: '2020' } } }, { vehicleFitYears: [{ vehicle: 'v1', yearFrom: 2016, yearTo: 2020 }] }],
    ];
    for (const [patch, want] of cases) expect(body(simple(), patch).body).toEqual(want);
    expect(body(simple(), {}).body).toBeNull();
    expect(body(simple(), { shippingSize: { ...productDraftOf(simple()).shippingSize }, packingFee: ' ' }).body).toBeNull();
  });
  test('the same fields on a product with models never carry the type or the models', () => {
    for (const patch of [{ slug: 'x' }, { tags: 'a' }, { name: 'Other name' }, { packingFee: '10' }, { isFeatured: true }] as Partial<ProductDraft>[]) {
      const b = body(variable(), patch).body as ProductBody;
      expect(Object.keys(b)).toHaveLength(1);
      expect('productType' in b || 'variants' in b || 'price' in b).toBe(false);
    }
    // The hidden one-price boxes of a product with models are never sent.
    expect(body(variable(), { price: '5', originalPrice: '9', saleEnds: { date: '2026-12-30', time: '10:00' } }).body).toBeNull();
  });
  test('unpicking a vehicle sends only the vehicles: the server drops its years', () => {
    expect(body(simple(), { vehicles: ['v2'] }).body).toEqual({ compatibleVehicles: ['v2'] });
  });
});

describe('models', () => {
  test('one price change sends every model back whole: ids, old shop link, photo, sale price, second attribute', () => {
    const r = body(variable(), { models: withModel(variable(), 1, { price: '18,900' }) });
    expect(r.body).toEqual({
      productType: 'variable',
      variants: [
        { _id: 'm1', wpVariationId: 77, label: 'Thar', attributes: V1.attributes, price: 18000, originalPrice: 21000, salePrice: 17500, stock: 'in', sku: 'RR-T', imageKey: 'pic-thar' },
        { _id: 'm2', label: 'Jimny', attributes: V2.attributes, price: 18900, originalPrice: null, stock: 'low' },
      ],
    });
    expect(productSummary(r.body as ProductBody, variable())).toBe('Jimny price from ₹19500 to ₹18900');
    expect(r.guard).toEqual(expect.arrayContaining(['models', 'type']));
  });
  test('rename, new model, a blank row, and the option name', () => {
    const p = variable();
    const added = { ...newModel(), label: 'Gurkha', price: '20000', originalPrice: '22000' };
    const r = body(p, { attributeName: 'car', models: [...withModel(p, 0, { label: 'Thar Roxx' }), added, newModel()] });
    const v = (r.body as ProductBody).variants ?? [];
    expect(v).toHaveLength(3);
    expect(v[0]).toMatchObject({ _id: 'm1', label: 'Thar Roxx', attributes: [{ name: 'car', option: 'Thar Roxx' }, { name: 'colour', option: 'Black' }], price: 18000 });
    expect(v[2]).toEqual({ label: 'Gurkha', attributes: [{ name: 'car', option: 'Gurkha' }], price: 20000, originalPrice: 22000, stock: 'in' });
    expect(productSummary(r.body as ProductBody, p)).toContain('new model Gurkha at ₹20000 (MRP ₹22000)');
    expect(body(p, { models: [...productDraftOf(p).models, newModel()] }).body).toBeNull();
    expect(attributeNameOf({})).toBe('models');
  });
  test('mistakes are refused, on the model that has them', () => {
    const p = variable();
    const bad = withModel(p, 1, { label: '', price: 'x' });
    expect(body(p, { models: bad }).errors.models).toMatch(/marked/);
    expect(modelErrors(bad)).toEqual({ m2: { label: expect.any(String), price: expect.any(String) } });
    expect(modelErrors(withModel(p, 0, { originalPrice: '18000' })).m1.originalPrice).toMatch(/higher/);
    // A saved model nobody touched is never judged.
    expect(modelErrors(productDraftOf(variable({ variants: [{ ...V1, originalPrice: 5 }] })).models)).toEqual({});
  });
  test('a model with its own sale end date locks the models: the server would drop that date', () => {
    const p = variable({ variants: [{ ...V1, saleEndsAt: '2026-12-31T00:00:00.000Z' }, V2] });
    expect(modelsLocked(p)).toMatch(/sale end date/);
    expect(body(p, { models: withModel(p, 1, { price: '1' }) }).body).toBeNull();
    expect(body(p, { slug: 'fine' }).body).toEqual({ slug: 'fine' });
  });
  test('one price to several models is allowed; back again is not (it deletes the models)', () => {
    const p = simple();
    expect(body(p, { type: 'variable' }).errors.models).toMatch(/at least one/);
    const r = body(p, { type: 'variable', models: [{ ...newModel(), label: 'Hilux', price: '100' }] });
    expect(r.body).toMatchObject({ productType: 'variable', variants: [{ label: 'Hilux', price: 100 }] });
    expect('price' in (r.body as object)).toBe(false);
    expect(productSummary(r.body as ProductBody, p)).toContain('one price of ₹38999 becomes');
    expect(body(variable(), { type: 'simple' }).errors.type).toMatch(/RV web/);
    const onSale = simple({ saleEndsAt: '2026-12-31T00:00:00.000Z' });
    expect(body(onSale, { type: 'variable', models: [{ ...newModel(), label: 'H', price: '1' }] }).errors.models).toMatch(/countdown/);
  });
});

describe('sale and offer dates', () => {
  // The summary writes "Today" for today's date, so the clock is fixed to the same NOW as the forms.
  beforeAll(() => { jest.useFakeTimers({ now: NOW }); });
  afterAll(() => { jest.useRealTimers(); });

  test('a sale end goes with both prices (the server checks the sale is real), in IST', () => {
    const r = body(simple(), { saleEnds: { date: '2026-12-31', time: '23:59' } });
    expect(r.body).toEqual({ saleEndsAt: '2026-12-31T18:29:00.000Z', price: 38999, originalPrice: 42999, productType: 'simple' });
    expect(r.guard).toEqual(expect.arrayContaining(['saleEnds', 'price', 'originalPrice', 'type']));
    const words = productSummary(r.body as ProductBody, simple());
    expect(words).toMatch(/^sale end date from none to 31 Dec/);
    expect(words).not.toMatch(/price from/);
  });
  test('no real discount, a past date or half a date is refused; clearing sends an empty value', () => {
    expect(body(simple({ originalPrice: null }), { saleEnds: { date: '2026-12-31', time: '10:00' } }).errors.originalPrice).toMatch(/higher/);
    expect(body(simple(), { saleEnds: { date: '2026-12-01', time: '10:00' } }).errors.saleEnds).toMatch(/future/);
    expect(body(simple(), { saleEnds: { date: '2026-02-31', time: '10:00' } }).errors.saleEnds).toBeTruthy();
    const p = simple({ saleEndsAt: '2026-12-31T18:29:30.000Z' });
    expect(body(p, { saleEnds: { date: '', time: '' } }).body).toEqual({ saleEndsAt: '' });
    // Untouched: the seconds are not rounded away.
    expect(body(p, { slug: 'x' }).body).toEqual({ slug: 'x' });
  });
  test('offer dates: start before end, cleared with null, only the changed one goes', () => {
    const p = simple({ isOfferFeatured: true, offerStartDate: '2026-12-01T00:00:00.000Z', offerEndDate: '2026-12-31T00:00:00.000Z' });
    expect(body(p, { offerEnds: { date: '2027-01-05', time: '00:00' } }).body).toEqual({ offerEndDate: '2027-01-04T18:30:00.000Z' });
    expect(body(p, { offerEnds: { date: '2026-11-05', time: '00:00' } }).errors.offerEnds).toMatch(/after/);
    expect(body(p, { offerStarts: { date: '', time: '' } }).body).toEqual({ offerStartDate: null });
  });
});

describe('checks copied from RV web', () => {
  test('packing fee, address, SKU, specifications, sizes, years', () => {
    expect(body(simple(), { packingFee: '100001' }).errors.packingFee).toBeTruthy();
    expect(body(simple(), { packingFee: 'abc' }).errors.packingFee).toBeTruthy();
    expect(body(simple({ packingFee: 50 }), { packingFee: '' }).body).toEqual({ packingFee: null });
    expect(productSummary({ packingFee: null }, simple({ packingFee: 50 }))).toBe('packing fee from ₹50 to the rate for its size');
    expect(body(simple(), { slug: 'Bad Slug' }).errors.slug).toBeTruthy();
    expect(body(simple(), { slug: '' }).errors.slug).toBeTruthy();
    expect(body(simple(), { sku: '' }).errors.sku).toBeTruthy();
    expect(body(simple(), { specs: [{ key: 'Watts', value: '' }] }).errors.specs).toBeTruthy();
    expect(sizeError('weightKg', '501')).toMatch(/500/);
    expect(sizeError('lengthCm', '')).toBeUndefined();
    const at = new Date(NOW);
    expect(yearsError(['v1'], { v1: { from: '', to: '2020' } }, () => 'Hilux', at)).toMatch(/^Hilux: type the first/);
    expect(yearsError(['v1'], { v1: { from: '2020', to: '2019' } }, () => 'Hilux', at)).toMatch(/before/);
    expect(yearsError(['v1'], { v1: { from: '2030', to: '' } }, () => 'Hilux', at)).toMatch(/2027/);
    expect(yearsError(['v2'], { v1: { from: 'x', to: '' } }, () => 'Hilux', at)).toBeUndefined();
    expect(yearsBody(['v2', 'v1'], { v1: { from: '2016', to: '' } })).toEqual([{ vehicle: 'v1', yearFrom: 2016, yearTo: null }]);
  });
  test('a vehicle outside the first 500 keeps its name; the first list wins', () => {
    const a = { _id: 'v1', make: 'Toyota', model: 'Hilux' };
    expect(mergeVehicles([a], [{ ...a, model: 'Other' }, { _id: 'v9', make: 'Isuzu', model: 'V-Cross' }])).toEqual([a, { _id: 'v9', make: 'Isuzu', model: 'V-Cross' }]);
  });
});

describe('the save', () => {
  const run = async (loaded: CatalogueProduct, fresh: CatalogueProduct, patch: Partial<ProductDraft>, fail?: Error) => {
    const sent: ProductBody[] = [];
    let uploads = 0;
    const api = {
      product: async () => fresh,
      productImageTarget: async () => ({ provider: 'mock' }),
      saveProduct: async (_id: string, b: ProductBody) => { if (fail) throw fail; sent.push(b); },
    } as unknown as CatalogueApi;
    const upload = async () => { uploads += 1; return { url: `https://cdn/n${uploads}.jpg`, publicId: `n${uploads}` }; };
    const err = await saveProductChanges(api, 'p1', { ...productDraftOf(loaded), ...patch }, loaded, upload).then(() => null, (e: Error) => e);
    return { sent, uploads, err };
  };
  test('someone switched the product to models meanwhile: a price save is refused, nothing uploaded or sent', async () => {
    const r = await run(simple(), variable(), { price: '100' });
    expect(r.err).toBeInstanceOf(StaleError);
    expect(r.sent).toEqual([]);
  });
  test('someone changed another model’s price: refused. Someone changed an unrelated field: saved, and that field is not sent', async () => {
    const p = variable();
    const models = withModel(p, 1, { price: '1' });
    expect((await run(p, variable({ variants: [{ ...V1, price: 1 }, V2] }), { models })).err).toBeInstanceOf(StaleError);
    const ok = await run(p, variable({ name: 'Renamed on RV web' }), { models });
    expect(ok.err).toBeNull();
    expect('name' in ok.sent[0]).toBe(false);
  });
  test('a sale date save is refused when the price moved meanwhile', async () => {
    const saleEnds = { date: '2099-12-31', time: '10:00' };
    expect((await run(simple(), simple({ price: 5 }), { saleEnds })).err).toBeInstanceOf(StaleError);
  });
  test('a model photo is uploaded, marked as the model’s own, and pointed to', async () => {
    const p = variable();
    const r = await run(p, p, { models: withModel(p, 1, { photo: { uri: 'file:///x.jpg', mimeType: 'image/jpeg' } }) });
    expect(r.uploads).toBe(1);
    expect(r.sent[0].uploadedImages).toEqual([{ url: 'https://cdn/n1.jpg', public_id: 'n1', variantOwned: true }]);
    expect(r.sent[0].variants?.[1]).toMatchObject({ _id: 'm2', imageKey: 'n1' });
    expect(r.sent[0].variants?.[0]).toMatchObject({ _id: 'm1', imageKey: 'pic-thar' });
    expect('imageOrder' in r.sent[0]).toBe(false);
  });
  test('nothing changed, a mistake, and the server’s refusal all end without a save', async () => {
    expect((await run(simple(), simple(), {})).err?.message).toMatch(/Nothing/);
    expect((await run(simple(), simple(), { price: 'x' })).sent).toEqual([]);
    expect((await run(simple(), simple(), { slug: 'taken' }, new Error('Slug already used'))).err?.message).toBe('Slug already used');
  });
});

describe('description: only edited when nothing saved can be lost', () => {
  test('lines and back; formatting the box cannot hold is read only and never sent', () => {
    expect(body(simple(), { description: '## New\nLonger words\n- one' }).body).toEqual({ description: '<h2>New</h2><p>Longer words</p><ul><li><p>one</p></li></ul>' });
    expect(body(simple(), { description: 'short' }).errors.description).toMatch(/10/);
    for (const html of ['<p>Has <strong>bold</strong></p>', '<p>See <a href="/x">this</a></p>', '<div>Old shop text</div>', 'Plain with <b>one tag</b>', 'Fish &amp; chips', '<table><tr><td>1</td></tr></table>', '<p class="x">Styled</p>']) {
      const p = simple({ description: html });
      expect(descriptionForEditing(html)).toEqual({ text: '', editable: false });
      expect(body(p, { description: 'Typed over the top of it' }).body).toBeNull();
      expect(body(p, { slug: 'x' }).body).toEqual({ slug: 'x' });
    }
    expect(descriptionForEditing('Older plain words')).toEqual({ text: 'Older plain words', editable: true });
    expect(descriptionForEditing(undefined).editable).toBe(true);
  });
});

describe('a new product', () => {
  const ready = (over: Partial<ProductDraft> = {}): ProductDraft => ({ ...newProductDraft(), name: 'Roof Rack 4x4', description: 'A strong roof rack.', price: '18,000', categories: ['c1'], ...over });
  test('starts as RV web does, and names what is missing', () => {
    expect(newProductDraft()).toMatchObject({ isActive: true, stock: 'in', type: 'simple', returnable: true, cancellable: true });
    expect(Object.keys(newProductBody(newProductDraft(), NOW).errors).sort()).toEqual(['categories', 'description', 'name', 'price', 'slug'].filter((k) => k !== 'slug'));
    expect(newProductBody(ready({ name: 'കാർ റാക്ക്' }), NOW).errors.slug).toBeTruthy();
    expect(newProductBody(ready({ type: 'variable' }), NOW).errors.models).toMatch(/at least one/);
  });
  test('sends only what was filled, always with its address', () => {
    expect(newProductBody(ready(), NOW).body).toEqual({
      name: 'Roof Rack 4x4', slug: 'roof-rack-4x4', description: '<p>A strong roof rack.</p>', productType: 'simple', price: 18000, stock: 'in', isActive: true, categories: ['c1'],
    });
    const m = newProductBody(ready({ type: 'variable', price: '', models: [{ ...newModel(), label: 'Thar', price: '100' }, newModel()], isActive: false }), NOW).body;
    expect(m).toMatchObject({ productType: 'variable', isActive: false, variants: [{ label: 'Thar', price: 100 }] });
    expect(m && ('price' in m || 'stock' in m)).toBe(false);
    expect(m && newProductSummary(m)).toMatch(/Thar at ₹100.*OFF/);
  });
  test('pictures upload with no product folder, then one POST; a repeat is the server’s to refuse', async () => {
    const targets: (string | null)[] = [];
    const sent: ProductBody[] = [];
    const api = {
      productImageTarget: async (id: string | null) => { targets.push(id); return { provider: 'mock' }; },
      createProduct: async (b: ProductBody) => { if (sent.length) throw new Error('This web address is already used'); sent.push(b); return 'p9'; },
    } as unknown as CatalogueApi;
    const upload = async (_f: unknown, target: (ct: string) => Promise<unknown>) => { await target('image/jpeg'); return { url: 'https://cdn/n.jpg', publicId: 'n' }; };
    const file = { uri: 'file:///x.jpg', mimeType: 'image/jpeg' };
    const d = ready({ gallery: [{ key: 'local:1', url: file.uri, isNew: true, variantOwned: false, file }], primaryKey: 'local:1' });
    await expect(createNewProduct(api, d, upload)).resolves.toBe('p9');
    expect(targets).toEqual([null]);
    expect(sent[0]).toMatchObject({ uploadedImages: [{ url: 'https://cdn/n.jpg', public_id: 'n' }], primaryImage: 'n' });
    await expect(createNewProduct(api, d, upload)).rejects.toThrow('already used');
    await expect(createNewProduct(api, ready({ price: '' }), upload)).rejects.toThrow(/price/);
  });
});
