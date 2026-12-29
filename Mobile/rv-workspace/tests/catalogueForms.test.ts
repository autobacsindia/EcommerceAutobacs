import { ApiError } from '../src/api/http';
import type { Brand, CatalogueProduct, CategoryRow, Post, Vehicle } from '../src/api/catalogue';
import {
  amountOf, brandDraftOf, brandFields, categoryDraftOf, categoryFields, changedSince, EMPTY_BRAND, EMPTY_CATEGORY, EMPTY_SEO, EMPTY_VEHICLE,
  fieldErrorsOf, hasModels, hasSeoOverride, pageSeoBody, plainText, postBody, postDraftOf, productBody, productDraftOf, productSummary,
  productValue, resolveGallery, saveErrorText, seoDraftOf, seoErrors, seoPayload, slugify, STALE_TEXT, stockOf, vehicleDraftOf, vehicleFields,
  withCategoryName, withMakeModel,
} from '../src/lib/catalogueForms';

const NOW = Date.parse('2026-12-20T06:00:00.000Z');

const product = (over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  _id: 'p1', name: 'Venom LED light', productType: 'simple', price: 38999, originalPrice: 42999, stock: 'in', isActive: true, brand: 'Lightforce',
  shortDescription: 'Bright.', categories: [{ _id: 'c2', name: 'LED' }], compatibleVehicles: [{ _id: 'v1', make: 'Toyota', model: 'Hilux' }],
  images: [{ url: 'https://res.cloudinary.com/x/a.jpg', public_id: 'a', isPrimary: true }, { url: 'https://res.cloudinary.com/x/b.jpg', public_id: 'b' }],
  seo: { metaTitle: 'Venom', canonical: '/products/venom', noindex: false },
  ...over,
});

describe('SEO: never dropped, only sent when edited', () => {
  test('a missing or partial seo reads as the full form value', () => {
    expect(seoDraftOf(undefined)).toEqual(EMPTY_SEO);
    expect(seoDraftOf({ metaTitle: 'T', noindex: true })).toEqual({ ...EMPTY_SEO, metaTitle: 'T', noindex: true });
  });
  test('not edited → not sent (the key is left out, so saved overrides stay)', () => {
    const saved = { metaTitle: 'T', ogImage: 'https://cdn/x.jpg' };
    expect(seoPayload(seoDraftOf(saved), saved)).toBeUndefined();
    expect(seoPayload(EMPTY_SEO, null)).toBeUndefined();
    const r = productBody({ ...productDraftOf(product()), name: 'Venom LED driving light' }, product(), NOW);
    expect(r.body).toEqual({ name: 'Venom LED driving light' });
    expect('seo' in (r.body as object)).toBe(false);
  });
  test('edited → the whole object, every untouched field carried over unchanged', () => {
    const saved = { metaTitle: 'T', ogImage: 'https://cdn/x.jpg', focusKeyword: 'led' };
    expect(seoPayload({ ...seoDraftOf(saved), metaDescription: 'New words' }, saved)).toEqual({
      metaTitle: 'T', metaDescription: 'New words', canonical: '', ogImage: 'https://cdn/x.jpg', noindex: false, focusKeyword: 'led',
    });
    expect(seoPayload({ ...EMPTY_SEO, noindex: true }, {})).toMatchObject({ noindex: true });
  });
  test('the schema caps and URL shape are checked before sending', () => {
    expect(seoErrors({ ...EMPTY_SEO, metaTitle: 'x'.repeat(71) }).metaTitle).toBeTruthy();
    expect(seoErrors({ ...EMPTY_SEO, metaDescription: 'x'.repeat(201) }).metaDescription).toBeTruthy();
    expect(seoErrors({ ...EMPTY_SEO, canonical: 'javascript:alert(1)' }).canonical).toBeTruthy();
    expect(seoErrors({ ...EMPTY_SEO, canonical: '/products/x', ogImage: 'https://cdn/x.jpg' })).toEqual({});
  });
  test('an edited but invalid seo blocks the product save', () => {
    const r = productBody({ ...productDraftOf(product()), seo: { ...seoDraftOf(product().seo), metaTitle: 'x'.repeat(80) } }, product(), NOW);
    expect(r.body).toBeNull();
    expect(r.errors.seo).toMatch(/70/);
  });
  test('page SEO: full object when edited, nothing when not', () => {
    expect(pageSeoBody('/contact', seoDraftOf({ metaTitle: 'A' }), { metaTitle: 'A' }).body).toBeNull();
    expect(pageSeoBody('/contact', { ...seoDraftOf({ metaTitle: 'A' }), noindex: true }, { metaTitle: 'A' }).body).toEqual({
      path: '/contact', seo: { ...EMPTY_SEO, metaTitle: 'A', noindex: true },
    });
    expect(hasSeoOverride({})).toBe(false);
    expect(hasSeoOverride({ noindex: true })).toBe(true);
  });
});

describe('product: only what changed, and no money worked out on the phone', () => {
  test('untouched form sends nothing', () => {
    const r = productBody(productDraftOf(product()), product(), NOW);
    expect(r.body).toBeNull();
    expect(r.changed).toEqual([]);
  });
  test('a price change carries productType so the server re-derives the price range', () => {
    const r = productBody({ ...productDraftOf(product()), price: '35,999' }, product(), NOW);
    expect(r.body).toEqual({ price: 35999, productType: 'simple' });
    const g = productBody({ ...productDraftOf(product({ productType: 'grouped' })), price: '100' }, product({ productType: 'grouped' }), NOW);
    expect(g.body).toEqual({ price: 100, productType: 'grouped' });
    const legacy = productBody({ ...productDraftOf(product({ productType: undefined })), price: '100' }, product({ productType: undefined }), NOW);
    expect(legacy.body).toEqual({ price: 100, productType: 'simple' });
  });
  test('stock is the coarse status only; MRP and stock go alone', () => {
    expect(productBody({ ...productDraftOf(product()), stock: 'out' }, product(), NOW).body).toEqual({ stock: 'out' });
    expect(productBody({ ...productDraftOf(product()), originalPrice: '44999' }, product(), NOW).body).toEqual({ originalPrice: 44999 });
    expect(stockOf(0)).toBe('out');
    expect(stockOf(3)).toBe('low');
    expect(stockOf(99)).toBe('in');
    expect(stockOf(undefined)).toBe('in');
  });
  test('bad amounts and an emptied MRP are refused', () => {
    expect(productBody({ ...productDraftOf(product()), price: '12a' }, product(), NOW).errors.price).toBeTruthy();
    expect(productBody({ ...productDraftOf(product()), price: '-5' }, product(), NOW).errors.price).toBeTruthy();
    expect(productBody({ ...productDraftOf(product()), originalPrice: '' }, product(), NOW).errors.originalPrice).toMatch(/cannot be emptied/);
    expect(amountOf('₹ 1,299.50')).toBe(1299.5);
    expect(amountOf('1.234')).toBeNull();
  });
  test('while a sale countdown runs, the MRP must stay above the price (the server’s rule)', () => {
    const onSale = product({ saleEndsAt: '2026-12-25T00:00:00.000Z' });
    expect(productBody({ ...productDraftOf(onSale), price: '43000' }, onSale, NOW).errors.originalPrice).toMatch(/sale/i);
    expect(productBody({ ...productDraftOf(onSale), price: '40000' }, onSale, NOW).body).toEqual({ price: 40000, productType: 'simple' });
    const ended = product({ saleEndsAt: '2026-12-01T00:00:00.000Z' });
    expect(productBody({ ...productDraftOf(ended), price: '43000' }, ended, NOW).body).toEqual({ price: 43000, productType: 'simple' });
  });
  test('a product with models: price, MRP and stock are never sent from the phone', () => {
    const v = product({ productType: 'variable' });
    expect(hasModels(v)).toBe(true);
    const r = productBody({ ...productDraftOf(v), price: '1', stock: 'out', name: 'Roof rack' }, v, NOW);
    expect(r.body).toEqual({ name: 'Roof rack' });
  });
  test('name, short description, switch, brand, categories, vehicles', () => {
    const d = productDraftOf(product());
    expect(productBody({ ...d, name: 'ab' }, product(), NOW).errors.name).toBeTruthy();
    expect(productBody({ ...d, shortDescription: 'x'.repeat(201) }, product(), NOW).errors.shortDescription).toBeTruthy();
    expect(productBody({ ...d, isActive: false }, product(), NOW).body).toEqual({ isActive: false });
    expect(productBody({ ...d, brand: '' }, product(), NOW).body).toEqual({ brand: '' });
    expect(productBody({ ...d, categories: [] }, product(), NOW).errors.categories).toBeTruthy();
    expect(productBody({ ...d, categories: ['c2', 'c4'] }, product(), NOW).body).toEqual({ categories: ['c2', 'c4'] });
    expect(productBody({ ...d, vehicles: [] }, product(), NOW).body).toEqual({ compatibleVehicles: [] });
    // Same set in another order is not a change.
    const two = product({ categories: ['c1', 'c2'] });
    expect(productBody({ ...productDraftOf(two), categories: ['c2', 'c1'] }, two, NOW).body).toBeNull();
  });
  test('pictures: new ones uploaded, removed ones staged, order and primary as arranged', () => {
    const d = productDraftOf(product());
    expect(d.primaryKey).toBe('a');
    const r = productBody({
      ...d,
      gallery: [{ key: 'new1', url: 'https://res.cloudinary.com/x/n.jpg', isNew: true, variantOwned: false }, d.gallery[0]],
      primaryKey: 'new1',
    }, product(), NOW);
    expect(r.body).toEqual({
      uploadedImages: [{ url: 'https://res.cloudinary.com/x/n.jpg', public_id: 'new1' }],
      deletePublicIds: ['b'],
      imageOrder: ['new1', 'a'],
      primaryImage: 'new1',
    });
    // Reorder only.
    expect(productBody({ ...d, gallery: [d.gallery[1], d.gallery[0]] }, product(), NOW).body).toEqual({ imageOrder: ['b', 'a'], primaryImage: 'a' });
    // Removing every picture is refused.
    expect(productBody({ ...d, gallery: [], primaryKey: null }, product(), NOW).errors.gallery).toBeTruthy();
    // A migrated picture with no public_id is keyed by its URL, like the server.
    const legacy = product({ images: [{ url: 'https://old/x.jpg' }] });
    expect(productDraftOf(legacy).gallery[0].key).toBe('https://old/x.jpg');
  });
  test('the confirm question names the money and visibility changes', () => {
    expect(productSummary({ price: 100, productType: 'simple', stock: 'low', isActive: false, name: 'X' }, product()))
      .toBe('price from ₹38999 to ₹100, stock from in stock to low stock, switched OFF (hidden from the website), 1 other change');
  });
  test('someone else’s change to a field being saved is caught', () => {
    const loaded = product();
    const fresh = product({ price: 1, name: 'Renamed on RV web' });
    expect(changedSince(loaded, fresh, ['price', 'stock'] as const, productValue)).toEqual(['price']);
    expect(changedSince(loaded, product({ categories: ['c2'] }), ['categories'] as const, productValue)).toEqual([]);
  });
});

describe('brand form', () => {
  const brand: Brand = { _id: 'b1', name: 'Lightforce', description: 'Aus', isActive: true, seo: { metaTitle: 'LF' } };
  test('new: RV web create fields; seo only when typed', () => {
    expect(brandFields({ ...EMPTY_BRAND, name: ' ARB ' }, null, false)).toMatchObject({ fields: { name: 'ARB' } });
    expect(brandFields(EMPTY_BRAND, null, false).errors.name).toBeTruthy();
    expect(brandFields({ ...EMPTY_BRAND, name: 'ARB', seo: { ...EMPTY_SEO, metaTitle: 'ARB in India' } }, null, false).fields?.seo)
      .toBe(JSON.stringify({ ...EMPTY_SEO, metaTitle: 'ARB in India' }));
  });
  test('edit: only changed fields; a new logo alone is a change; seo untouched not sent', () => {
    const d = brandDraftOf(brand);
    expect(brandFields(d, brand, false).fields).toBeNull();
    expect(brandFields(d, brand, true)).toMatchObject({ fields: {}, changed: ['logo'] });
    expect(brandFields({ ...d, isActive: false }, brand, false).fields).toEqual({ isActive: 'false' });
    expect(brandFields({ ...d, name: '' }, brand, false).errors.name).toBeTruthy();
  });
});

describe('category form', () => {
  const hub: CategoryRow = { _id: 'c1', name: 'Lighting', slug: 'lighting', order: 1, isActive: true, isFeatured: true, parent: null, seo: { metaTitle: 'L' } };
  test('new: name fills the slug until the slug is typed; a subcategory is never featured', () => {
    const d = withCategoryName(EMPTY_CATEGORY, 'LED Light Bars');
    expect(d.slug).toBe('led-light-bars');
    expect(withCategoryName({ ...d, slug: 'mine', slugTouched: true }, 'Other').slug).toBe('mine');
    expect(categoryFields({ ...d, parent: 'c1', isFeatured: true }, null, false).fields).toEqual({
      name: 'LED Light Bars', slug: 'led-light-bars', parent: 'c1', order: '0', isActive: 'true', isFeatured: 'false',
    });
  });
  test('checks: slug shape, whole-number order', () => {
    expect(categoryFields({ ...EMPTY_CATEGORY, name: 'X', slug: 'Bad Slug' }, null, false).errors.slug).toBeTruthy();
    expect(categoryFields({ ...EMPTY_CATEGORY, name: 'X', slug: 'x', order: '1.5' }, null, false).errors.order).toBeTruthy();
  });
  test('edit: only changed fields; moving under a hub clears featured; back to a hub sends parent ""', () => {
    const d = categoryDraftOf(hub);
    expect(categoryFields(d, hub, false).fields).toBeNull();
    expect(categoryFields({ ...d, parent: 'c3' }, hub, false).fields).toEqual({ parent: 'c3', isFeatured: 'false' });
    const sub: CategoryRow = { ...hub, parent: { _id: 'c3' }, isFeatured: false };
    expect(categoryFields({ ...categoryDraftOf(sub), parent: null }, sub, false).fields).toEqual({ parent: '' });
    expect(categoryFields({ ...d, imageAlt: 'Lights' }, hub, true).fields).toEqual({ imageAlt: 'Lights' });
  });
});

describe('vehicle form', () => {
  const v: Vehicle = { _id: 'v1', make: 'Toyota', model: 'Hilux', slug: 'toyota-hilux', isActive: true, image: { url: 'u', alt: 'Hilux' } };
  test('new: slug from make + model, until typed', () => {
    const d = withMakeModel(withMakeModel(EMPTY_VEHICLE, { make: 'Mahindra' }), { model: 'Thar Roxx' });
    expect(d.slug).toBe('mahindra-thar-roxx');
    expect(vehicleFields(d, null, false).fields).toEqual({ make: 'Mahindra', model: 'Thar Roxx', slug: 'mahindra-thar-roxx', isActive: 'true' });
    expect(vehicleFields(EMPTY_VEHICLE, null, false).errors).toMatchObject({ make: expect.any(String), model: expect.any(String), slug: expect.any(String) });
  });
  test('edit: only changed fields; a new picture sends the alt (falls back to Make Model)', () => {
    const d = vehicleDraftOf(v);
    expect(vehicleFields(d, v, false).fields).toBeNull();
    expect(vehicleFields({ ...d, isActive: false }, v, false).fields).toEqual({ isActive: 'false' });
    expect(vehicleFields({ ...d, imageAlt: '' }, v, true).fields).toEqual({ imageAlt: 'Toyota Hilux' });
  });
});

describe('blog post form', () => {
  const post: Post = { _id: 'a1', title: 'Monsoon', slug: 'monsoon', status: 'draft', featured: false, excerpt: 'E', tags: ['a', 'b'], content: '<p>Body</p>', seo: { metaTitle: 'M' } };
  test('only changed fields; content is never sent', () => {
    const d = postDraftOf(post);
    expect(postBody(d, post).body).toBeNull();
    expect(postBody({ ...d, status: 'published' }, post).body).toEqual({ status: 'published' });
    expect(postBody({ ...d, tags: 'a,  b' }, post).body).toBeNull();
    expect(postBody({ ...d, tags: 'a, c' }, post).body).toEqual({ tags: ['a', 'c'] });
    const all = postBody({ ...d, title: 'New', excerpt: 'X', featured: true }, post).body;
    expect(all).toEqual({ title: 'New', excerpt: 'X', featured: true });
    expect('content' in (all as object)).toBe(false);
  });
  test('the URL goes only when changed, cleaned to a slug', () => {
    const d = postDraftOf(post);
    expect(postBody({ ...d, slug: 'Monsoon Upgrades!' }, post).body).toEqual({ slug: 'monsoon-upgrades' });
    expect(postBody({ ...d, slug: '' }, post).errors.slug).toBeTruthy();
  });
  test('the rich body is shown as words only', () => {
    expect(plainText('<p>One &amp; two</p><p>Three<br/>four</p>')).toBe('One & two\nThree\nfour');
  });
});

describe('save errors', () => {
  test('server field errors map to their fields', () => {
    const err = new ApiError('Brand name cannot be empty', 400, undefined, { errors: [{ field: 'name', message: 'Brand name cannot be empty' }] });
    expect(fieldErrorsOf(err)).toEqual({ name: 'Brand name cannot be empty' });
    expect(fieldErrorsOf(new Error('x'))).toEqual({});
  });
  test('409: the server’s words, or the reload hint', () => {
    expect(saveErrorText(new ApiError('Another post already uses this URL.', 409))).toBe('Another post already uses this URL.');
    expect(saveErrorText(new ApiError('', 409))).toBe(STALE_TEXT);
    expect(saveErrorText(new ApiError('Something went wrong (409).', 409))).toBe(STALE_TEXT);
    expect(saveErrorText(new ApiError('Nope', 400))).toBe('Nope');
  });
  test('slugify matches RV web', () => {
    expect(slugify('  Old Man Emu!! ')).toBe('old-man-emu');
  });
});

test('the same amount typed differently is not a change', () => {
  const p = product();
  expect(productBody({ ...productDraftOf(p), price: '38,999', originalPrice: '₹42999' }, p, NOW).body).toBeNull();
});

test('a chosen picture is swapped for its upload before the body is built', () => {
  const p = product();
  const d = productDraftOf(p);
  const draft = { ...d, gallery: [...d.gallery, { key: 'local:1:0', url: 'file:///x.jpg', isNew: true, variantOwned: false }], primaryKey: 'local:1:0' };
  const done = resolveGallery(draft, new Map([['local:1:0', { url: 'https://res.cloudinary.com/x/n.jpg', publicId: 'autobacs/products/p1/n' }]]));
  expect(productBody(done, p, NOW).body).toEqual({
    uploadedImages: [{ url: 'https://res.cloudinary.com/x/n.jpg', public_id: 'autobacs/products/p1/n' }],
    imageOrder: ['a', 'b', 'autobacs/products/p1/n'],
    primaryImage: 'autobacs/products/p1/n',
  });
});
