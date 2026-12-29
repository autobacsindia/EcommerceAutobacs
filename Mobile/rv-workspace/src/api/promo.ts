/**
 * QR coupons and customers' product questions, the same endpoints as RV web:
 *   GET    /staff/qr-campaigns                      GTM, marketing, admin (server canView)
 *   POST   /staff/qr-campaigns · PATCH /:id         marketing and admin only (adminOrMarketing)
 *   GET    /staff/qr-campaigns/:id/summary · /:id/registrations?cursor=&search=&show=
 *   POST   /staff/qr-campaigns/registrations/:id/follow-up · /staff/sales-coupons/:id/follow-up  (GTM)
 *   GET    /product-questions/admin?status=&cursor=  GTM and admin (questionStaff)
 *   PUT    /product-questions/:id/answer · /:id/reject
 */
import type { QrBody, QrCampaign, QrList, QrRegistrationPage, QrStatus, QrSummary } from '../lib/qrCoupons';
import type { CouponPick } from '../lib/couponFollowUp';
import { ApiError, type Http } from './http';
import { withQuery } from './query';

export type QuestionStatus = 'pending' | 'answered' | 'rejected';
export type ProductQuestion = {
  _id: string;
  product?: { _id: string; name: string; slug?: string } | null;
  userName: string;
  email?: string;
  question: string;
  answer?: string;
  status: QuestionStatus;
  createdAt: string;
};
export type QuestionPage = { data: ProductQuestion[]; nextCursor: string | null };

const QR = '/staff/qr-campaigns';
const enc = encodeURIComponent;

export const promoPaths = {
  registrations: (id: string, o: { cursor?: string | null; search?: string; show?: string }) => withQuery(`${QR}/${enc(id)}/registrations`, { cursor: o.cursor, search: o.search?.trim() || null, show: o.show || null }),
  questions: (status: QuestionStatus, cursor?: string | null) => withQuery('/product-questions/admin', { status, limit: '20', cursor }),
};

export interface PromoApi {
  qrCampaigns(): Promise<QrList>;
  createQr(slug: string, body: QrBody): Promise<QrCampaign>;
  updateQr(id: string, body: QrBody): Promise<QrCampaign>;
  /** Changes what customers get right away, so the screen asks first. */
  setQrStatus(id: string, status: QrStatus): Promise<QrCampaign>;
  qrSummary(id: string): Promise<QrSummary>;
  qrRegistrations(id: string, o: { cursor?: string | null; search?: string; show?: string }): Promise<QrRegistrationPage>;
  /** Make a coupon customer my follow-up. When someone was quicker it still answers, with who and a message. */
  pickCoupon(kind: 'qr' | 'gift', id: string): Promise<CouponPick>;

  questions(status: QuestionStatus, cursor?: string | null): Promise<QuestionPage>;
  /** Publishes: the question and answer show on the product page. */
  answerQuestion(id: string, answer: string): Promise<void>;
  rejectQuestion(id: string): Promise<void>;
}

export function createPromoApi(http: Http): PromoApi {
  const campaign = async (p: Promise<{ campaign: QrCampaign }>) => (await p).campaign;
  return {
    qrCampaigns: () => http.get<QrList>(QR),
    createQr: (slug, body) => campaign(http.post(QR, { ...body, slug })),
    updateQr: (id, body) => campaign(http.patch(`${QR}/${enc(id)}`, body)),
    setQrStatus: (id, status) => campaign(http.patch(`${QR}/${enc(id)}`, { status })),
    qrSummary: (id) => http.get<QrSummary>(`${QR}/${enc(id)}/summary`),
    qrRegistrations: (id, o) => http.get<QrRegistrationPage>(promoPaths.registrations(id, o)),
    pickCoupon: async (kind, id) => {
      try {
        return await http.post<CouponPick>(kind === 'gift' ? `/staff/sales-coupons/${enc(id)}/follow-up` : `${QR}/registrations/${enc(id)}/follow-up`, {});
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && e.extra.followUp) return { outcome: String(e.extra.outcome), message: e.message, followUp: e.extra.followUp as CouponPick['followUp'] };
        throw e;
      }
    },

    questions: (status, cursor) => http.get<QuestionPage>(promoPaths.questions(status, cursor)),
    answerQuestion: async (id, answer) => { await http.put(`/product-questions/${enc(id)}/answer`, { answer: answer.trim(), isPublic: true }); },
    rejectQuestion: async (id) => { await http.put(`/product-questions/${enc(id)}/reject`, {}); },
  };
}
