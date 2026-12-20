import { ApiError, type Http } from '../src/api/http';
import { createOffersApi, offerPaths, publishErrorsOf, type CampaignDetail, type SpinPrize } from '../src/api/marketingOffers';
import { createMockOffersApi } from '../src/api/marketingOffersMock';
import {
  campaignCap, campaignDraftOf, campaignPatch, cartValuesOf, chanceText, dmLength, EMPTY_IG_RULE, emptyPrize, emptySpinDraft, igMissing,
  igRuleBody, igRuleLine, isProductMode, istDayOf, lastsText, paiseOf, prizeBody, prizeCouponLine, prizeDraftOf, spinCreateBody, spinSettingsBody,
} from '../src/lib/marketingOffers';

function fakeHttp(answer: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return answer; };
  return { http: { get: on('GET'), post: on('POST'), put: on('PUT'), patch: on('PATCH'), del: on('DELETE') } as unknown as Http, calls };
}

describe('offers: the web panel’s own requests', () => {
  test('paths match RV web exactly', () => {
    expect(offerPaths.igLog('', null)).toBe('/instagram-autodm/log');
    expect(offerPaths.igLog('failed', 'abc=')).toBe('/instagram-autodm/log?status=failed&cursor=abc%3D');
    expect(offerPaths.igMedia('X1')).toBe('/instagram-autodm/media?after=X1');
    expect(offerPaths.campaignRedemptions('festive-2026', null)).toBe('/campaigns/festive-2026/redemptions?limit=25');
    expect(offerPaths.campaignRedemptions('festive-2026', 'r9')).toBe('/campaigns/festive-2026/redemptions?limit=25&cursor=r9');
    expect(offerPaths.productSimulate('c1', ' profender ', 2)).toBe('/campaigns/c1/product-tiers/simulate?query=profender&quantity=2');
    expect(offerPaths.spinCampaigns(null)).toBe('/spin/admin/campaigns');
    expect(offerPaths.spinOdds('s1', 50)).toBe('/spin/admin/campaigns/s1/odds?paidOrdersPerDay=50');
  });

  test('switches send the wanted value; spin goes live only through publish', async () => {
    const { http, calls } = fakeHttp({ campaign: { _id: 'new' } });
    const api = createOffersApi(http);
    await api.setIgRuleActive('r1', false);
    await api.setCampaignStatus('c1', 'off');
    await api.publishSpinCampaign('s1');
    await api.switchOffSpinCampaign('s1');
    await api.cloneSpinCampaign('s1', ' diwali-next ');
    await api.prizeUploadTarget('image/jpeg');
    expect(calls).toEqual([
      { method: 'PATCH', path: '/instagram-autodm/rules/r1', body: { active: false } },
      { method: 'PATCH', path: '/campaigns/c1/status', body: { status: 'off' } },
      { method: 'POST', path: '/spin/admin/campaigns/s1/publish', body: {} },
      { method: 'PATCH', path: '/spin/admin/campaigns/s1/status', body: { status: 'off' } },
      { method: 'POST', path: '/spin/admin/campaigns/s1/clone', body: { slug: 'diwali-next' } },
      { method: 'POST', path: '/uploads/signature', body: { folder: 'spin', files: [{ contentType: 'image/jpeg' }] } },
    ]);
  });

  test('missing lists are empty, never a crash; a short spin page has no next page', async () => {
    const api = createOffersApi(fakeHttp({}).http);
    await expect(api.igRules()).resolves.toEqual([]);
    await expect(api.igLog('', null)).resolves.toEqual({ rows: [], nextCursor: null });
    await expect(api.campaignRedemptions('x', null)).resolves.toEqual({ redemptions: [], nextCursor: null });
    const short = createOffersApi(fakeHttp({ campaigns: [{ _id: 'a' }], nextCursor: '2026-01-01' }).http);
    await expect(short.spinCampaigns(null)).resolves.toMatchObject({ nextCursor: null });
  });

  test('a 422 from publish becomes the named reasons; other errors do not', () => {
    const e = new ApiError('This campaign cannot go live yet.', 422, undefined, { errors: [{ field: 'floorPrize', message: 'Add the guaranteed prize.' }] });
    expect(publishErrorsOf(e)).toEqual([{ field: 'floorPrize', message: 'Add the guaranteed prize.' }]);
    expect(publishErrorsOf(new ApiError('Nope', 500))).toBeNull();
    expect(publishErrorsOf(new Error('x'))).toBeNull();
  });
});

describe('Instagram rule form', () => {
  test('dmLength counts like RV web (trimmed message, blank line, link)', () => {
    expect(dmLength(' hi ', '')).toBe(2);
    expect(dmLength('hi', 'https://a.b')).toBe(2 + 11 + 2);
  });

  test('required fields, https link, the 1000-character limit and the post pick', () => {
    expect(igRuleBody(EMPTY_IG_RULE).errors).toMatchObject({ name: expect.any(String), keywords: expect.any(String), message: expect.any(String) });
    const ok = { ...EMPTY_IG_RULE, name: 'Price', keywords: 'price, rate', message: 'Here you go', link: 'https://autobacsindia.com/x' };
    expect(igRuleBody(ok).body).toEqual({ name: 'Price', keywords: 'price, rate', matchMode: 'contains', mediaIds: [], message: 'Here you go', link: 'https://autobacsindia.com/x' });
    expect(igRuleBody({ ...ok, link: 'http://x.y' }).errors.link).toBeTruthy();
    expect(igRuleBody({ ...ok, message: 'x'.repeat(1000) }).errors.message).toMatch(/1000/);
    expect(igRuleBody({ ...ok, allPosts: false }).errors.posts).toBeTruthy();
    // Ticked posts are sent only when "only the posts I pick" is chosen.
    expect(igRuleBody({ ...ok, allPosts: true, mediaIds: ['179'] }).body?.mediaIds).toEqual([]);
    expect(igRuleBody({ ...ok, allPosts: false, mediaIds: ['179'] }).body?.mediaIds).toEqual(['179']);
  });

  test('words on screen', () => {
    expect(igRuleLine({ matchMode: 'exact', keywords: ['PRICE', 'rate'], mediaIds: ['1'] })).toBe('Comment is exactly “PRICE” or “rate” · 1 chosen post');
    expect(igMissing({ hasAppSecret: true, hasVerifyToken: false, hasUserId: true, hasAccessToken: false })).toEqual(['verify token', 'access token']);
  });
});

describe('Campaigns', () => {
  const base: CampaignDetail = {
    _id: 'c1', slug: 's', name: 'Festive', status: 'live', audience: 'everyone', startsAt: '2026-11-30T18:30:00.000Z', endsAt: '2026-12-31T18:29:59.999Z',
    couponCode: 'F', maxRedemptions: 500, redeemedCount: 0, discountGivenRupees: 0, requireVerifiedEmail: true, requireActivation: false,
    allowKarmaStacking: false, tiers: [], resolution: 'best', maxDiscountPerOrder: null, landingPath: null,
  };

  test('cap warnings follow the server’s counters', () => {
    expect(campaignCap({ maxRedemptions: null, redeemedCount: 99 })).toBeNull();
    expect(campaignCap({ maxRedemptions: 100, redeemedCount: 80 })).toBe('near');
    expect(campaignCap({ maxRedemptions: 100, redeemedCount: 100 })).toBe('reached');
    expect(campaignCap({ maxRedemptions: 100, redeemedCount: 10 })).toBeNull();
  });

  test('IST days round-trip; nothing changed = nothing to save', () => {
    expect(istDayOf('2026-11-30T18:30:00.000Z')).toBe('2026-12-01');
    expect(campaignPatch(base, campaignDraftOf(base)).patch).toBeNull();
  });

  test('only the changed fields are sent, dates as IST start / end of day', () => {
    const d = { ...campaignDraftOf(base), maxDiscountPerOrder: '15000', maxRedemptions: '', endsOn: '2027-01-05', allowKarmaStacking: true };
    expect(campaignPatch(base, d).patch).toEqual({
      maxDiscountPerOrder: 15000, maxRedemptions: null, endsAt: '2027-01-05T18:29:59.999Z', allowKarmaStacking: true,
    });
  });

  test('bad numbers and an end before the start are refused', () => {
    const d = campaignDraftOf(base);
    expect(campaignPatch(base, { ...d, maxRedemptions: '-3' }).errors.maxRedemptions).toBeTruthy();
    expect(campaignPatch(base, { ...d, endsOn: '2026-11-01' }).errors.endsOn).toBeTruthy();
  });

  test('product mode is derived from the saved ladder; cart values parse like RV web', () => {
    expect(isProductMode({ productTiers: [] })).toBe(false);
    expect(isProductMode({ productTiers: [{ code: 'a', percent: 4 }] })).toBe(true);
    expect(cartValuesOf('25000, x, 50000,, -1')).toEqual([25000, 50000]);
  });
});

describe('Spin to win', () => {
  test('rupees typed → paise sent', () => {
    expect(paiseOf('1500')).toBe(150000);
    expect(paiseOf('99.5')).toBe(9950);
    expect(paiseOf('')).toBe(0);
    expect(paiseOf('1,500')).toBeUndefined();
  });

  test('a new campaign: slug rules, dates and RV web’s body', () => {
    const now = Date.parse('2026-12-20T04:30:00.000Z');
    const d = { ...emptySpinDraft(now), slug: 'diwali-2026', name: ' Diwali ', minOrderRupees: '1000' };
    const r = spinCreateBody(d);
    expect(r.body).toMatchObject({
      slug: 'diwali-2026', name: 'Diwali', goodieWinRatePercent: 20, segmentCount: 8, maxSpinsPerUserPerCampaign: 1, minOrderValuePaise: 100000,
      terms: null, reviewCta: { enabled: true, headline: 'Loved your order?', url: null },
    });
    expect(Date.parse(r.body!.endsAt) - Date.parse(r.body!.startsAt)).toBeGreaterThan(29 * 86400_000);
    expect(spinCreateBody({ ...d, slug: 'Diwali 2026' }).errors.slug).toBeTruthy();
    expect(spinCreateBody({ ...d, goodieWinRatePercent: '0' }).errors.goodieWinRatePercent).toBeTruthy();
    expect(spinCreateBody({ ...d, segmentCount: '20' }).errors.segmentCount).toBeTruthy();
    expect(spinCreateBody({ ...d, ends: d.starts }).errors.ends).toBeTruthy();
    expect(spinSettingsBody({ ...d, maxSpins: 'null' }).body).toMatchObject({ maxSpinsPerUserPerCampaign: null });
    expect(spinSettingsBody(d).body).not.toHaveProperty('slug');
  });

  const saved: SpinPrize = {
    _id: 'p1', campaign: 's1', kind: 'goodie', name: 'Cloth', sku: 'MF', shortLabel: null, imageUrl: null, active: true, stockTotal: 60,
    stockRemaining: 22, stockAwarded: 38, minOrderValuePaise: 50000, maxWinsPerDay: null, isFloorPrize: false, couponType: 'fixed',
    couponValue: 0, couponMinCartValue: 0, couponValidDays: 30, karmaPoints: 0,
  };

  test('a new goodie and the guaranteed coupon prize, as RV web sends them', () => {
    expect(prizeBody({ ...emptyPrize(), name: 'Cloth', sku: 'MF' }, null).body).toEqual({
      name: 'Cloth', shortLabel: null, sku: 'MF', minOrderValuePaise: 0, maxWinsPerDay: null, kind: 'goodie', stockTotal: 10, isFloorPrize: false, karmaPoints: 0, imageUrl: null,
    });
    expect(prizeBody({ ...emptyPrize(true), name: '₹200 off' }, null).body).toEqual({
      name: '₹200 off', shortLabel: null, sku: null, minOrderValuePaise: 0, maxWinsPerDay: null, kind: 'coupon', stockTotal: null, isFloorPrize: true,
      couponType: 'fixed', couponValue: 200, couponValidDays: 30, couponMinCartValue: 0, karmaPoints: 0, imageUrl: null,
    });
    expect(prizeBody({ ...emptyPrize(), name: 'X', stockTotal: '' }, null).errors.stockTotal).toMatch(/guaranteed/);
  });

  test('edit never sends type or the guaranteed flag, and stock cannot drop below what was given', () => {
    const d = prizeDraftOf(saved);
    expect(d.minOrderRupees).toBe('500');
    const body = prizeBody({ ...d, stockTotal: '80' }, saved).body;
    expect(body).toEqual({ name: 'Cloth', shortLabel: null, sku: 'MF', minOrderValuePaise: 50000, maxWinsPerDay: null, stockTotal: 80, imageUrl: null });
    expect(prizeBody({ ...d, stockTotal: '30' }, saved).errors.stockTotal).toMatch(/38/);
    const floor = { ...saved, isFloorPrize: true, kind: 'coupon' as const, stockTotal: null, couponValue: 200 };
    expect(prizeBody(prizeDraftOf(floor), floor).body).not.toHaveProperty('stockTotal');
  });

  test('coupon limits', () => {
    const d = { ...emptyPrize(true), name: 'X' };
    expect(prizeBody({ ...d, couponType: 'percentage', couponValue: '150' }, null).errors.couponValue).toBeTruthy();
    expect(prizeBody({ ...d, couponValidDays: '400' }, null).errors.couponValidDays).toBeTruthy();
    expect(prizeBody({ ...d, couponType: 'free_shipping', couponValue: '' }, null).body).toBeTruthy();
  });

  test('words on screen print the server’s figures', () => {
    expect(prizeCouponLine({ couponType: 'fixed', couponValue: 200, couponMinCartValue: 1500, couponValidDays: 30 })).toBe('₹200 off · min cart ₹1500 · valid 30 days');
    expect(prizeCouponLine({ couponType: 'free_shipping', couponValue: 0, couponMinCartValue: 0, couponValidDays: 0 })).toBe('free shipping');
    expect(chanceText(0.125)).toBe('12.5%');
    expect(lastsText(null)).toBe('Never runs out');
    expect(lastsText(6.4)).toBe('6 days');
  });
});

describe('demo data', () => {
  test('publish without a guaranteed prize answers with named reasons, like the server', async () => {
    const api = createMockOffersApi();
    const c = await api.createSpinCampaign({ slug: 'test-x', name: 'T', startsAt: '2026-12-20T00:00:00.000Z', endsAt: '2027-01-20T00:00:00.000Z', goodieWinRatePercent: 20, segmentCount: 8, maxSpinsPerUserPerCampaign: 1, minOrderValuePaise: 0, terms: null });
    expect(c.status).toBe('draft');
    const err = await api.publishSpinCampaign(c._id).catch((e: unknown) => e);
    expect(publishErrorsOf(err)?.map((e) => e.field)).toEqual(['floorPrize', 'prizes']);
    await api.setIgRuleActive('ig1', false);
    await api.setIgRuleActive('ig1', false); // a second press lands on the same state
    expect((await api.igRules()).find((r) => r.id === 'ig1')?.active).toBe(false);
  });
});
