/** Demo QR coupons and product questions (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is sent anywhere; the rates are made up. */
import type { QrCampaign, QrRegistration } from '../lib/qrCoupons';
import type { CouponFollowUp } from '../lib/couponFollowUp';
import { ApiError } from './http';
import type { ProductQuestion, PromoApi, QuestionStatus } from './promo';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const FREE: CouponFollowUp = { state: 'free', kind: 'lead', mine: false, leadId: 'l3', name: null, result: null, noBuyReason: null, nextAt: null, overdue: false, closedReason: null };

export function createMockPromoApi(): PromoApi {
  let campaigns: QrCampaign[] = [
    { id: 'qr1', slug: 'demo-gift', name: 'Demo gift', headline: '', status: 'live', startsAt: ago(90), endsAt: ago(-120), maxCoupons: 500, destination: '', createdAt: ago(90) },
    { id: 'qr2', slug: 'demo-new-year', name: 'Demo New Year', headline: '', status: 'draft', startsAt: null, endsAt: null, maxCoupons: 200, destination: '', createdAt: ago(5) },
  ];
  const people: QrRegistration[] = [
    { id: 'r1', name: 'Asha Menon', phone: '9800000501', email: 'asha@example.test', code: 'DEMO-AAAA', createdAt: ago(3), expiresAt: ago(-120), promoOptIn: true, source: 'instagram', sourceLabel: 'Instagram', campaign: 'Demo gift', status: 'unused', order: null, stage: { key: 'cart', at: ago(1) }, followUp: FREE },
    { id: 'r3', name: 'Dev Pillai', phone: '9800000503', email: 'dev@example.test', code: 'DEMO-CCCC', createdAt: ago(40), expiresAt: ago(2), promoOptIn: false, source: 'poster', sourceLabel: 'Poster', campaign: 'Demo gift', status: 'expired', order: null, stage: { key: 'took', at: ago(40) }, followUp: { ...FREE, state: 'held', name: 'Demo Seller', result: 'Responded', noBuyReason: 'Price too high' }, noMessages: true },
    { id: 'r2', name: 'Rahul Nair', phone: '9800000502', email: 'rahul@example.test', code: 'DEMO-BBBB', createdAt: ago(30), expiresAt: ago(-120), promoOptIn: false, source: 'poster', sourceLabel: 'Poster', campaign: 'Demo gift', status: 'used', order: { id: 'o1', number: 'AB-24112', total: 15600, discount: 600, createdAt: ago(20) }, stage: { key: 'checkout', at: ago(20) }, followUp: { ...FREE, state: 'bought' } },
  ];
  let questions: ProductQuestion[] = [
    { _id: 'pq1', product: { _id: 'p1', name: 'Lightforce Venom LED driving light', slug: 'x' }, userName: 'Nisha R', email: 'nisha@example.test', question: 'Will this fit a 2022 Hyundai Creta?', status: 'pending', createdAt: ago(4) },
    { _id: 'pq2', product: null, userName: 'Arun D', question: 'Is wiring included?', answer: 'Yes, the wiring kit is in the box.', status: 'answered', createdAt: ago(50) },
  ];
  const patch = (id: string, over: Partial<QrCampaign>) => {
    const c = campaigns.find((x) => x.id === id);
    if (!c) throw new ApiError('Campaign not found.', 404);
    const next = { ...c, ...over };
    campaigns = campaigns.map((x) => (x.id === id ? next : x));
    return next;
  };
  const setQ = (id: string, status: QuestionStatus, answer?: string) => { questions = questions.map((q) => (q._id === id ? { ...q, status, answer: answer ?? q.answer } : q)); };
  return {
    async qrCampaigns() {
      await wait();
      return {
        campaigns, sources: [{ key: 'instagram', label: 'Instagram' }, { key: 'poster', label: 'Poster' }],
        rules: { minOrder: 1000, topOrder: 9999, highestDiscount: 100, phoneRule: 'campaign', defaultMaxCoupons: 500, bands: [{ id: 'a', from: 1000, below: 5000, percent: 1 }, { id: 'b', from: 5000, below: null, percent: 1 }] },
      };
    },
    async createQr(slug, body) {
      await wait();
      const c: QrCampaign = { id: `qr${campaigns.length + 1}`, slug, status: 'draft', createdAt: ago(0), ...body };
      campaigns = [c, ...campaigns];
      return c;
    },
    async updateQr(id, body) { await wait(); return patch(id, body); },
    async setQrStatus(id, status) { await wait(); return patch(id, { status }); },
    async qrSummary(id) {
      await wait();
      const total = id === 'qr1' ? { scans: 84, coupons: 2, purchases: 1, revenue: 15600, discount: 600 } : { scans: 0, coupons: 0, purchases: 0, revenue: 0, discount: 0 };
      return { campaign: campaigns.find((c) => c.id === id)!, total, sources: id === 'qr1' ? [{ key: 'instagram', label: 'Instagram', scans: 60, coupons: 1, purchases: 0, revenue: 0, discount: 0 }, { key: 'poster', label: 'Poster', scans: 24, coupons: 1, purchases: 1, revenue: 15600, discount: 600 }] : [] };
    },
    async qrRegistrations(id, { search, show }) {
      await wait();
      const t = (search ?? '').toLowerCase();
      const want = { to_follow_up: 'free', following: 'held', bought: 'bought' }[show ?? ''];
      return { canPick: true, registrations: id === 'qr1' ? people.filter((p) => !want || p.followUp?.state === want).filter((p) => !t || `${p.name} ${p.phone} ${p.email} ${p.code}`.toLowerCase().includes(t)) : [], nextCursor: null };
    },
    async pickCoupon(kind, id) {
      await wait();
      const followUp: CouponFollowUp = { ...FREE, state: 'held', mine: true, name: 'Demo Staff', nextAt: ago(-20) };
      const p = people.find((x) => kind === 'qr' && x.id === id);
      if (p) p.followUp = followUp;
      return { outcome: 'claimed', followUp };
    },
    async questions(status) { await wait(); return { data: questions.filter((q) => q.status === status), nextCursor: null }; },
    async answerQuestion(id, answer) { await wait(); setQ(id, 'answered', answer.trim()); },
    async rejectQuestion(id) { await wait(); setQ(id, 'rejected'); },
  };
}
