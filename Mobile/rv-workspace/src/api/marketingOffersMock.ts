/**
 * Demo data for Instagram auto-DM, Campaigns and Spin to win
 * (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is sent anywhere. The figures
 * that are money on the real server (discounts, odds, what a cart saves) are
 * fixed demo numbers here — the phone never works them out.
 */
import { ApiError } from './http';
import type {
  CampaignDetail, CampaignMember, CampaignReport, CampaignRedemption, IgLogRow, IgMedia, IgRule, OffersApi, SpinCampaign, SpinPrize, TierAssignment,
} from './marketingOffers';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const ahead = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();

const rules: IgRule[] = [
  { id: 'ig1', name: 'Android player price', keywords: ['price', 'rate'], matchMode: 'contains', mediaIds: [], message: 'Hi! Thanks for asking 🙌 Here are the price and details:', link: 'https://autobacsindia.com/offers', active: true, createdAt: ago(80), updatedAt: ago(20) },
  { id: 'ig2', name: 'Jimny lift kit', keywords: ['LIFT'], matchMode: 'exact', mediaIds: ['17900000000000001'], message: 'Here is the Jimny lift kit page.', link: '', active: false, createdAt: ago(300), updatedAt: ago(200) },
];
const log: IgLogRow[] = [
  { id: 'lg1', username: 'drive.kochi', comment: 'price?', keyword: 'price', ruleName: 'Android player price', status: 'sent', reason: null, errorCode: null, at: ago(2), leadId: 'l1', leadError: null },
  { id: 'lg2', username: 'thar_fan', comment: 'Rate please', keyword: 'rate', ruleName: 'Android player price', status: 'failed', reason: 'They have not messaged us before, so Instagram blocked the DM.', errorCode: '551', at: ago(9), leadId: null, leadError: null },
  { id: 'lg3', username: null, comment: 'price', keyword: 'price', ruleName: 'Android player price', status: 'skipped', reason: 'Already sent for this comment.', errorCode: null, at: ago(30), leadId: null, leadError: 'No phone number to add to GTM.' },
];
const media: IgMedia[] = [
  { id: '17900000000000001', caption: 'Jimny on 2-inch lift', permalink: null, kind: 'VIDEO', thumbnail: null, at: ago(48) },
  { id: '17900000000000002', caption: 'New Android player fitted in a Hilux', permalink: null, kind: 'VIDEO', thumbnail: null, at: ago(96) },
];

const campaigns: CampaignDetail[] = [
  {
    _id: 'cm1', slug: 'festive-2026', name: 'Festive 2026', status: 'live', audience: 'everyone', startsAt: ago(500), endsAt: ahead(12), couponCode: 'FESTIVE26',
    maxRedemptions: 500, redeemedCount: 412, discountGivenRupees: 186500, requireVerifiedEmail: true, requireActivation: false, allowKarmaStacking: false,
    tiers: [], productTiers: [{ code: 'profender', label: 'Profender', percent: 8, matchQueries: ['profender'] }, { code: 'rest', label: 'Everything else', percent: 4, isDefault: true }],
    resolution: 'best', maxDiscountPerOrder: 15000, landingPath: '/festive',
  },
  {
    _id: 'cm2', slug: 'members-day', name: 'Members day', status: 'draft', audience: 'list', startsAt: null, endsAt: null, couponCode: null,
    maxRedemptions: null, redeemedCount: 0, discountGivenRupees: 0, requireVerifiedEmail: true, requireActivation: true, allowKarmaStacking: true,
    tiers: [{ id: 'tier1', label: 'Silver', minCartValue: 25000, percent: 5, maxDiscount: 2000 }, { id: 'tier2', label: 'Gold', minCartValue: 100000, percent: 10, maxDiscount: null }],
    resolution: 'best', maxDiscountPerOrder: null, landingPath: '/members',
  },
];
const blankMember: CampaignMember = {
  _id: '', email: '', name: null, status: 'invited', claimedAt: null, redeemedAt: null, discountRupees: 0, reviewNote: null, phone: null, address: null, pincode: null, state: null,
};
const members: CampaignMember[] = [
  { ...blankMember, _id: 'mb1', email: 'asha@example.test', name: 'Asha Nair', status: 'redeemed', claimedAt: ago(30), redeemedAt: ago(20), discountRupees: 2000, address: '12 Demo Road', pincode: '682001', state: 'Kerala', phone: '9000000000' },
  { ...blankMember, _id: 'mb2', email: 'vivek@example.test', name: 'Vivek', reviewNote: 'Address is missing the house number' },
];
const tierRows: TierAssignment[] = [{ _id: 'ta1', tierCode: 'profender', matchedCodes: ['profender'], matchedQueries: ['profender'], product: { _id: 'pd0', name: 'Profender monotube' } }];
const redemptions: CampaignRedemption[] = [
  { _id: 'rd1', code: 'FESTIVE26', discountAmount: 1200, createdAt: ago(4), user: { _id: 'u1', name: 'Rahul Menon', email: 'rahul@example.test' }, order: { _id: 'or00000000000001', status: 'processing', paymentStatus: 'paid', totalAmount: 28800, createdAt: ago(4) } },
  { _id: 'rd2', code: 'FESTIVE26', discountAmount: 600, createdAt: ago(10), user: null, order: { _id: 'or00000000000002', status: 'pending', paymentStatus: 'pending', totalAmount: 14400, createdAt: ago(10) } },
];

let spins: SpinCampaign[] = [
  { _id: 'sp1', slug: 'diwali-2026', name: 'Diwali 2026', status: 'live', startsAt: ago(200), endsAt: ahead(20), minOrderValuePaise: 100000, maxSpinsPerUserPerCampaign: 1, goodieWinRatePercent: 20, segmentCount: 8, reviewCta: { enabled: true, headline: 'Loved your order?', url: null }, terms: null, createdAt: ago(210) },
];
let prizes: SpinPrize[] = [
  { _id: 'pz1', campaign: 'sp1', kind: 'coupon', name: '₹200 off your next order', sku: null, shortLabel: '₹200 off', imageUrl: null, active: true, stockTotal: null, stockRemaining: null, stockAwarded: 140, minOrderValuePaise: 0, maxWinsPerDay: null, isFloorPrize: true, couponType: 'fixed', couponValue: 200, couponMinCartValue: 1500, couponValidDays: 30, karmaPoints: 0 },
  { _id: 'pz2', campaign: 'sp1', kind: 'goodie', name: 'Microfibre cloth', sku: 'GOODIE-MF', shortLabel: 'Cloth', imageUrl: null, active: true, stockTotal: 60, stockRemaining: 22, stockAwarded: 38, minOrderValuePaise: 0, maxWinsPerDay: null, isFloorPrize: false, couponType: 'fixed', couponValue: 0, couponMinCartValue: 0, couponValidDays: 30, karmaPoints: 0 },
];

const camp = (slug: string) => {
  const c = campaigns.find((x) => x.slug === slug);
  if (!c) throw new ApiError('Campaign not found', 404);
  return c;
};

export function createMockOffersApi(): OffersApi {
  return {
    async igStatus() { await wait(); return { enabled: true, hasAppSecret: true, hasVerifyToken: true, hasUserId: true, hasAccessToken: false, ready: false }; },
    async igRules() { await wait(); return rules.map((r) => ({ ...r, keywords: [...r.keywords], mediaIds: [...r.mediaIds] })); },
    async createIgRule(body) {
      await wait();
      rules.unshift({ id: `ig${Date.now()}`, ...body, keywords: body.keywords.split(',').map((k) => k.trim()).filter(Boolean), active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    },
    async updateIgRule(id, body) {
      await wait();
      const r = rules.find((x) => x.id === id);
      if (!r) throw new ApiError('Rule not found.', 404);
      Object.assign(r, body, { keywords: body.keywords.split(',').map((k) => k.trim()).filter(Boolean), updatedAt: new Date().toISOString() });
    },
    async setIgRuleActive(id, active) {
      await wait();
      const r = rules.find((x) => x.id === id);
      if (!r) throw new ApiError('Rule not found.', 404);
      r.active = active;
    },
    async igLog(status, cursor) {
      await wait();
      const rows = log.filter((r) => !status || r.status === status);
      const counts = { sent: 0, failed: 0, skipped: 0, retrying: 0, sending: 0 };
      for (const r of log) counts[r.status] += 1;
      return { rows: rows.map((r) => ({ ...r })), nextCursor: null, ...(cursor ? {} : { counts }) };
    },
    async igMedia() { await wait(); return { media: media.map((m) => ({ ...m })), nextCursor: null, error: null }; },

    async campaigns() { await wait(); return campaigns.map((c) => ({ ...c })); },
    async setCampaignStatus(id, status) {
      await wait();
      const c = campaigns.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found', 404);
      if (status === 'live' && c.audience === 'everyone' && c.maxRedemptions == null) throw new ApiError('An open campaign needs a redemption cap before it can go live.', 400);
      c.status = status;
    },
    async campaign(slug) { await wait(); return { ...camp(slug) }; },
    async campaignReport(slug): Promise<CampaignReport> {
      await wait();
      const c = camp(slug);
      return {
        members: { invited: 0, claimed: 0, redeemed: 0, total: c.audience === 'list' ? 191 : 0 },
        redeemedCount: c.redeemedCount, maxRedemptions: c.maxRedemptions, discountGivenRupees: c.discountGivenRupees,
        remainingExposureRupees: c.maxRedemptions != null && c.maxDiscountPerOrder != null ? (c.maxRedemptions - c.redeemedCount) * c.maxDiscountPerOrder : null,
        money: c.couponCode ? { paid: { count: 380, discount: 172000, revenue: 9800000, avgOrderValue: 25789 }, unpaid: { count: 30, discount: 14000 }, refunded: { count: 2, discount: 500 }, total: 412 } : null,
      };
    },
    async campaignRedemptions(slug) { await wait(); return { redemptions: camp(slug).couponCode ? redemptions.map((r) => ({ ...r })) : [], nextCursor: null }; },
    async updateCampaign(id, patch) {
      await wait();
      const c = campaigns.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found', 404);
      Object.assign(c, patch);
    },
    async simulateCampaign(_id, cartValues) { await wait(); return cartValues.map((v) => ({ cartRupees: v, discountRupees: v >= 100000 ? Math.round(v * 0.1) : v >= 25000 ? Math.min(2000, Math.round(v * 0.05)) : 0, label: v >= 100000 ? 'Gold' : v >= 25000 ? 'Silver' : null })); },
    async simulateProducts(_id, query) {
      await wait();
      return { matched: 2, unassignedCount: 1, orderCapRupees: 15000, truncated: false, products: [
        { id: 'p1', name: `Profender shock (${query})`, price: 42000, tierLabel: 'Profender', percent: 8, onSaleCapped: false, unassigned: false, savesRupees: 3360 },
        { id: 'p2', name: 'Seat cover', price: 6000, tierLabel: 'Everything else', percent: 4, onSaleCapped: false, unassigned: true, savesRupees: 240 },
      ] };
    },

    async tierAssignments(_id, tierCode) {
      await wait();
      const rows = tierRows.filter((r) => !tierCode || r.tierCode === tierCode);
      return { rows: rows.map((r) => ({ ...r })), nextCursor: null, counts: { profender: tierRows.length } };
    },
    async previewTier(_id, tierCode, query) {
      await wait();
      const all = query.trim().length < 3;
      return {
        query: query.trim(), tierCode, matched: 2, catalogueTotal: 930, ratio: all ? 0.9 : 0.002, truncated: false, requiresConfirmation: all,
        warning: all ? 'This search matches most of the catalogue.' : null, onSaleCount: 1, movedByOverlap: 0,
        products: [
          { id: 'pd1', name: 'Profender shock absorber set', brand: 'Profender', price: 42000, onSale: false, currentTier: null, resultingTier: tierCode },
          { id: 'pd2', name: 'Profender lift kit', brand: 'Profender', price: 68000, onSale: true, currentTier: 'rest', resultingTier: tierCode },
        ],
      };
    },
    async assignTier(_id, { tierCode, query, productIds }) {
      await wait();
      for (const pid of productIds) tierRows.push({ _id: `ta${Date.now()}${pid}`, tierCode, matchedCodes: [tierCode], matchedQueries: [query], product: { _id: pid, name: pid === 'pd1' ? 'Profender shock absorber set' : 'Profender lift kit' } });
    },
    async tierDrift() { await wait(); return { unassigned: 1, byTier: [{ tierCode: 'profender', label: 'Profender', query: 'profender', missing: [{ id: 'pd9', name: 'Profender steering damper' }] }] }; },
    async campaignMembers(_id, { status, q }) {
      await wait();
      const t = q.trim().toLowerCase();
      const rows = members.filter((m) => (!status || m.status === status) && (!t || `${m.name ?? ''} ${m.email}`.toLowerCase().includes(t)));
      const n = (s: string) => members.filter((m) => m.status === s).length;
      return { members: rows.map((m) => ({ ...m })), nextCursor: null, counts: { invited: n('invited'), claimed: n('claimed'), redeemed: n('redeemed'), total: members.length } };
    },
    async importMembers(_id, list) {
      await wait();
      let inserted = 0;
      for (const x of list) {
        const had = members.find((m) => m.email === x.email.toLowerCase());
        if (had) had.name = x.name ?? had.name;
        else { inserted += 1; members.push({ ...blankMember, _id: `mb${members.length + 1}`, email: x.email.toLowerCase(), name: x.name }); }
      }
      return { inserted, updated: list.length - inserted, rejected: [] };
    },
    async spinCampaigns() { await wait(); return { campaigns: spins.map((s) => ({ ...s })), nextCursor: null }; },
    async createSpinCampaign(body) {
      await wait();
      if (spins.some((s) => s.slug === body.slug)) throw new ApiError('That slug is already used.', 409);
      const c: SpinCampaign = { _id: `sp${Date.now()}`, slug: body.slug ?? '', status: 'draft', createdAt: new Date().toISOString(), ...body, reviewCta: { enabled: true, headline: body.reviewCta?.headline ?? null, url: body.reviewCta?.url ?? null } };
      spins = [c, ...spins];
      return { ...c };
    },
    async updateSpinCampaign(id, body) {
      await wait();
      const c = spins.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found.', 404);
      Object.assign(c, body);
    },
    async publishSpinCampaign(id) {
      await wait();
      const c = spins.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found.', 404);
      const mine = prizes.filter((p) => p.campaign === id && p.active);
      const errors = [
        ...(mine.some((p) => p.isFloorPrize) ? [] : [{ field: 'floorPrize', message: 'Add the guaranteed prize.' }]),
        ...(mine.some((p) => !p.isFloorPrize) ? [] : [{ field: 'prizes', message: 'Add at least one goodie.' }]),
      ];
      if (errors.length) throw new ApiError('This campaign cannot go live yet.', 422, undefined, { errors });
      c.status = 'live';
    },
    async switchOffSpinCampaign(id) {
      await wait();
      const c = spins.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found.', 404);
      c.status = 'off';
    },
    async cloneSpinCampaign(id, slug) {
      await wait();
      const c = spins.find((x) => x._id === id);
      if (!c) throw new ApiError('Campaign not found.', 404);
      const copy: SpinCampaign = { ...c, _id: `sp${Date.now()}`, slug, status: 'draft', createdAt: new Date().toISOString() };
      spins = [copy, ...spins];
      prizes = [...prizes, ...prizes.filter((p) => p.campaign === id).map((p) => ({ ...p, _id: `${p._id}-${copy._id}`, campaign: copy._id, stockAwarded: 0, stockRemaining: p.stockTotal }))];
      return { ...copy };
    },
    async spinOdds(id, perDay) {
      await wait();
      const mine = prizes.filter((p) => p.campaign === id && p.active);
      return { paidOrdersPerDay: perDay, rows: mine.map((p) => {
        const probability = p.isFloorPrize ? 0.8 : 0.2 / Math.max(1, mine.length - 1);
        const perDayWins = probability * perDay;
        return { prizeId: p._id, name: p.name, stockRemaining: p.stockRemaining, probability, expectedWinsPerDay: perDayWins, daysToExhaustion: p.stockRemaining == null || perDayWins === 0 ? null : p.stockRemaining / perDayWins, isFloorPrize: p.isFloorPrize };
      }) };
    },
    async spinPrizes(id) { await wait(); return prizes.filter((p) => p.campaign === id).map((p) => ({ ...p })); },
    async createSpinPrize(campaignId, body) {
      await wait();
      prizes.push({
        _id: `pz${Date.now()}`, campaign: campaignId, kind: body.kind ?? 'goodie', name: body.name, sku: body.sku, shortLabel: body.shortLabel, imageUrl: body.imageUrl,
        active: true, stockTotal: body.stockTotal ?? null, stockRemaining: body.stockTotal ?? null, stockAwarded: 0, minOrderValuePaise: body.minOrderValuePaise,
        maxWinsPerDay: body.maxWinsPerDay, isFloorPrize: !!body.isFloorPrize, couponType: body.couponType ?? 'fixed', couponValue: body.couponValue ?? 0,
        couponMinCartValue: body.couponMinCartValue ?? 0, couponValidDays: body.couponValidDays ?? 30, karmaPoints: body.karmaPoints ?? 0,
      });
    },
    async updateSpinPrize(prizeId, body) {
      await wait();
      const p = prizes.find((x) => x._id === prizeId);
      if (!p) throw new ApiError('Prize not found.', 404);
      const { stockTotal, ...rest } = body;
      Object.assign(p, rest);
      if (stockTotal != null && p.stockTotal != null) {
        p.stockRemaining = (p.stockRemaining ?? 0) + (stockTotal - p.stockTotal);
        p.stockTotal = stockTotal;
      }
    },
    async prizeUploadTarget() { await wait(); return { provider: 'mock' }; },
  };
}
