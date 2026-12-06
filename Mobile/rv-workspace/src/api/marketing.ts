/**
 * The marketing panel's phone-friendly parts (RV web: /team/marketing — the admin
 * screens re-exported; the API gate is `adminOrMarketing`), the same endpoints:
 *
 *   Coupons          GET   /coupons?page=&limit=20&search=        (the server pages by number, like RV web)
 *                    PUT   /coupons/:id { isActive }              switch one on / off
 *   Promo banners    GET   /promo-banners/admin?before=           keyset; each row's `state` is the server's verdict
 *                    PATCH /promo-banners/admin/:id/toggle { isActive }
 *   Festival theme   GET   /festival-theme/admin
 *                    PUT   /festival-theme/admin { enabled, themeKey, startsAt, endsAt }
 *   Consultations    GET   /consultation/admin?page=&limit=15&status=&search=
 *                    PATCH /consultation/admin/:id/status { status }
 *
 * Every write here changes the LIVE website (a coupon customers can use, the
 * strip across the top, the festive look). The server purges its own caches in
 * the same request (promoBannerController purgeBannerCaches, festivalTheme
 * purgeFestivalThemeCaches); the phone adds no shortcut and purges nothing
 * itself. Nothing is optimistic: the screen is re-read after the answer.
 * RV web sends NO version or idempotency field on any of these — a toggle
 * states the wanted value (`isActive: true|false`), so a second press or a
 * retry lands on the same state. Deletes are admin-only on the server and are
 * not in the app.
 */
import type { Http } from './http';

const enc = encodeURIComponent;

export type Coupon = {
  _id: string;
  code: string;
  type: 'percentage' | 'fixed' | 'free_shipping';
  value: number;
  maxDiscountAmount?: number | null;
  minCartValue?: number;
  visibility: 'public' | 'hidden';
  usageLimit?: number | null;
  usedCount: number;
  expiresAt?: string | null;
  isActive: boolean;
};
export type CouponPage = { coupons: Coupon[]; page: number; pages: number; total: number };

/** Why a banner is or is not on screen — worked out by the server, never here. */
export type BannerState = 'live' | 'off' | 'scheduled' | 'ended' | 'superseded';
export type PromoBanner = {
  _id: string;
  state: BannerState;
  title: string;
  alt?: string;
  linkPath?: string;
  imageUrl?: string;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt?: string;
};
export type BannerPage = { banners: PromoBanner[]; nextCursor: string | null };

export type FestivalTheme = {
  enabled: boolean;
  themeKey: string;
  startsAt: string | null;
  endsAt: string | null;
  /** The server's verdict: is it showing on the website right now. */
  live: boolean;
  updatedAt: string | null;
};
export type FestivalThemeBody = { enabled: boolean; themeKey: string; startsAt: string | null; endsAt: string | null };

export type ConsultationStatus = 'new' | 'contacted' | 'completed' | 'cancelled';
export type Consultation = {
  _id: string;
  name: string;
  whatsapp?: string;
  email?: string;
  city?: string;
  makeModel?: string;
  upgrades?: string[];
  usage?: string;
  drivingStyle?: string;
  mode?: string;
  preferredDate?: string;
  preferredTime?: string;
  notes?: string;
  status: ConsultationStatus;
  createdAt: string;
};
export type ConsultationCounts = Record<ConsultationStatus, number>;
export type ConsultationPage = {
  data: Consultation[];
  counts: ConsultationCounts;
  pagination: { page: number; pages: number; total: number };
};

export const COUPON_PAGE_SIZE = 20;
export const CONSULTATION_PAGE_SIZE = 15;

/** Exported for tests: the exact paths. */
export const marketingPaths = {
  coupons: (page: number, search: string) => {
    const term = search.trim().slice(0, 60);
    return `/coupons?page=${page}&limit=${COUPON_PAGE_SIZE}${term ? `&search=${enc(term)}` : ''}`;
  },
  coupon: (id: string) => `/coupons/${enc(id)}`,
  banners: (before: string | null) => `/promo-banners/admin${before ? `?before=${enc(before)}` : ''}`,
  bannerToggle: (id: string) => `/promo-banners/admin/${enc(id)}/toggle`,
  festival: '/festival-theme/admin',
  consultations: (page: number, status: ConsultationStatus | 'all', search: string) => {
    const term = search.trim().slice(0, 60);
    return `/consultation/admin?page=${page}&limit=${CONSULTATION_PAGE_SIZE}${status !== 'all' ? `&status=${status}` : ''}${term ? `&search=${enc(term)}` : ''}`;
  },
  consultationStatus: (id: string) => `/consultation/admin/${enc(id)}/status`,
};

/** The next page number, or null when the server says this was the last. */
export const nextPageOf = (p: { page: number; pages: number }): number | null => (p.page < p.pages ? p.page + 1 : null);

export interface MarketingApi {
  coupons(input: { page: number; search: string }): Promise<CouponPage>;
  setCouponActive(id: string, isActive: boolean): Promise<void>;
  banners(before: string | null): Promise<BannerPage>;
  setBannerActive(id: string, isActive: boolean): Promise<void>;
  festivalTheme(): Promise<FestivalTheme>;
  saveFestivalTheme(body: FestivalThemeBody): Promise<FestivalTheme>;
  consultations(input: { page: number; status: ConsultationStatus | 'all'; search: string }): Promise<ConsultationPage>;
  setConsultationStatus(id: string, status: ConsultationStatus): Promise<void>;
}

export function createMarketingApi(http: Http): MarketingApi {
  return {
    async coupons({ page, search }) {
      const r = await http.get<Partial<CouponPage>>(marketingPaths.coupons(page, search));
      return { coupons: r.coupons ?? [], page: r.page ?? page, pages: r.pages ?? 1, total: r.total ?? 0 };
    },
    async setCouponActive(id, isActive) { await http.put(marketingPaths.coupon(id), { isActive }); },
    async banners(before) {
      const r = await http.get<Partial<BannerPage>>(marketingPaths.banners(before));
      return { banners: r.banners ?? [], nextCursor: r.nextCursor ?? null };
    },
    async setBannerActive(id, isActive) { await http.patch(marketingPaths.bannerToggle(id), { isActive }); },
    festivalTheme: async () => (await http.get<{ theme: FestivalTheme }>(marketingPaths.festival)).theme,
    saveFestivalTheme: async (body) => (await http.put<{ theme: FestivalTheme }>(marketingPaths.festival, body)).theme,
    async consultations({ page, status, search }) {
      const r = await http.get<Partial<ConsultationPage>>(marketingPaths.consultations(page, status, search));
      return {
        data: r.data ?? [],
        counts: r.counts ?? { new: 0, contacted: 0, completed: 0, cancelled: 0 },
        pagination: r.pagination ?? { page, pages: 1, total: 0 },
      };
    },
    async setConsultationStatus(id, status) { await http.patch(marketingPaths.consultationStatus(id), { status }); },
  };
}
