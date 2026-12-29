import { createMarketingApi, type Coupon, type FestivalTheme, type PromoBanner } from '../src/api/marketing';
import { createMockMarketingApi } from '../src/api/marketingMock';
import { imageFromUpload, imageUploadRequest, uploadPublicImage, type ImageUploadCreds } from '../src/files/imageUpload';
import {
  artworkSize, bannerBody, bannerDraftOf, bannerUndersized, couponBody, couponDraftOf, couponScope, couponSummary, EMPTY_BANNER, EMPTY_COUPON,
  festivalBody, festivalDraftOf, isoOfWhen, sameFestival, whenOf,
} from '../src/lib/marketingForms';
import type { Http } from '../src/api/http';

jest.mock('expo-file-system', () => ({ File: class {}, UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 } }));

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('a date and time in IST', () => {
  test('an instant shows as its IST date and time, and goes back as the same instant', () => {
    expect(whenOf('2026-12-31T18:29:00.000Z')).toEqual({ date: '2026-12-31', time: '23:59' });
    expect(whenOf('2026-11-30T18:30:00.000Z')).toEqual({ date: '2026-12-01', time: '00:00' });
    expect(whenOf(null)).toEqual({ date: '', time: '' });
    expect(isoOfWhen({ date: '2026-12-01', time: '00:00' })).toBe('2026-11-30T18:30:00.000Z');
    expect(isoOfWhen({ date: '2026-12-01', time: '' })).toBe('2026-11-30T18:30:00.000Z');
    expect(isoOfWhen({ date: '', time: '10:00' })).toBeNull();
    expect(isoOfWhen({ date: '2026-02-30', time: '10:00' })).toBeUndefined();
    expect(isoOfWhen({ date: '2026-12-01', time: '25:00' })).toBeUndefined();
  });
  test('an untouched date goes back exactly as the server sent it (seconds and all)', () => {
    const saved = '2026-12-31T18:29:59.999Z';
    expect(isoOfWhen(whenOf(saved), saved)).toBe(saved);
    expect(isoOfWhen({ date: '2026-12-31', time: '22:00' }, saved)).toBe('2026-12-31T16:30:00.000Z');
  });
});

describe('coupon form', () => {
  test('a new coupon sends RV web’s payload: upper-case code, nulls for "no limit", an empty scope', () => {
    const r = couponBody({ ...EMPTY_COUPON, code: ' xmas10 ', maxDiscountAmount: '500', minCartValue: '1,500' });
    expect(r.errors).toEqual({});
    expect(r.body).toEqual({
      code: 'XMAS10', type: 'percentage', value: 10, maxDiscountAmount: 500, visibility: 'hidden', minCartValue: 1500, maxCartValue: null,
      startsAt: null, expiresAt: null, firstOrderOnly: false, usageLimit: null, usageLimitPerUser: null, isActive: true,
      appliesTo: { categories: [], brandSlugs: [], products: [], vehicles: [] },
    });
    expect('description' in (r.body as object)).toBe(false);
  });
  test('type rules: free shipping sends value 0; only a percentage carries a max discount', () => {
    expect(couponBody({ ...EMPTY_COUPON, code: 'SHIP', type: 'free_shipping', value: '', maxDiscountAmount: '300' }).body).toMatchObject({ value: 0, maxDiscountAmount: null });
    expect(couponBody({ ...EMPTY_COUPON, code: 'FLAT', type: 'fixed', value: '750', maxDiscountAmount: '300' }).body).toMatchObject({ value: 750, maxDiscountAmount: null });
  });
  test('the server’s rules are checked first', () => {
    expect(couponBody(EMPTY_COUPON)).toMatchObject({ body: null, errors: { code: 'Type the coupon code.' } });
    expect(couponBody({ ...EMPTY_COUPON, code: 'A B' }).errors.code).toMatch(/Only letters/);
    expect(couponBody({ ...EMPTY_COUPON, code: 'A'.repeat(41) }).errors.code).toMatch(/too long/);
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', value: '120' }).errors.value).toMatch(/between 0 and 100/);
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', value: '' }).errors.value).toBe('Type the percent off.');
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', usageLimit: '2.5' }).errors.usageLimit).toMatch(/whole number/);
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', minCartValue: 'abc' }).errors.minCartValue).toBeTruthy();
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', minCartValue: '5000', maxCartValue: '100' }).errors.maxCartValue).toBeTruthy();
    expect(couponBody({ ...EMPTY_COUPON, code: 'X', starts: { date: '2026-12-10', time: '10:00' }, expires: { date: '2026-12-10', time: '09:00' } }).errors.expires)
      .toBe('The end must be after the start.');
  });
  test('editing keeps the saved "only on…" limits and untouched dates exactly', () => {
    const saved: Coupon = {
      _id: 'c1', code: 'HILUX5', type: 'percentage', value: 5, maxDiscountAmount: null, minCartValue: 0, visibility: 'public', usageLimit: 10, usedCount: 3,
      startsAt: '2026-12-01T00:00:07.000Z', expiresAt: null, isActive: true, description: 'Hilux parts', usageLimitPerUser: 1,
      appliesTo: { vehicles: [{ _id: 'veh1' }, 'veh2'], categories: ['cat1'], brandSlugs: ['arb'], products: [] },
    };
    expect(couponScope(saved)).toEqual({ categories: ['cat1'], brandSlugs: ['arb'], products: [], vehicles: ['veh1', 'veh2'] });
    const r = couponBody({ ...couponDraftOf(saved), value: '7' }, saved);
    expect(r.body).toEqual({
      code: 'HILUX5', description: 'Hilux parts', type: 'percentage', value: 7, maxDiscountAmount: null, visibility: 'public', minCartValue: 0, maxCartValue: null,
      startsAt: '2026-12-01T00:00:07.000Z', expiresAt: null, firstOrderOnly: false, usageLimit: 10, usageLimitPerUser: 1, isActive: true,
      appliesTo: { categories: ['cat1'], brandSlugs: ['arb'], products: [], vehicles: ['veh1', 'veh2'] },
    });
  });
  test('the question before saving says what the coupon gives and whether it is usable now', () => {
    const { body } = couponBody({ ...EMPTY_COUPON, code: 'xmas10', maxDiscountAmount: '500', minCartValue: '1500', visibility: 'public' });
    expect(couponSummary(body!)).toBe('XMAS10: 10% off (at most ₹500), on a cart of ₹1,500 or more, shown to customers at checkout. It is ON: customers can use it at checkout as soon as it is saved (inside its dates).');
    expect(couponSummary({ ...body!, type: 'fixed', value: 750, isActive: false, minCartValue: 0, visibility: 'hidden', firstOrderOnly: true }))
      .toBe('XMAS10: ₹750 off, on any cart, first order only, hidden (only for people who have the code). It is OFF: nobody can use it until it is switched on.');
  });
});

describe('promo banner form', () => {
  test('a chosen picture keeps the slot’s width and is never blown up', () => {
    expect([artworkSize(3840, 6000), artworkSize(3840, 1280), artworkSize(2048, undefined), artworkSize(1280, 0)]).toEqual([3840, 1280, 2048, 1280]);
  });
  const saved: PromoBanner = {
    _id: 'b1', state: 'live', title: 'Christmas', alt: 'Christmas sale', linkPath: '/offers', isActive: true, priority: 5,
    startsAt: '2026-11-30T18:30:00.000Z', endsAt: null, imageUrl: 'https://res.cloudinary.com/x/desk.jpg', imagePublicId: 'autobacs/promo-banners/desk',
    imageWidth: 3840, imageHeight: 256, mobileImageUrl: 'https://res.cloudinary.com/x/mob.jpg', mobileImagePublicId: 'autobacs/promo-banners/mob', mobileImageWidth: 1280, mobileImageHeight: 320,
  };
  test('editing sends RV web’s toPayload — every slot, untouched artwork and dates as saved', () => {
    const r = bannerBody({ ...bannerDraftOf(saved), title: 'Christmas Drive' }, saved);
    expect(r.errors).toEqual({});
    expect(r.body).toEqual({
      title: 'Christmas Drive', alt: 'Christmas sale', linkPath: '/offers', isActive: true, priority: 5, startsAt: '2026-11-30T18:30:00.000Z', endsAt: null,
      imageUrl: 'https://res.cloudinary.com/x/desk.jpg', imagePublicId: 'autobacs/promo-banners/desk', imageWidth: 3840, imageHeight: 256,
      tabletImageUrl: null, tabletImagePublicId: null, tabletImageWidth: null, tabletImageHeight: null,
      mobileImageUrl: 'https://res.cloudinary.com/x/mob.jpg', mobileImagePublicId: 'autobacs/promo-banners/mob', mobileImageWidth: 1280, mobileImageHeight: 320,
    });
  });
  test('a new banner needs a name, alt text and the Desktop artwork; the link is a path on our site', () => {
    expect(bannerBody(EMPTY_BANNER)).toMatchObject({ body: null, errors: { title: expect.any(String), alt: expect.any(String), image: expect.any(String) } });
    const filled = { ...EMPTY_BANNER, title: 'Onam', alt: 'Onam offer', images: { ...EMPTY_BANNER.images, desktop: { url: 'https://res.cloudinary.com/x/a.jpg', publicId: 'p', width: 1280, height: 85 } } };
    expect(bannerBody(filled).body).toMatchObject({ title: 'Onam', linkPath: '/offers', isActive: false, priority: 0, imageUrl: 'https://res.cloudinary.com/x/a.jpg', imageWidth: 1280 });
    expect(bannerBody({ ...filled, linkPath: 'https://evil.example' }).errors.linkPath).toBeTruthy();
    expect(bannerBody({ ...filled, linkPath: '//evil.example' }).errors.linkPath).toBeTruthy();
    expect(bannerBody({ ...filled, priority: '2000' }).errors.priority).toBeTruthy();
    expect(bannerBody({ ...filled, priority: '-5' }).body).toMatchObject({ priority: -5 });
    expect(bannerBody({ ...filled, starts: { date: '2026-12-10', time: '10:00' }, ends: { date: '2026-12-09', time: '10:00' } }).errors.ends).toBe('The end must be after the start.');
  });
  test('a picture well under the wanted width is called out, as on RV web', () => {
    expect(bannerUndersized('desktop', { url: 'u', publicId: 'p', width: 1280, height: 85 })).toBe(true);
    expect(bannerUndersized('mobile', { url: 'u', publicId: 'p', width: 1280, height: 320 })).toBe(false);
    expect(bannerUndersized('desktop', { url: 'u', publicId: 'p', width: null, height: null })).toBe(false);
  });
});

describe('festival theme form', () => {
  const t: FestivalTheme = { enabled: true, themeKey: 'christmas', startsAt: '2026-11-30T18:30:00.000Z', endsAt: '2026-12-31T18:29:00.000Z', live: true, updatedAt: null };
  test('the body is RV web’s four fields; untouched = nothing to save', () => {
    const same = festivalBody(festivalDraftOf(t), t);
    expect(same).toEqual({ error: '', body: { enabled: true, themeKey: 'christmas', startsAt: t.startsAt, endsAt: t.endsAt } });
    expect(sameFestival(same.body!, t)).toBe(true);
    const next = festivalBody({ ...festivalDraftOf(t), themeKey: 'diwali', ends: { date: '', time: '' } }, t);
    expect(next.body).toEqual({ enabled: true, themeKey: 'diwali', startsAt: t.startsAt, endsAt: null });
    expect(sameFestival(next.body!, t)).toBe(false);
  });
  test('the end must be after the start; only a known festival', () => {
    expect(festivalBody({ ...festivalDraftOf(t), ends: { date: '2026-11-01', time: '10:00' } }, t)).toEqual({ error: 'The end must be after the start.', body: null });
    expect(festivalBody({ ...festivalDraftOf(t), themeKey: 'holi' }, t).body).toBeNull();
    expect(festivalBody({ ...festivalDraftOf(t), starts: { date: 'soon', time: '' } }, t).body).toBeNull();
  });
});

describe('marketing writes and the artwork upload', () => {
  test('the exact requests', async () => {
    const { http, calls } = fakeHttp({ coupon: {} });
    const api = createMarketingApi(http);
    const coupon = couponBody({ ...EMPTY_COUPON, code: 'A1' }).body!;
    await api.coupon('c/1');
    await api.createCoupon(coupon);
    await api.updateCoupon('c1', coupon);
    await api.bannerUploadTarget('image/jpeg');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /coupons/c%2F1', 'POST /coupons', 'PUT /coupons/c1', 'POST /uploads/signature']);
    expect(calls[1].body).toBe(coupon);
    expect(calls[3].body).toEqual({ folder: 'promos', files: [{ contentType: 'image/jpeg' }] });
  });
  const cloud: ImageUploadCreds = { provider: 'cloudinary', cloudName: 'demo', apiKey: 'k', timestamp: 17, folder: 'autobacs/promo-banners', allowedFormats: 'jpg,png,webp', signature: 's' };
  const r2: ImageUploadCreds = { provider: 'r2', folder: 'f', uploads: [{ uploadUrl: 'https://r2.example/put', key: 'autobacs/promo-banners/a.jpg', url: 'https://img.example/a.jpg', contentType: 'image/jpeg' }] };
  test('cloudinary: a signed multipart POST with exactly the signed fields; the answer gives url, id and size', () => {
    expect(imageUploadRequest(cloud, 'image/jpeg')).toEqual({
      url: 'https://api.cloudinary.com/v1_1/demo/image/upload', method: 'POST', contentType: 'image/jpeg',
      fields: { api_key: 'k', timestamp: '17', folder: 'autobacs/promo-banners', allowed_formats: 'jpg,png,webp', signature: 's' },
    });
    expect(imageFromUpload(cloud, { status: 200, body: JSON.stringify({ secure_url: 'https://res.cloudinary.com/demo/a.jpg', public_id: 'autobacs/promo-banners/a', width: 1280, height: 320 }) }))
      .toEqual({ url: 'https://res.cloudinary.com/demo/a.jpg', publicId: 'autobacs/promo-banners/a', width: 1280, height: 320 });
    expect(() => imageFromUpload(cloud, { status: 200, body: 'nope' })).toThrow();
    expect(() => imageFromUpload(cloud, { status: 401, body: '{}' })).toThrow();
    expect(() => imageUploadRequest({ ...cloud, cloudName: 'a/b' } as ImageUploadCreds, 'image/jpeg')).toThrow();
  });
  test('r2: one presigned PUT with the signed type; the url and key are the server’s own', () => {
    expect(imageUploadRequest(r2, 'image/png')).toEqual({ url: 'https://r2.example/put', method: 'PUT', contentType: 'image/jpeg' });
    expect(imageFromUpload(r2, { status: 200, body: '' })).toEqual({ url: 'https://img.example/a.jpg', publicId: 'autobacs/promo-banners/a.jpg', width: null, height: null });
    expect(() => imageUploadRequest({ provider: 'r2', folder: 'f', uploads: [] }, 'image/jpeg')).toThrow();
    expect(() => imageUploadRequest({ provider: 'r2', folder: 'f', uploads: [{ uploadUrl: 'http://plain', key: 'k', url: 'https://x/y', contentType: 'image/jpeg' }] }, 'image/jpeg')).toThrow();
  });
  test('only a photo is uploaded; the demo sends nothing anywhere', async () => {
    const api = createMockMarketingApi();
    await expect(uploadPublicImage({ uri: 'file:///a.pdf', mimeType: 'application/pdf' }, api.bannerUploadTarget)).rejects.toThrow('Choose a photo');
    await expect(uploadPublicImage({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }, api.bannerUploadTarget)).resolves.toMatchObject({ url: 'file:///a.jpg', width: 1280 });
  });
  test('demo: a duplicate code is refused; a new coupon and an edit show after a re-read', async () => {
    const api = createMockMarketingApi();
    const body = couponBody({ ...EMPTY_COUPON, code: 'NEWYEAR' }).body!;
    await api.createCoupon(body);
    await expect(api.createCoupon(body)).rejects.toMatchObject({ status: 409 });
    const made = (await api.coupons({ page: 1, search: 'NEWYEAR' })).coupons[0];
    await api.updateCoupon(made._id, { ...body, value: 15 });
    expect((await api.coupon(made._id)).value).toBe(15);
  });
});
