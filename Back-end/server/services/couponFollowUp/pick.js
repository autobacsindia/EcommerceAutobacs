/**
 * A salesperson picks someone who took a coupon and did not buy (owner, 2026-12-29). They
 * become that person's lead, in the same list as every other follow-up.
 *
 *   who picks       anyone who can take a lead; nobody is ever assigned automatically
 *   one winner      the claim is teamLeadService.followUp's compare-and-set, so two people
 *                   pressing together get one "yours" and one "Asha has it"; it also counts
 *                   toward the daily numbers exactly like taking any lead
 *   no duplicates   an open lead the customer already has is used, and its owner stays
 *   bought          a paid customer cannot be picked, and paying later closes the lead
 *                   (leadSyncService)
 *   silent          nothing is ever sent to the customer
 *
 * → { outcome: 'claimed' | 'already_yours' | 'taken' | 'closed' | 'bought', followUp }
 */
import AppError from '../../utils/AppError.js';
import couponRepository from '../../repositories/couponRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import qrCouponRepository from '../../repositories/qrCouponRepository.js';
import salesRepRepository from '../../repositories/salesRepRepository.js';
import leadSyncService, { giftCouponSnapshot, qrCouponSnapshot } from '../leadSyncService.js';
import { shapeCoupons } from '../salesCouponService.js';
import { canFollowUp, followUp } from '../teamLeadService.js';
import { readNextAt } from '../metaLeadDeadlineService.js';
import { istMidnight } from '../followUp/officeClock.js';
import { OPEN_LEAD_STATUSES, SOURCE_PRIORITY } from '../../config/leadConstants.js';
import { isObjectId } from '../../utils/listQuery.js';
import { readRegistrations } from './couponState.js';
import { carries, chooseHolder, leadsOf, presentHolder } from './holders.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const nextMorning = (now) => readNextAt(new Date(istMidnight(now.getTime()) + 35 * 3_600_000).toISOString(), now); // tomorrow 11 am

async function qrPerson(id, now) {
  const r = isObjectId(String(id)) ? await qrCouponRepository.findRegistration({ _id: id }) : null;
  if (!r) throw fail('This coupon was not found.', 404);
  const campaign = await qrCouponRepository.findCampaign(r.campaign) ?? { name: 'QR coupon' };
  return {
    ref: r._id, email: r.email, phone: r.phone, since: r.createdAt,
    status: (await readRegistrations([r], now)).get(String(r._id)).status,
    source: { type: 'qr_coupon', ref: r._id, refModel: 'QrRegistration', snapshot: qrCouponSnapshot(r, campaign) },
    makeLead: () => leadSyncService.upsertFromQrCoupon({ registration: r, campaign }),
  };
}

/** Only the salesperson's own coupon: they see no one else's. */
async function giftPerson(actor, id, now) {
  const [c] = isObjectId(String(id)) ? await couponRepository.find({ _id: id, salesUser: actor._id }, { limit: 1 }) : [];
  if (!c) throw fail('Coupon not found.', 404);
  if (!c.salesCustomer?.phone) throw fail('This coupon has no customer number, so there is nobody to follow up.', 400);
  return {
    ref: c._id, email: null, phone: c.salesCustomer.phone, since: c.createdAt,
    status: (await shapeCoupons([c], now))[0].status,
    source: { type: 'gift_coupon', ref: c._id, refModel: 'Coupon', snapshot: giftCouponSnapshot(c) },
    makeLead: () => leadSyncService.upsertFromGiftCoupon({ coupon: c }),
  };
}

/** The customer is worked on `keepId`: their other, untaken card for this same coupon goes. */
async function closeSpareCards(person, leads, keepId, actor, now) {
  for (const l of leads) {
    if (idOf(l._id) === keepId || l.assignedRep || !OPEN_LEAD_STATUSES.includes(l.status)) continue;
    if (!carries(l, person.ref) || l.sources.length !== 1) continue; // it also says something else: leave it
    const note = 'Same customer: followed up on another lead';
    await leadRepository.resolveTeam(l._id, {
      ownerRepId: null, openStatuses: OPEN_LEAD_STATUSES, lostReason: 'Duplicate',
      resolution: { at: now, by: actor._id, byName: actor.name || '', reason: 'duplicate', note },
      entry: { type: 'resolve', by: actor._id, at: now, notes: `Duplicate: ${note}`, meta: { via: 'coupon', reason: 'duplicate', keptLead: keepId } },
    });
  }
}

export async function pickCouponCustomer(actor, kind, id, now = new Date()) {
  if (!canFollowUp(actor)) throw fail('Only the GTM team and admin can follow up coupons.', 403);
  const person = kind === 'gift' ? await giftPerson(actor, id, now) : await qrPerson(id, now);
  const read = async () => {
    const found = await leadsOf([person]);
    return { ...found, holder: chooseHolder(person, found.leads, found.metas, actor._id) };
  };
  const answer = async (outcome) => ({ outcome, followUp: presentHolder((await read()).holder, person.status, now) });

  if (person.status === 'used') return answer('bought');
  const { leads, holder } = await read();
  if (holder.state === 'bought') return answer(person.status === 'returned' ? 'closed' : 'bought');
  if (holder.state === 'closed') return answer('closed');
  if (holder.state === 'held' && !holder.mine) return answer('taken');

  let outcome = 'already_yours';
  let leadId = idOf(holder.lead?._id);
  if (holder.state === 'free') {
    leadId = leadId || idOf((await person.makeLead())?._id);
    if (!leadId) throw fail('Could not make a follow-up for this customer. Please try again.', 503);
    ({ outcome } = await followUp(actor, leadId));
    if (outcome === 'taken' || outcome === 'closed') return answer(outcome);
    const rep = await salesRepRepository.findByUser(actor._id);
    // Due the next working day at 11 am unless they set another time, like a website
    // follow-up saved without a date: a picked customer can never be forgotten silently.
    await leadRepository.setFirstFollowUp(leadId, { repId: rep._id, nextAt: nextMorning(now), now });
  }
  // A Meta lead has no place for the coupon: it is worked from the Meta card as it is.
  if (holder.kind === 'lead') await leadRepository.addCouponSource(leadId, person.source, (t) => SOURCE_PRIORITY[t] || 0);
  await closeSpareCards(person, leads, leadId, actor, now);
  return answer(outcome);
}

const MESSAGES = {
  taken: (f) => `${f.name || 'Someone'} is already following up this customer.`,
  closed: () => 'This follow-up is closed. Open the lead to reopen it.',
  bought: () => 'This customer has already bought.',
};
/** The HTTP answer: 409 with who has it when the pick did not land. */
export function pickResponse({ outcome, followUp: f }) {
  const refused = MESSAGES[outcome];
  return { status: refused ? 409 : 200, body: { success: !refused, outcome, followUp: f, ...(refused && { message: refused(f) }) } };
}
