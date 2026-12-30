/**
 * Marketing offers (RV web: /team/marketing/instagram-autodm, /campaigns, /spin
 * — the admin screens re-exported). Every route is `adminOrMarketing` on the
 * server: the admin and any active marketing member, head or not, the same.
 * The two deletes (spin prize remove, product-tier unassign) are admin-only and
 * are not in the app. The same endpoints RV web calls, nothing else:
 *
 *   Instagram auto-DM
 *     GET   /instagram-autodm/status
 *     GET   /instagram-autodm/rules                       every rule (the server caps how many)
 *     POST  /instagram-autodm/rules  ·  PATCH /instagram-autodm/rules/:id   the form; PATCH { active } is the switch
 *     GET   /instagram-autodm/log?status=&cursor=         keyset, newest first; counts on the first page
 *     GET   /instagram-autodm/media?after=                our recent posts, to tick
 *   Campaigns
 *     GET   /campaigns                                    the list (the server bounds it)
 *     PATCH /campaigns/:id/status { status }              Go live / Turn off
 *     GET   /campaigns/:slug/admin  ·  /campaigns/:slug/report
 *     GET   /campaigns/:slug/redemptions?limit=25&cursor= keyset
 *     PUT   /campaigns/:id                                only the changed fields, as RV web
 *     POST  /campaigns/:id/simulate { cartValues }        what a cart saves — the server's sums
 *     GET   /campaigns/:id/product-tiers/simulate?query=&quantity=
 *     GET   /campaigns/:id/product-tiers?tierCode=&cursor=   which products are in a tier, keyset
 *     GET   …/product-tiers/preview?tierCode=&query=  ·  POST …/product-tiers { tierCode, query, productIds, confirm }  ·  GET …/product-tiers/drift
 *     GET   /campaigns/:id/members?status=&q=&cursor=  keyset  ·  POST same { members }   the invited list
 *   Spin to win
 *     GET   /spin/admin/campaigns?before=                 keyset by createdAt
 *     POST  /spin/admin/campaigns                         always created as a draft
 *     PUT   /spin/admin/campaigns/:id                     settings
 *     POST  /spin/admin/campaigns/:id/publish             the safety gate; 422 = named field errors
 *     PATCH /spin/admin/campaigns/:id/status { status }   switch off
 *     POST  /spin/admin/campaigns/:id/clone { slug }
 *     GET   /spin/admin/campaigns/:id/odds?paidOrdersPerDay=
 *     GET   /spin/admin/campaigns/:id/prizes  ·  POST same
 *     PUT   /spin/admin/prizes/:prizeId
 *     POST  /uploads/signature { folder: 'spin', files: [{ contentType }] }   a prize picture
 *
 * Nothing is optimistic. RV web sends no version or idempotency field on any of
 * these; the switches state the wanted value, so a retry lands on the same state.
 * Money, odds and discounts are always the server's figures.
 */
import { ApiError, type Http } from './http';
import type { ImageUploadCreds } from '../files/imageUpload';

const enc = encodeURIComponent;

// ── Instagram ────────────────────────────────────────────────────────────────
export type IgSetup = { enabled: boolean; hasAppSecret: boolean; hasVerifyToken: boolean; hasUserId: boolean; hasAccessToken: boolean; ready: boolean };
export type IgRule = {
  id: string; name: string; keywords: string[]; matchMode: 'exact' | 'contains'; mediaIds: string[];
  message: string; link: string; active: boolean; createdAt: string; updatedAt: string;
};
export type IgRuleBody = { name: string; keywords: string; matchMode: 'exact' | 'contains'; mediaIds: string[]; message: string; link: string };
export type IgLogStatus = 'sent' | 'failed' | 'skipped' | 'retrying' | 'sending';
export type IgLogRow = {
  id: string; username: string | null; comment: string; keyword: string; ruleName: string; status: IgLogStatus;
  reason: string | null; errorCode: string | null; at: string; leadId: string | null; leadError: string | null;
};
export type IgLogPage = { rows: IgLogRow[]; nextCursor: string | null; counts?: Record<IgLogStatus, number> };
export type IgMedia = { id: string; caption: string; permalink: string | null; kind: string; thumbnail: string | null; at: string | null };
export type IgMediaPage = { media: IgMedia[]; nextCursor: string | null; error: string | null };

// ── Campaigns ────────────────────────────────────────────────────────────────
export type CampaignStatus = 'draft' | 'live' | 'off';
export type CampaignRow = {
  _id: string; slug: string; name: string; status: CampaignStatus; audience: 'list' | 'everyone';
  startsAt: string | null; endsAt: string | null; couponCode: string | null;
  maxRedemptions: number | null; redeemedCount: number; discountGivenRupees: number;
};
export type CampaignTier = { id: string; label?: string | null; minCartValue: number; maxCartValue?: number | null; percent: number; maxDiscount?: number | null };
export type CampaignProductTier = { code: string; label?: string | null; percent: number; isDefault?: boolean; matchQueries?: string[] };
export type TierPreview = {
  query: string; tierCode: string; matched: number; catalogueTotal: number; ratio: number; truncated: boolean; requiresConfirmation: boolean; warning: string | null;
  products: { id: string; name: string; brand: string | null; price: number; onSale: boolean; currentTier: string | null; resultingTier: string | null }[];
  onSaleCount: number; movedByOverlap: number;
};
export type TierAssignment = { _id: string; tierCode: string; matchedCodes: string[]; matchedQueries: string[]; product: { _id: string; name: string } | null };
export type TierAssignmentPage = { rows: TierAssignment[]; nextCursor: string | null; counts: Record<string, number> | null };
export type TierDrift = { unassigned: number; byTier: { tierCode: string; label: string; query: string; missing: { id: string; name: string }[] }[] };
export type MemberStatus = 'invited' | 'claimed' | 'redeemed';
export type CampaignMember = {
  _id: string; email: string; name: string | null; status: MemberStatus; claimedAt: string | null; redeemedAt: string | null; discountRupees: number;
  reviewNote: string | null; phone: string | null; address: string | null; pincode: string | null; state: string | null;
};
export type MemberPage = { members: CampaignMember[]; nextCursor: string | null; counts: { invited: number; claimed: number; redeemed: number; total: number } | null };
export type MemberFilter = { status: MemberStatus | ''; q: string; cursor: string | null; limit?: number };
export type ImportResult = { inserted: number; updated: number; rejected: { email: string; reason: string }[] };
export type CampaignDetail = CampaignRow & {
  description?: string;
  requireVerifiedEmail: boolean; requireActivation: boolean; allowKarmaStacking: boolean;
  tiers: CampaignTier[]; productTiers?: CampaignProductTier[]; resolution: 'best' | 'window';
  maxDiscountPerOrder: number | null; landingPath: string | null;
};
export type CampaignReport = {
  members: { invited: number; claimed: number; redeemed: number; total: number };
  redeemedCount: number; maxRedemptions: number | null; discountGivenRupees: number; remainingExposureRupees: number | null;
  money: {
    paid: { count: number; discount: number; revenue: number; avgOrderValue: number };
    unpaid: { count: number; discount: number };
    refunded: { count: number; discount: number };
    total: number;
  } | null;
};
export type CampaignRedemption = {
  _id: string; code: string; discountAmount: number; createdAt: string;
  user: { _id: string; name: string | null; email: string } | null;
  order: { _id: string; status: string; paymentStatus: string; totalAmount: number; createdAt: string } | null;
};
export type RedemptionPage = { redemptions: CampaignRedemption[]; nextCursor: string | null };
export type CartSimulation = { cartRupees: number; discountRupees: number; label: string | null };
export type ProductSimulation = {
  matched: number; unassignedCount: number; orderCapRupees: number | null; truncated: boolean;
  products: { id: string; name: string; price: number; tierLabel: string | null; percent: number; onSaleCapped: boolean; unassigned: boolean; savesRupees: number }[];
};

// ── Spin ─────────────────────────────────────────────────────────────────────
export type SpinStatus = 'draft' | 'live' | 'off';
export type PrizeKind = 'goodie' | 'coupon' | 'karma';
export type SpinCampaign = {
  _id: string; slug: string; name: string; status: SpinStatus; startsAt: string; endsAt: string;
  minOrderValuePaise: number; maxSpinsPerUserPerCampaign: number | null; goodieWinRatePercent: number; segmentCount: number;
  reviewCta?: { enabled: boolean; headline: string | null; body?: string | null; url: string | null };
  terms: string | null; createdAt: string;
};
export type SpinCampaignBody = {
  slug?: string; name: string; startsAt: string; endsAt: string; goodieWinRatePercent: number; segmentCount: number;
  maxSpinsPerUserPerCampaign: number | null; minOrderValuePaise: number; terms: string | null;
  reviewCta?: { enabled: boolean; headline: string | null; url: string | null };
};
export type SpinCampaignPage = { campaigns: SpinCampaign[]; nextCursor: string | null };
export type SpinPrize = {
  _id: string; campaign: string; kind: PrizeKind; name: string; sku: string | null; shortLabel: string | null; imageUrl: string | null;
  active: boolean; stockTotal: number | null; stockRemaining: number | null; stockAwarded: number; minOrderValuePaise: number;
  maxWinsPerDay: number | null; isFloorPrize: boolean; couponType: 'percentage' | 'fixed' | 'free_shipping'; couponValue: number;
  couponMinCartValue: number; couponValidDays: number; karmaPoints: number;
};
export type SpinPrizeBody = {
  name: string; shortLabel: string | null; sku: string | null; minOrderValuePaise: number; maxWinsPerDay: number | null;
  kind?: PrizeKind; stockTotal?: number | null; isFloorPrize?: boolean; imageUrl: string | null;
  couponType?: 'percentage' | 'fixed' | 'free_shipping'; couponValue?: number; couponValidDays?: number; couponMinCartValue?: number; karmaPoints?: number;
};
export type OddsRow = { prizeId: string; name: string; stockRemaining: number | null; probability: number; expectedWinsPerDay: number; daysToExhaustion: number | null; isFloorPrize?: boolean };
export type OddsPreview = { paidOrdersPerDay: number; rows: OddsRow[] };
export type PublishFieldError = { field: string; message: string };

export const REDEMPTION_PAGE_SIZE = 25;
/** The server's default page for the spin campaign list (RV web sends no limit). */
export const SPIN_PAGE_SIZE = 50;

/** Exported for tests: the exact paths. */
export const offerPaths = {
  igStatus: '/instagram-autodm/status',
  igRules: '/instagram-autodm/rules',
  igRule: (id: string) => `/instagram-autodm/rules/${enc(id)}`,
  igLog: (status: IgLogStatus | '', cursor: string | null) => {
    const q = [status ? `status=${status}` : '', cursor ? `cursor=${enc(cursor)}` : ''].filter(Boolean).join('&');
    return `/instagram-autodm/log${q ? `?${q}` : ''}`;
  },
  igMedia: (after: string | null) => `/instagram-autodm/media${after ? `?after=${enc(after)}` : ''}`,
  campaigns: '/campaigns',
  campaignStatus: (id: string) => `/campaigns/${enc(id)}/status`,
  campaignAdmin: (slug: string) => `/campaigns/${enc(slug)}/admin`,
  campaignReport: (slug: string) => `/campaigns/${enc(slug)}/report`,
  campaignRedemptions: (slug: string, cursor: string | null) => `/campaigns/${enc(slug)}/redemptions?limit=${REDEMPTION_PAGE_SIZE}${cursor ? `&cursor=${enc(cursor)}` : ''}`,
  campaign: (id: string) => `/campaigns/${enc(id)}`,
  campaignSimulate: (id: string) => `/campaigns/${enc(id)}/simulate`,
  productSimulate: (id: string, query: string, quantity: number) => `/campaigns/${enc(id)}/product-tiers/simulate?query=${enc(query.trim().slice(0, 120))}&quantity=${quantity}`,
  tierAssignments: (id: string, tierCode: string, cursor: string | null) => `/campaigns/${enc(id)}/product-tiers?limit=50${tierCode ? `&tierCode=${enc(tierCode)}` : ''}${cursor ? `&cursor=${enc(cursor)}` : ''}`,
  tierAssign: (id: string) => `/campaigns/${enc(id)}/product-tiers`,
  tierPreview: (id: string, tierCode: string, query: string) => `/campaigns/${enc(id)}/product-tiers/preview?tierCode=${enc(tierCode)}&query=${enc(query.trim().slice(0, 120))}`,
  tierDrift: (id: string) => `/campaigns/${enc(id)}/product-tiers/drift`,
  members: (id: string, f: MemberFilter) =>
    `/campaigns/${enc(id)}/members?limit=${f.limit ?? 50}${f.status ? `&status=${f.status}` : ''}${f.q.trim() ? `&q=${enc(f.q.trim().slice(0, 120))}` : ''}${f.cursor ? `&cursor=${enc(f.cursor)}` : ''}`,
  membersRoot: (id: string) => `/campaigns/${enc(id)}/members`,
  spinCampaigns: (before: string | null) => `/spin/admin/campaigns${before ? `?before=${enc(before)}` : ''}`,
  spinCampaignsRoot: '/spin/admin/campaigns',
  spinCampaign: (id: string) => `/spin/admin/campaigns/${enc(id)}`,
  spinPublish: (id: string) => `/spin/admin/campaigns/${enc(id)}/publish`,
  spinStatus: (id: string) => `/spin/admin/campaigns/${enc(id)}/status`,
  spinClone: (id: string) => `/spin/admin/campaigns/${enc(id)}/clone`,
  spinOdds: (id: string, perDay: number) => `/spin/admin/campaigns/${enc(id)}/odds?paidOrdersPerDay=${perDay}`,
  spinPrizes: (id: string) => `/spin/admin/campaigns/${enc(id)}/prizes`,
  spinPrize: (prizeId: string) => `/spin/admin/prizes/${enc(prizeId)}`,
  uploadSignature: '/uploads/signature',
};

/** The named reasons a spin campaign cannot go live (a 422 from publish), or null. */
export function publishErrorsOf(e: unknown): PublishFieldError[] | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const list = e.extra.errors;
  if (!Array.isArray(list) || !list.length) return null;
  return list.map((x) => ({ field: String((x as PublishFieldError)?.field ?? ''), message: String((x as PublishFieldError)?.message ?? '') }));
}

export interface OffersApi {
  igStatus(): Promise<IgSetup>;
  igRules(): Promise<IgRule[]>;
  createIgRule(body: IgRuleBody): Promise<void>;
  updateIgRule(id: string, body: IgRuleBody): Promise<void>;
  setIgRuleActive(id: string, active: boolean): Promise<void>;
  igLog(status: IgLogStatus | '', cursor: string | null): Promise<IgLogPage>;
  igMedia(after: string | null): Promise<IgMediaPage>;
  campaigns(): Promise<CampaignRow[]>;
  setCampaignStatus(id: string, status: 'live' | 'off'): Promise<void>;
  campaign(slug: string): Promise<CampaignDetail>;
  campaignReport(slug: string): Promise<CampaignReport>;
  campaignRedemptions(slug: string, cursor: string | null): Promise<RedemptionPage>;
  updateCampaign(id: string, patch: Partial<CampaignDetail>): Promise<void>;
  simulateCampaign(id: string, cartValues: number[]): Promise<CartSimulation[]>;
  simulateProducts(id: string, query: string, quantity: number): Promise<ProductSimulation>;
  tierAssignments(id: string, tierCode: string, cursor: string | null): Promise<TierAssignmentPage>;
  previewTier(id: string, tierCode: string, query: string): Promise<TierPreview>;
  /** The reviewed products, never the raw search. `confirm` = the person agreed to the server's warning. */
  assignTier(id: string, input: { tierCode: string; query: string; productIds: string[]; confirm: boolean }): Promise<void>;
  tierDrift(id: string): Promise<TierDrift>;
  campaignMembers(id: string, filter: MemberFilter): Promise<MemberPage>;
  importMembers(id: string, members: { email: string; name: string | null }[]): Promise<ImportResult>;
  spinCampaigns(before: string | null): Promise<SpinCampaignPage>;
  createSpinCampaign(body: SpinCampaignBody): Promise<SpinCampaign>;
  updateSpinCampaign(id: string, body: SpinCampaignBody): Promise<void>;
  publishSpinCampaign(id: string): Promise<void>;
  switchOffSpinCampaign(id: string): Promise<void>;
  cloneSpinCampaign(id: string, slug: string): Promise<SpinCampaign>;
  spinOdds(id: string, paidOrdersPerDay: number): Promise<OddsPreview>;
  spinPrizes(id: string): Promise<SpinPrize[]>;
  createSpinPrize(campaignId: string, body: SpinPrizeBody): Promise<void>;
  updateSpinPrize(prizeId: string, body: SpinPrizeBody): Promise<void>;
  prizeUploadTarget(contentType: string): Promise<ImageUploadCreds>;
}

export function createOffersApi(http: Http): OffersApi {
  return {
    igStatus: async () => (await http.get<{ status: IgSetup }>(offerPaths.igStatus)).status,
    igRules: async () => (await http.get<{ rules?: IgRule[] }>(offerPaths.igRules)).rules ?? [],
    async createIgRule(body) { await http.post(offerPaths.igRules, body); },
    async updateIgRule(id, body) { await http.patch(offerPaths.igRule(id), body); },
    async setIgRuleActive(id, active) { await http.patch(offerPaths.igRule(id), { active }); },
    async igLog(status, cursor) {
      const r = await http.get<Partial<IgLogPage>>(offerPaths.igLog(status, cursor));
      return { rows: r.rows ?? [], nextCursor: r.nextCursor ?? null, ...(r.counts ? { counts: r.counts } : {}) };
    },
    async igMedia(after) {
      const r = await http.get<Partial<IgMediaPage>>(offerPaths.igMedia(after));
      return { media: r.media ?? [], nextCursor: r.nextCursor ?? null, error: r.error ?? null };
    },
    campaigns: async () => (await http.get<{ campaigns?: CampaignRow[] }>(offerPaths.campaigns)).campaigns ?? [],
    async setCampaignStatus(id, status) { await http.patch(offerPaths.campaignStatus(id), { status }); },
    campaign: async (slug) => (await http.get<{ campaign: CampaignDetail }>(offerPaths.campaignAdmin(slug))).campaign,
    campaignReport: async (slug) => (await http.get<{ report: CampaignReport }>(offerPaths.campaignReport(slug))).report,
    async campaignRedemptions(slug, cursor) {
      const r = await http.get<Partial<RedemptionPage>>(offerPaths.campaignRedemptions(slug, cursor));
      return { redemptions: r.redemptions ?? [], nextCursor: r.nextCursor ?? null };
    },
    async updateCampaign(id, patch) { await http.put(offerPaths.campaign(id), patch); },
    simulateCampaign: async (id, cartValues) => (await http.post<{ results?: CartSimulation[] }>(offerPaths.campaignSimulate(id), { cartValues })).results ?? [],
    async simulateProducts(id, query, quantity) {
      const r = await http.get<Partial<ProductSimulation>>(offerPaths.productSimulate(id, query, quantity));
      return { matched: r.matched ?? 0, unassignedCount: r.unassignedCount ?? 0, orderCapRupees: r.orderCapRupees ?? null, truncated: !!r.truncated, products: r.products ?? [] };
    },
    async tierAssignments(id, tierCode, cursor) {
      const r = await http.get<Partial<TierAssignmentPage>>(offerPaths.tierAssignments(id, tierCode, cursor));
      return { rows: r.rows ?? [], nextCursor: r.nextCursor ?? null, counts: r.counts ?? null };
    },
    previewTier: (id, tierCode, query) => http.get<TierPreview>(offerPaths.tierPreview(id, tierCode, query)),
    async assignTier(id, input) { await http.post(offerPaths.tierAssign(id), input); },
    async tierDrift(id) {
      const r = await http.get<Partial<TierDrift>>(offerPaths.tierDrift(id));
      return { unassigned: r.unassigned ?? 0, byTier: r.byTier ?? [] };
    },
    async campaignMembers(id, filter) {
      const r = await http.get<Partial<MemberPage>>(offerPaths.members(id, filter));
      return { members: r.members ?? [], nextCursor: r.nextCursor ?? null, counts: r.counts ?? null };
    },
    async importMembers(id, members) {
      const r = await http.post<Partial<ImportResult>>(offerPaths.membersRoot(id), { members });
      return { inserted: r.inserted ?? 0, updated: r.updated ?? 0, rejected: r.rejected ?? [] };
    },
    async spinCampaigns(before) {
      const r = await http.get<Partial<SpinCampaignPage>>(offerPaths.spinCampaigns(before));
      return { campaigns: r.campaigns ?? [], nextCursor: (r.campaigns ?? []).length >= SPIN_PAGE_SIZE ? r.nextCursor ?? null : null };
    },
    createSpinCampaign: async (body) => (await http.post<{ campaign: SpinCampaign }>(offerPaths.spinCampaignsRoot, body)).campaign,
    async updateSpinCampaign(id, body) { await http.put(offerPaths.spinCampaign(id), body); },
    async publishSpinCampaign(id) { await http.post(offerPaths.spinPublish(id), {}); },
    async switchOffSpinCampaign(id) { await http.patch(offerPaths.spinStatus(id), { status: 'off' }); },
    cloneSpinCampaign: async (id, slug) => (await http.post<{ campaign: SpinCampaign }>(offerPaths.spinClone(id), { slug: slug.trim() })).campaign,
    async spinOdds(id, perDay) {
      const r = await http.get<Partial<OddsPreview>>(offerPaths.spinOdds(id, perDay));
      return { paidOrdersPerDay: r.paidOrdersPerDay ?? perDay, rows: r.rows ?? [] };
    },
    spinPrizes: async (id) => (await http.get<{ prizes?: SpinPrize[] }>(offerPaths.spinPrizes(id))).prizes ?? [],
    async createSpinPrize(campaignId, body) { await http.post(offerPaths.spinPrizes(campaignId), body); },
    async updateSpinPrize(prizeId, body) { await http.put(offerPaths.spinPrize(prizeId), body); },
    prizeUploadTarget: (contentType) => http.post<ImageUploadCreds>(offerPaths.uploadSignature, { folder: 'spin', files: [{ contentType }] }),
  };
}
