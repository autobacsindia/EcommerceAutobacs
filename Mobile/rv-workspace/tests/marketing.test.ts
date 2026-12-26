import { createMarketingApi, marketingPaths, nextPageOf, type FestivalTheme } from '../src/api/marketing';
import { createMockMarketingApi } from '../src/api/marketingMock';
import { MARKETING_AREAS, couponLine, couponUsage, festivalStatus, festivalSwitchBody } from '../src/lib/marketing';
import type { Http } from '../src/api/http';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('marketing: the web panel’s own requests', () => {
  test('lists ask the server for one bounded page and search server-side', () => {
    expect(marketingPaths.coupons(1, '')).toBe('/coupons?page=1&limit=20');
    expect(marketingPaths.coupons(3, ' xmas 50 ')).toBe('/coupons?page=3&limit=20&search=xmas%2050');
    expect(marketingPaths.banners(null)).toBe('/promo-banners/admin');
    expect(marketingPaths.banners('2026-12-01T10:00:00.000Z')).toBe('/promo-banners/admin?before=2026-12-01T10%3A00%3A00.000Z');
    expect(marketingPaths.consultations(1, 'all', '')).toBe('/consultation/admin?page=1&limit=15');
    expect(marketingPaths.consultations(2, 'new', 'thar')).toBe('/consultation/admin?page=2&limit=15&status=new&search=thar');
  });

  test('switches send exactly what RV web sends — the wanted value, no version field', async () => {
    const { http, calls } = fakeHttp({ theme: {} });
    const api = createMarketingApi(http);
    await api.setCouponActive('c/1', false);
    await api.setBannerActive('b1', true);
    await api.saveFestivalTheme({ enabled: true, themeKey: 'christmas', startsAt: null, endsAt: '2026-12-31T18:29:00.000Z' });
    await api.setConsultationStatus('k1', 'contacted');
    expect(calls).toEqual([
      { method: 'PUT', path: '/coupons/c%2F1', body: { isActive: false } },
      { method: 'PATCH', path: '/promo-banners/admin/b1/toggle', body: { isActive: true } },
      { method: 'PUT', path: '/festival-theme/admin', body: { enabled: true, themeKey: 'christmas', startsAt: null, endsAt: '2026-12-31T18:29:00.000Z' } },
      { method: 'PATCH', path: '/consultation/admin/k1/status', body: { status: 'contacted' } },
    ]);
  });

  test('a missing list in the answer is an empty page, never a crash', async () => {
    const api = createMarketingApi(fakeHttp({}).http);
    await expect(api.coupons({ page: 2, search: '' })).resolves.toEqual({ coupons: [], page: 2, pages: 1, total: 0 });
    await expect(api.banners(null)).resolves.toEqual({ banners: [], nextCursor: null });
    await expect(api.consultations({ page: 1, status: 'all', search: '' })).resolves.toMatchObject({ data: [], pagination: { page: 1, pages: 1 } });
  });

  test('"Show more" stops at the server’s last page', () => {
    expect(nextPageOf({ page: 1, pages: 3 })).toBe(2);
    expect(nextPageOf({ page: 3, pages: 3 })).toBeNull();
    expect(nextPageOf({ page: 1, pages: 0 })).toBeNull();
  });
});

describe('marketing: what the screens print', () => {
  test('every RV web marketing area is listed once, in the web’s order', () => {
    expect(MARKETING_AREAS.map((a) => a.label)).toEqual([
      'Products', 'Brands', 'Categories', 'Vehicles', 'Orders', 'Extra payments received', 'Blog & media', 'Page SEO', 'Coupons', 'QR coupons', 'Campaigns',
      'Spin to win', 'Promo banners', 'Festival theme', 'Leads', 'Instagram auto-DM', 'Consultations', 'Messages sent to customers', 'Website errors',
    ]);
    // The marketing offers open on the phone now.
    expect(MARKETING_AREAS.find((a) => a.key === 'campaigns')?.href).toBe('/marketing/campaigns');
    expect(MARKETING_AREAS.find((a) => a.key === 'spin')?.href).toBe('/marketing/spin');
    expect(MARKETING_AREAS.find((a) => a.key === 'instagram-autodm')?.href).toBe('/marketing/instagram');
    // An area either opens a screen here or says why it stays on RV web.
    for (const a of MARKETING_AREAS) expect(Boolean(a.href) !== Boolean(a.webOnly)).toBe(true);
    // The catalogue and content areas open their phone screens.
    const href = (key: string) => MARKETING_AREAS.find((a) => a.key === key)?.href;
    expect(href('products')).toBe('/marketing/products');
    expect(href('brands')).toBe('/marketing/brands');
    expect(href('categories')).toBe('/marketing/categories');
    expect(href('vehicles')).toBe('/marketing/vehicles');
    expect(href('blog')).toBe('/marketing/blog');
    expect(href('seo')).toBe('/marketing/seo');
  });

  test('a coupon is described from its saved values, as RV web does', () => {
    expect(couponLine({ type: 'percentage', value: 10, maxDiscountAmount: 500 })).toBe('10% off (max ₹500)');
    expect(couponLine({ type: 'percentage', value: 15, maxDiscountAmount: null })).toBe('15% off');
    expect(couponLine({ type: 'fixed', value: 750 })).toBe('₹750 off');
    expect(couponLine({ type: 'free_shipping', value: 0 })).toBe('Free shipping');
    expect(couponUsage({ usedCount: 41, usageLimit: 300 })).toBe('41 used of 300');
    expect(couponUsage({ usedCount: 7, usageLimit: null })).toBe('7 used');
  });

  const theme = (over: Partial<FestivalTheme>): FestivalTheme => ({ enabled: true, themeKey: 'christmas', startsAt: null, endsAt: null, live: false, updatedAt: null, ...over });

  test('festival status follows the server’s `live`, then the switch and dates', () => {
    const now = Date.parse('2026-12-07T06:00:00.000Z');
    expect(festivalStatus(theme({ live: true }), now)).toBe('Christmas is showing on the website now');
    expect(festivalStatus(theme({ enabled: false }), now)).toBe('Off');
    expect(festivalStatus(theme({ startsAt: '2026-12-20T00:00:00.000Z' }), now)).toBe('On — it starts at the start date');
    expect(festivalStatus(theme({ endsAt: '2026-12-01T00:00:00.000Z' }), now)).toBe('Ended — switched off automatically');
    expect(festivalStatus(theme({ themeKey: 'holi', live: true }), now)).toBe('The festival theme is showing on the website now');
  });

  test('the switch sends the saved theme and dates back untouched', () => {
    const saved = theme({ startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-31T18:29:00.000Z', live: true });
    expect(festivalSwitchBody(saved, false)).toEqual({ enabled: false, themeKey: 'christmas', startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-31T18:29:00.000Z' });
    expect(festivalSwitchBody(theme({ themeKey: '' }), true)).toEqual({ enabled: true, themeKey: 'diwali', startsAt: null, endsAt: null });
  });
});

describe('marketing demo data', () => {
  test('a switch only shows after the "server" answered and the list is read again', async () => {
    const api = createMockMarketingApi();
    const before = (await api.coupons({ page: 1, search: 'welcome' })).coupons[0];
    expect(before.isActive).toBe(true);
    await api.setCouponActive(before._id, false);
    await api.setCouponActive(before._id, false); // a second press lands on the same state
    expect((await api.coupons({ page: 1, search: 'WELCOME' })).coupons[0].isActive).toBe(false);
    await expect(api.setBannerActive('nope', true)).rejects.toMatchObject({ status: 404 });
    const saved = await api.saveFestivalTheme(festivalSwitchBody(await api.festivalTheme(), false));
    expect(saved).toMatchObject({ enabled: false, live: false, themeKey: 'christmas' });
  });
});
