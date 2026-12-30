/**
 * Who is following up each person with a coupon. There is no second follow-up record: the
 * answer is read from the leads they already have (Website leads and Meta leads), so the
 * coupon list, the leads sheet and the daily counts can never disagree.
 */
import leadRepository from '../../repositories/leadRepository.js';
import metaLeadRepository from '../../repositories/metaLeadRepository.js';
import {
  FOLLOW_UP_STATUSES, NO_BUY_REASONS, OPEN_LEAD_STATUSES, RESOLVE_REASONS, isMetaLeadResolved,
} from '../../config/leadConstants.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
/** A person rarely has more than two or three leads; this only bounds the read. */
const LEADS_PER_PERSON = 6;

export const carries = (lead, ref) => (lead.sources || []).some((s) => idOf(s.ref) === idOf(ref));
const closedAt = (l) => new Date(l.convertedAt || l.resolution?.at || l.updatedAt || 0);

/**
 * Pure: which lead stands for this person, and what may be done.
 *   held    someone is following up (`mine` when it is this login)
 *   free    anyone may pick them; `lead` is the one to take, or null when they have none
 *   closed  the team closed it (not interested…): that decision stands until it is reopened
 *   bought  they paid for an order since they got the coupon
 * @param {{ ref, email?, phone?, since: Date }} person
 */
export function chooseHolder(person, leads, metas, actorId) {
  const me = idOf(actorId);
  const theirs = leads.filter((l) => carries(l, person.ref) || (person.email && l.email === person.email) || (person.phone && l.phone === person.phone));
  const metaOpen = metas.filter((m) => person.phone && m.phoneKey === person.phone && m.followingUpBy && !m.removedFromSheetAt && !isMetaLeadResolved(m));
  const open = theirs.filter((l) => OPEN_LEAD_STATUSES.includes(l.status));
  const held = open.filter((l) => l.assignedRep);
  const isMine = (l) => !!l.assignedRep.user && idOf(l.assignedRep.user) === me;

  // Mine first: two people can hold two leads of one customer, and mine is the one I work on.
  const lead = held.find(isMine);
  if (lead) return { state: 'held', kind: 'lead', mine: true, lead };
  const meta = metaOpen.find((m) => idOf(m.followingUpBy) === me);
  if (meta) return { state: 'held', kind: 'meta', mine: true, lead: meta };
  if (held.length) return { state: 'held', kind: 'lead', mine: false, lead: held[0] };
  if (metaOpen.length) return { state: 'held', kind: 'meta', mine: false, lead: metaOpen[0] };

  const own = theirs.find((l) => carries(l, person.ref));
  const free = open.find((l) => l === own) ?? open[0];
  const since = theirs.filter((l) => !open.includes(l) && (l === own || closedAt(l) >= new Date(person.since)));
  const won = since.find((l) => l.status === 'won');
  // A card closed only because another one was used says nothing about the customer.
  const lost = since.find((l) => l.status === 'lost' && l.resolution?.reason !== 'duplicate');
  if (won && !free) return { state: 'bought', kind: 'lead', mine: false, lead: won };
  if (lost && (!free || lost === own)) return { state: 'closed', kind: 'lead', mine: false, lead: lost };
  return { state: 'free', kind: 'lead', mine: false, lead: free ?? null };
}

/** The leads that could belong to these people: two reads, whatever the page size. */
export async function leadsOf(people) {
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  const phones = uniq(people.map((p) => p.phone));
  const [leads, metas] = await Promise.all([
    leadRepository.findForCouponPeople({ refs: people.map((p) => p.ref), emails: uniq(people.map((p) => p.email)), phones }, people.length * LEADS_PER_PERSON),
    phones.length ? metaLeadRepository.findByPhoneKeys(phones) : [],
  ]);
  return { leads, metas };
}

/** Pure: the follow-up as the coupon list shows it. `status` is the coupon's own. */
export function presentHolder(h, status, now = new Date()) {
  const l = h.lead;
  const nextAt = l && h.state === 'held' && (h.kind === 'meta' || l.nextFollowUpSetAt) ? l.nextFollowUpAt ?? null : null;
  let { state } = h;
  if (status === 'used') state = 'bought';
  // Paid, then cancelled or refunded: not a sale, and not "never bought" either.
  else if (state === 'bought' && status === 'returned') state = 'closed';
  return {
    state, kind: h.kind, mine: h.mine, leadId: l ? idOf(l._id) : null,
    name: h.state === 'free' || !l ? null : (h.kind === 'meta' ? l.followingUpName : l.assignedRep?.name) || null,
    result: (l && FOLLOW_UP_STATUSES[l.followUpStatus]) || null,
    noBuyReason: (l && NO_BUY_REASONS[l.noBuyReason]) || null,
    nextAt, overdue: !!nextAt && new Date(nextAt) < now,
    closedReason: state === 'closed' && l ? RESOLVE_REASONS[l.resolution?.reason] || l.lostReason || null : null,
  };
}

/** person key → the follow-up, for one page of a coupon list. people: [{ key, ref, email, phone, since, status }] */
export async function holdersFor(people, actorId, now = new Date()) {
  if (!people.length) return new Map();
  const { leads, metas } = await leadsOf(people);
  return new Map(people.map((p) => [p.key, presentHolder(chooseHolder(p, leads, metas, actorId), p.status, now)]));
}
