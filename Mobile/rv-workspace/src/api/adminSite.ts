/**
 * What the admin decides about the website and the Carkart shop.
 *   GET  /admin/reels?status=&limit=20&cursor=     customer and team videos
 *   POST /admin/reels/:id/approve · /reject { reason } · /remove    the server refuses a second one (409)
 *   GET  /media/admin/press?page=&limit=50[&status=]   press coverage cards
 *   POST /media/admin/press · PUT /media/admin/press/:id     no repeat guard on POST: lib/sendOnce
 *   POST /uploads/signature { folder: 'media' }    where a card's picture goes
 *   GET|PUT /products/:id/trade-price              Carkart buyers' price; admin only, never on the website
 */
import type { ImageUploadCreds } from '../files/imageUpload';
import { ApiError, type Http } from './http';

export type ReelStatus = 'processing' | 'pending' | 'approved' | 'rejected' | 'removed';
export type Reel = {
  id: string; status: ReelStatus; mp4Url: string | null; posterUrl: string | null; durationSec: number | null; caption: string; createdAt: string;
  creator: { id: string | null; name: string } | null;
  product: { id: string; slug: string; title: string; price: number; festivalPrice?: number | null; hasVariants?: boolean; availability: string } | null;
  likeCount: number; rejectReason?: string | null; reportCount?: number; viewCount?: number; source?: 'customer' | 'team';
  /** False: the tagged product is off, so shoppers do not see the reel. */
  productLive?: boolean;
};
export type ReelPage = { reels: Reel[]; nextCursor: string | null };

export type PressStatus = 'draft' | 'published';
export type PressBody = {
  publication: string; date: string; headline: string; excerpt: string; url: string; image: string;
  tilt: number | null; tape: '' | 'left' | 'center' | 'right'; order: number; featured: boolean; status: PressStatus;
};
export type PressItem = PressBody & { _id: string; createdAt: string };
export type PressPage = { rows: PressItem[]; page: number; pages: number };

export type TradeEntry = { price: number | null; breaks: { minQty: number; price: number }[] };
export type TradePrice = TradeEntry & { variants: (TradeEntry & { variantId: string })[] };
/** As typed: the server checks it and says what is wrong. */
export type TradeRowBody = { price: string; breaks: { minQty: string; price: string }[] };
export type TradeBody = TradeRowBody | { variants: (TradeRowBody & { variantId: string })[] };

export interface AdminSiteApi {
  reels(status: ReelStatus, cursor?: string | null): Promise<ReelPage>;
  approveReel(id: string): Promise<void>;
  rejectReel(id: string, reason: string): Promise<void>;
  removeReel(id: string): Promise<void>;
  press(status: PressStatus | '', page: number): Promise<PressPage>;
  addPress(body: PressBody): Promise<void>;
  savePress(id: string, body: PressBody): Promise<void>;
  pressUploadTarget(contentType: string): Promise<ImageUploadCreds>;
  tradePrice(productId: string): Promise<TradePrice>;
  setTradePrice(productId: string, body: TradeBody): Promise<TradePrice>;
}

const enc = encodeURIComponent;

export function createAdminSiteApi(http: Http): AdminSiteApi {
  const reel = (id: string, step: string) => `/admin/reels/${enc(id)}/${step}`;
  const trade = (id: string) => `/products/${enc(id)}/trade-price`;
  return {
    async reels(status, cursor) {
      const r = await http.get<Partial<ReelPage>>(`/admin/reels?${new URLSearchParams({ status, limit: '20', ...(cursor ? { cursor } : {}) }).toString()}`);
      return { reels: r.reels ?? [], nextCursor: r.nextCursor ?? null };
    },
    async approveReel(id) { await http.post(reel(id, 'approve'), {}); },
    async rejectReel(id, reason) { await http.post(reel(id, 'reject'), { reason }); },
    async removeReel(id) { await http.post(reel(id, 'remove'), {}); },
    async press(status, page) {
      const r = await http.get<{ data?: PressItem[]; pagination?: { pages?: number } }>(`/media/admin/press?page=${page}&limit=50${status ? `&status=${status}` : ''}`);
      return { rows: r.data ?? [], page, pages: r.pagination?.pages ?? 1 };
    },
    async addPress(body) { await http.post('/media/admin/press', body); },
    async savePress(id, body) { await http.put(`/media/admin/press/${enc(id)}`, body); },
    pressUploadTarget: (contentType) => http.post<ImageUploadCreds>('/uploads/signature', { folder: 'media', files: [{ contentType }] }),
    tradePrice: async (id) => (await http.get<{ tradePrice: TradePrice }>(trade(id))).tradePrice,
    setTradePrice: async (id, body) => (await http.put<{ tradePrice: TradePrice }>(trade(id), body)).tradePrice,
  };
}

/** Demo data, in memory. */
export function createMockAdminSiteApi(): AdminSiteApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const product = { id: 'p1', slug: 'led-fog-lamp', title: 'LED fog lamp', price: 2400, availability: 'in' };
  const reels: Reel[] = [
    { id: 'v1', status: 'pending', mp4Url: null, posterUrl: null, durationSec: 21, caption: 'New lamps on my Thar', createdAt: ago(4), creator: { id: 'c1', name: 'Anu' }, product, likeCount: 0, source: 'customer', productLive: true },
    { id: 'v2', status: 'approved', mp4Url: null, posterUrl: null, durationSec: 40, caption: '', createdAt: ago(90), creator: { id: null, name: 'Autobacs India' }, product: null, likeCount: 12, viewCount: 300, reportCount: 1, source: 'team', productLive: false },
  ];
  let press: PressItem[] = [
    { _id: 'n1', publication: 'Demo Daily', date: 'MAR 2, 2026', headline: 'A new store opens', excerpt: '', url: 'https://example.test/story', image: '', tilt: null, tape: '', order: 0, featured: true, status: 'published', createdAt: ago(900) },
  ];
  const trade = new Map<string, TradePrice>();
  const move = async (id: string, from: ReelStatus[], to: ReelStatus, reason: string | null = null) => {
    await wait();
    const r = reels.find((x) => x.id === id);
    if (!r) throw new ApiError('Reel not found', 404);
    if (!from.includes(r.status)) throw new ApiError(`This reel is ${r.status} and cannot be changed`, 409);
    r.status = to;
    r.rejectReason = reason;
  };
  const entry = (b: TradeRowBody): TradeEntry => ({ price: b.price ? Number(b.price) : null, breaks: b.breaks.map((x) => ({ minQty: Number(x.minQty), price: Number(x.price) })) });
  return {
    async reels(status) { await wait(); return { reels: reels.filter((r) => r.status === status).map((r) => ({ ...r })), nextCursor: null }; },
    approveReel: (id) => move(id, ['pending', 'rejected'], 'approved'),
    rejectReel: (id, reason) => move(id, ['pending'], 'rejected', reason),
    removeReel: (id) => move(id, ['processing', 'pending', 'approved', 'rejected'], 'removed'),
    async press(status) { await wait(); return { rows: press.filter((p) => !status || p.status === status).map((p) => ({ ...p })), page: 1, pages: 1 }; },
    async addPress(body) { await wait(); press = [...press, { ...body, _id: `n${Date.now()}`, createdAt: new Date().toISOString() }]; },
    async savePress(id, body) {
      await wait();
      if (!press.some((p) => p._id === id)) throw new ApiError('Press item not found', 404);
      press = press.map((p) => (p._id === id ? { ...p, ...body } : p));
    },
    async pressUploadTarget() { await wait(); return { provider: 'mock' }; },
    async tradePrice(id) { await wait(); return trade.get(id) ?? { price: null, breaks: [], variants: [] }; },
    async setTradePrice(id, body) {
      await wait();
      const t: TradePrice = 'variants' in body
        ? { price: null, breaks: [], variants: body.variants.filter((v) => v.price).map((v) => ({ variantId: v.variantId, ...entry(v) })) }
        : { ...entry(body), variants: [] };
      trade.set(id, t);
      return t;
    },
  };
}
