import { createOffersApi, offerPaths, type CampaignDetail, type CampaignMember, type TierPreview } from '../src/api/marketingOffers';
import type { Http } from '../src/api/http';
import {
  allMembers, assignQuestion, laddersMoved, membersCsv, membersOf, newTier, previewLine, settingsChanges, settingsMoved, tierDraftsOf, tiersSave,
} from '../src/lib/campaignTiers';

const base: CampaignDetail = {
  _id: 'c1', slug: 'x', name: 'X', status: 'live', audience: 'list', startsAt: null, endsAt: null, couponCode: null, maxRedemptions: null, redeemedCount: 0, discountGivenRupees: 0,
  requireVerifiedEmail: true, requireActivation: false, allowKarmaStacking: false, resolution: 'best', maxDiscountPerOrder: 5000, landingPath: null, tiers: [], productTiers: [],
};
const cart: CampaignDetail = { ...base, tiers: [{ id: 'silver', label: 'Silver', minCartValue: 25000, maxCartValue: 99999, percent: 5, maxDiscount: 2000 }, { id: 'gold', label: null, minCartValue: 100000, percent: 10, maxDiscount: null }] };
const prod: CampaignDetail = { ...base, productTiers: [{ code: 'pro', label: 'Profender', percent: 8, matchQueries: ['profender', 'monotube'] }, { code: 'rest', label: 'Rest', percent: 4, isDefault: true }] };

describe('cart tiers', () => {
  const rows = tierDraftsOf(cart, 'cart');
  test('untouched: nothing to save', () => {
    expect(tiersSave(cart, rows, 'cart')).toEqual({ patch: null, errors: {}, error: '', changes: [] });
  });
  test('one percent: only the ladder goes, with the hidden upper limit still in it', () => {
    const r = tiersSave(cart, rows.map((x) => (x.key === 'silver' ? { ...x, percent: '6.5', max: '' } : x)), 'cart');
    expect(r.patch).toEqual({ tiers: [{ ...cart.tiers[0], percent: 6.5, maxDiscount: null }, cart.tiers[1]] });
    expect(r.changes).toEqual(['Silver from 5% to 6.5%', 'Silver most it can save from ₹2,000 to no limit']);
  });
  test('a new tier has an unused id; a removed one is said', () => {
    const added = { ...newTier([...rows, { ...rows[0], key: 'tier3' }], 'cart') };
    expect(added.key).toBe('tier4');
    const r = tiersSave(cart, [rows[1], { ...added, from: '200000', max: '15000' }], 'cart');
    expect(r.patch?.tiers?.[1]).toEqual({ id: 'tier4', percent: 10, minCartValue: 200000, maxDiscount: 15000 });
    expect(r.changes).toEqual(['new tier tier4: 10% off from a cart of ₹2,00,000, at most ₹15,000', 'Silver (5%) removed']);
  });
  test('mistakes are refused', () => {
    for (const bad of [{ percent: '0' }, { percent: '101' }, { percent: '' }, { from: '-1' }, { max: 'x' }]) {
      const r = tiersSave(cart, [{ ...rows[0], ...bad }, rows[1]], 'cart');
      expect(r.patch).toBeNull();
      expect(Object.keys(r.errors)).toEqual(['silver']);
    }
    expect(tiersSave(cart, [], 'cart')).toMatchObject({ patch: null, error: 'At least one tier is needed.' });
  });
});

describe('product tiers', () => {
  const rows = tierDraftsOf(prod, 'product');
  test('the saved search words always go back, and only the product ladder is sent', () => {
    const r = tiersSave(prod, rows.map((x) => (x.key === 'pro' ? { ...x, percent: '7' } : x)), 'product');
    expect(r.patch).toEqual({ productTiers: [{ code: 'pro', label: 'Profender', percent: 7, matchQueries: ['profender', 'monotube'] }, prod.productTiers![1]] });
    expect(r.changes).toEqual(['Profender from 8% to 7%']);
  });
  test('exactly one tier is for everything else', () => {
    expect(tiersSave(prod, rows.map((x) => ({ ...x, isDefault: false })), 'product')).toMatchObject({ patch: null, error: expect.stringMatching(/Exactly one/) });
    const r = tiersSave(prod, rows.map((x) => ({ ...x, isDefault: x.key === 'pro' })), 'product');
    expect(r.patch?.productTiers?.map((t) => [t.code, t.isDefault])).toEqual([['pro', true], ['rest', false]]);
    expect(r.changes).toEqual(['“everything else” is now Profender (8%)']);
  });
  test('someone else’s change to a ladder or a setting is seen; a redemption is not one', () => {
    expect(laddersMoved(prod, { ...prod, redeemedCount: 9 })).toBe(false);
    expect(laddersMoved(prod, { ...prod, productTiers: [{ ...prod.productTiers![0], percent: 9 }, prod.productTiers![1]] })).toBe(true);
    expect(settingsMoved(prod, { ...prod, redeemedCount: 9 })).toBe(false);
    expect(settingsMoved(prod, { ...prod, maxRedemptions: 10 })).toBe(true);
  });
  test('settings are said from and to', () => {
    expect(settingsChanges(base, { maxDiscountPerOrder: null, maxRedemptions: 50, audience: 'everyone' })).toEqual([
      'most an order can save from ₹5,000 to no ceiling', 'maximum redemptions from no cap to 50', 'who qualifies from invited only to everyone',
    ]);
  });
});

describe('putting products in a tier', () => {
  const p: TierPreview = {
    query: 'pro', tierCode: 'pro', matched: 2, catalogueTotal: 1000, ratio: 0.002, truncated: false, requiresConfirmation: true, warning: 'That is most of the shop.', onSaleCount: 1, movedByOverlap: 0,
    products: [
      { id: 'a', name: 'A', brand: null, price: 1, onSale: true, currentTier: null, resultingTier: 'pro' },
      { id: 'b', name: 'B', brand: null, price: 1, onSale: false, currentTier: 'rest', resultingTier: 'rest' },
    ],
  };
  test('the line and the question use the server’s figures and its warning', () => {
    expect(previewLine(p)).toBe('2 products match “pro”: 0.2% of 1000 active products. 1 already on offer, so those get 2% instead.');
    expect(assignQuestion(p, ['a', 'b'], prod.productTiers!)).toBe('Put 2 products in Profender (8% off)? Now: no tier (1), Rest (1). 1 will stay in a lower tier. That is most of the shop.');
    expect(assignQuestion({ ...p, requiresConfirmation: false }, ['a'], prod.productTiers!)).toBe('Put 1 product in Profender (8% off)? Now: no tier (1).');
  });
});

describe('invited customers', () => {
  test('lines to people; a line with no email is counted, not sent', () => {
    expect(membersOf('Asha Nair, asha@x.test\n\nb@x.test\r\nno email here\nc@x.test,Chris')).toEqual({
      members: [{ email: 'asha@x.test', name: 'Asha Nair' }, { email: 'b@x.test', name: null }, { email: 'c@x.test', name: 'Chris' }], skipped: ['no email here'],
    });
  });
  const m = (i: number): CampaignMember => ({ _id: `${i}`, email: `${i}@x.test`, name: 'A "B", C', status: 'claimed', claimedAt: null, redeemedAt: null, discountRupees: 0, reviewNote: null, phone: null, address: 'Line 1\nLine 2', pincode: null, state: null });
  test('the CSV walks every page, quotes commas and lines, and starts with the Excel mark', async () => {
    const seen: (string | null)[] = [];
    const rows = await allMembers(async (cursor) => { seen.push(cursor); return cursor ? { members: [m(2)], nextCursor: null } : { members: [m(1)], nextCursor: 'k' }; });
    expect(seen).toEqual([null, 'k']);
    const csv = membersCsv(rows);
    expect(csv.startsWith('\uFEFFName,Email,Phone,Delivery Address,Pincode,State,Status,Signed in at,Used it at,Saved (₹),Note\n')).toBe(true);
    expect(csv).toContain('"A ""B"", C","1@x.test","","Line 1\nLine 2","","","Signed in","","","0",""');
    await expect(allMembers(async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
  test('addresses and bodies', async () => {
    expect(offerPaths.members('c1', { status: 'claimed', q: ' a&b ', cursor: 'z' })).toBe('/campaigns/c1/members?limit=50&status=claimed&q=a%26b&cursor=z');
    expect(offerPaths.tierPreview('c1', 'pro', ' x y ')).toBe('/campaigns/c1/product-tiers/preview?tierCode=pro&query=x%20y');
    const calls: unknown[] = [];
    const api = createOffersApi({ post: async (path: string, b: unknown) => { calls.push([path, b]); return { inserted: 1 }; } } as unknown as Http);
    await expect(api.importMembers('c1', [{ email: 'a@x.test', name: null }])).resolves.toEqual({ inserted: 1, updated: 0, rejected: [] });
    await api.assignTier('c1', { tierCode: 'pro', query: 'q', productIds: ['a'], confirm: false });
    expect(calls).toEqual([['/campaigns/c1/members', { members: [{ email: 'a@x.test', name: null }] }], ['/campaigns/c1/product-tiers', { tierCode: 'pro', query: 'q', productIds: ['a'], confirm: false }]]);
  });
});
