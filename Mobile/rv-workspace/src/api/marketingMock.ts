/**
 * Demo data for the marketing screens (EXPO_PUBLIC_WS_MOCK=1), in memory.
 * Nothing is sent anywhere. A banner's `state` and the theme's `live` are fixed
 * demo verdicts that follow the switch, the way the server's would.
 */
import { ApiError } from './http';
import { createMockOffersApi } from './marketingOffersMock';
import type { Consultation, Coupon, FestivalTheme, SiteLeadRow, MarketingApi, SiteOrderRow, PromoBanner } from './marketing';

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

/** Shared with the demo lead screen (siteLeads.ts). */
export const demoLeads: SiteLeadRow[] = [
  { _id: 'ld1', name: 'Vishnu Prasad', phone: '9800000201', sources: [{ type: 'cart_abandoned' }, { type: 'payment_failed' }], status: 'new', assignedRep: null, leadScore: 72, hasPurchased: false, createdAt: ago(3) },
  { _id: 'ld2', name: 'Meera Joseph', phone: '9800000202', sources: [{ type: 'consultation' }], status: 'contacted', assignedRep: { _id: 'r1', name: 'Anoop' }, leadScore: 41, hasPurchased: true, nextFollowUpAt: new Date(Date.now() + 86400_000).toISOString(), createdAt: ago(50) },
  { _id: 'ld3', name: 'Sajan Thomas', phone: '9800000203', sources: [{ type: 'dormant_user' }], status: 'lost', assignedRep: { _id: 'r2', name: 'Divya' }, leadScore: 0, hasPurchased: false, createdAt: ago(400) },
];

const orders: SiteOrderRow[] = [
  { _id: 'or1', orderNumber: 'AB-10231', createdAt: ago(6), paidAt: ago(6), status: 'processing', paymentStatus: 'paid', source: 'web', totalAmount: 18400, user: { name: 'Rahul Menon' }, items: [{}, {}] },
  { _id: 'or2', orderNumber: 'AB-10230', createdAt: ago(20), paidAt: ago(19), status: 'shipped', paymentStatus: 'paid', source: 'offline', salesUser: { _id: 'r1', name: 'Anoop' }, totalAmount: 52000, gatewayOffer: { discount: 1000, amountPaid: 51000 }, extras: { added: 1500, totalToCollect: 53500, balanceDue: 1500 }, user: { name: 'Fathima K' }, items: [{}] },
  { _id: 'or3', orderNumber: 'AB-10229', createdAt: ago(30), paidAt: null, status: 'pending', paymentStatus: 'pending', source: 'web', totalAmount: 3499, user: { name: 'Arun Das' }, items: [{}] },
  { _id: 'or4', orderNumber: 'AB-10228', createdAt: ago(70), paidAt: ago(70), status: 'cancelled', paymentStatus: 'paid', cancelledBy: 'customer', source: 'web', totalAmount: 2100, refundDetails: { status: 'processing' }, user: { name: 'Sajan Thomas' }, items: [{}] },
];

export function createMockMarketingApi(): MarketingApi {
  return {
    ...createMockOffersApi(),
    async leads({ assignment, bucket, search }) {
      await wait();
      const term = search.trim().toLowerCase();
      const rows = demoLeads.filter((l) => (assignment === 'all' || !l.assignedRep)
        && (bucket === 'all' || (bucket === 'active' ? l.status !== 'lost' && l.status !== 'won' : l.status === 'lost'))
        && (!term || [l.name, l.phone].some((v) => (v ?? '').toLowerCase().includes(term))));
      return { leads: rows.map((l) => ({ ...l })), page: 1, pages: 1, total: rows.length };
    },
    async orders({ search }) {
      await wait();
      const term = search.trim().toLowerCase();
      const rows = orders.filter((o) => !term || o.orderNumber.toLowerCase().includes(term) || (o.user?.name ?? '').toLowerCase().includes(term));
      return { orders: rows.map((o) => ({ ...o })), page: 1, pages: 1, total: rows.length };
    },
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
    async coupon(id) {
      await wait();
      const c = coupons.find((x) => x._id === id);
      if (!c) throw new ApiError('Coupon not found', 404);
      return { ...c };
    },
    async createCoupon(body) {
      await wait();
      if (coupons.some((c) => c.code === body.code)) throw new ApiError('A coupon with this code already exists', 409);
      coupons.unshift({ _id: `cp${Date.now()}`, usedCount: 0, ...body });
    },
    async updateCoupon(id, body) {
      await wait();
      const c = coupons.find((x) => x._id === id);
      if (!c) throw new ApiError('Coupon not found', 404);
      Object.assign(c, body);
    },
    async createBanner(body) {
      await wait();
      banners.unshift({ _id: `bn${Date.now()}`, ...body, imageUrl: body.imageUrl ?? undefined, state: body.isActive ? 'live' : 'off', createdAt: new Date().toISOString() });
    },
    async updateBanner(id, body) {
      await wait();
      const b = banners.find((x) => x._id === id);
      if (!b) throw new ApiError('Banner not found', 404);
      Object.assign(b, body, { imageUrl: body.imageUrl ?? undefined, state: body.isActive ? 'live' : 'off' });
    },
    async bannerUploadTarget() { await wait(); return { provider: 'mock' }; },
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
