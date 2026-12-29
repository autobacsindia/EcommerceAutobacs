/**
 * The coupon a lead holds, read live for the leads sheet: the code, whether it still works,
 * how far the customer got with it, and why they did not buy.
 */
import couponRepository from '../../repositories/couponRepository.js';
import qrCouponRepository from '../../repositories/qrCouponRepository.js';
import { shapeCoupons } from '../salesCouponService.js';
import { COUPON_SOURCES, NO_BUY_REASONS, NO_BUY_REASON_KEYS } from '../../config/leadConstants.js';
import { QR_RULES } from '../../config/qrCoupon.js';
import { readRegistrations } from './couponState.js';

const REASONS = Object.freeze(NO_BUY_REASON_KEYS.map((key) => Object.freeze({ key, label: NO_BUY_REASONS[key], needsNote: key === 'other' })));
const sourceOf = (lead) => (lead.sources || []).filter((s) => COUPON_SOURCES.includes(s.type) && s.ref).pop();

export const holdsCoupon = (lead) => !!sourceOf(lead);

/**
 * Lead id → its coupon. Nothing is read when no lead on the page has one, and a failed read
 * only leaves the coupon out: the sheet must never fail because of it.
 */
export async function couponsForLeads(leads, now = new Date()) {
  const want = leads.map((lead) => ({ lead, src: sourceOf(lead) })).filter((w) => w.src);
  const out = new Map();
  if (!want.length) return out;
  try {
    const refs = (type) => want.filter((w) => w.src.type === type).map((w) => w.src.ref);
    const giftIds = refs('gift_coupon');
    const [regs, gifts] = await Promise.all([
      qrCouponRepository.findRegistrationsByIds(refs('qr_coupon')),
      giftIds.length ? couponRepository.find({ _id: { $in: giftIds } }, { limit: giftIds.length }) : [],
    ]);
    const [states, shaped] = await Promise.all([readRegistrations(regs, now), shapeCoupons(gifts, now)]);
    const byRef = new Map();
    for (const r of regs) byRef.set(String(r._id), { kind: 'qr', code: r.code, expiresAt: r.expiresAt, minOrder: QR_RULES.minOrder, ...states.get(String(r._id)) });
    for (const c of shaped) {
      byRef.set(c.id, {
        kind: 'gift', code: c.code, expiresAt: c.expiresAt, minOrder: c.minOrder, status: c.status, order: c.order,
        stage: c.order ? { key: 'checkout', at: null } : { key: 'took', at: c.createdAt },
      });
    }
    for (const { lead, src } of want) {
      const coupon = byRef.get(String(src.ref));
      if (coupon) {
        out.set(String(lead._id), {
          ...coupon,
          noBuyReason: NO_BUY_REASONS[lead.noBuyReason] ? { key: lead.noBuyReason, label: NO_BUY_REASONS[lead.noBuyReason] } : null,
          reasons: REASONS,
        });
      }
    }
  } catch (err) {
    console.error('[couponFollowUp] reading lead coupons failed:', err?.message);
  }
  return out;
}
