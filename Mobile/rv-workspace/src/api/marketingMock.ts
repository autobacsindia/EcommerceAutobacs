/**
 * Demo data for the marketing screens (EXPO_PUBLIC_WS_MOCK=1), in memory.
 * Nothing is sent anywhere. A banner's `state` and the theme's `live` are fixed
 * demo verdicts that follow the switch, the way the server's would.
 */
import { ApiError } from './http';
import type { Consultation, Coupon, FestivalTheme, MarketingApi, PromoBanner } from './marketing';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const coupons: Coupon[] = [
  { _id: 'cp1', code: 'WELCOME10', type: 'percentage', value: 10, maxDiscountAmount: 500, minCartValue: 1500, visibility: 'public', usageLimit: null, usedCount: 212, expiresAt: null, isActive: true },
  { _id: 'cp2', code: 'XMAS750', type: 'fixed', value: 750, minCartValue: 9000, visibility: 'public', usageLimit: 300, usedCount: 41, expiresAt: new Date(Date.now() + 20 * 86400_000).toISOString(), isActive: true },
  { _id: 'cp3', code: 'SHIPFREE', type: 'free_shipping', value: 0, visibility: 'hidden', usageLimit: 50, usedCount: 50, expiresAt: null, isActive: false },
];

const banners: PromoBanner[] = [
  { _id: 'bn1', state: 'live', title: 'Christmas Drive Sale', linkPath: '/offers', isActive: true, startsAt: ago(140), endsAt: new Date(Date.now() + 24 * 86400_000).toISOString(), createdAt: ago(150) },
  { _id: 'bn2', state: 'off', title: 'Free fitting weekend', linkPath: '/categories/audio', isActive: false, startsAt: null, endsAt: null, createdAt: ago(600) },
  { _id: 'bn3', state: 'ended', title: 'Black Friday', linkPath: '/offers', isActive: true, startsAt: ago(400), endsAt: ago(170), createdAt: ago(420) },
];

let theme: FestivalTheme = {
  enabled: true, themeKey: 'christmas', startsAt: ago(140), endsAt: new Date(Date.now() + 24 * 86400_000).toISOString(), live: true, updatedAt: ago(140),
};

const consultations: Consultation[] = [
  { _id: 'cs1', name: 'Rahul Menon', whatsapp: '9800000111', city: 'Kochi', makeModel: 'Toyota Hilux 2023', upgrades: ['Suspension', 'Lighting'], usage: 'Weekend off-road', mode: 'Call', preferredDate: '2026-12-09', preferredTime: 'Evening', notes: 'Wants a lift kit quote.', status: 'new', createdAt: ago(5) },
  { _id: 'cs2', name: 'Fathima K', whatsapp: '9800000112', email: 'fathima@example.test', city: 'Kozhikode', makeModel: 'Mahindra Thar', upgrades: ['Audio'], mode: 'WhatsApp', status: 'contacted', createdAt: ago(30) },
  { _id: 'cs3', name: 'Arun Das', whatsapp: '9800000113', city: 'Thrissur', makeModel: 'Maruti Jimny', upgrades: ['Roof rack'], status: 'completed', createdAt: ago(200) },
];

export function createMockMarketingApi(): MarketingApi {
  return {
    async coupons({ search }) {
      await wait();
      const term = search.trim().toUpperCase();
      const rows = term ? coupons.filter((c) => c.code.includes(term)) : coupons;
      return { coupons: rows.map((c) => ({ ...c })), page: 1, pages: 1, total: rows.length };
    },
    async setCouponActive(id, isActive) {
      await wait();
      const c = coupons.find((x) => x._id === id);
      if (!c) throw new ApiError('Coupon not found', 404);
      c.isActive = isActive;
    },
    async banners() {
      await wait();
      return { banners: banners.map((b) => ({ ...b })), nextCursor: null };
    },
    async setBannerActive(id, isActive) {
      await wait();
      const b = banners.find((x) => x._id === id);
      if (!b) throw new ApiError('Banner not found', 404);
      b.isActive = isActive;
      if (b.state !== 'ended') b.state = isActive ? 'live' : 'off';
    },
    async festivalTheme() { await wait(); return { ...theme }; },
    async saveFestivalTheme(body) {
      await wait();
      theme = { ...theme, ...body, live: body.enabled, updatedAt: new Date().toISOString() };
      return { ...theme };
    },
    async consultations({ status, search }) {
      await wait();
      const term = search.trim().toLowerCase();
      const rows = consultations.filter((c) => (status === 'all' || c.status === status)
        && (!term || [c.name, c.whatsapp, c.city, c.makeModel].some((v) => (v ?? '').toLowerCase().includes(term))));
      const count = (s: Consultation['status']) => consultations.filter((c) => c.status === s).length;
      return {
        data: rows.map((c) => ({ ...c })),
        counts: { new: count('new'), contacted: count('contacted'), completed: count('completed'), cancelled: count('cancelled') },
        pagination: { page: 1, pages: 1, total: rows.length },
      };
    },
    async setConsultationStatus(id, status) {
      await wait();
      const c = consultations.find((x) => x._id === id);
      if (!c) throw new ApiError('Consultation not found', 404);
      c.status = status;
    },
  };
}
