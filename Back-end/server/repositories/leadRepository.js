import mongoose from 'mongoose';
import BaseRepository from './baseRepository.js';
import Lead from '../models/Lead.js';
import { COUPON_SOURCES, OPEN_LEAD_STATUSES } from '../config/leadConstants.js';

/**
 * Lead data access. Adds CRM-specific atomic operations on top of the generic
 * BaseRepository — notably a race-safe self-claim so two reps hitting "Claim"
 * on the same pool lead can't both win.
 */
/*
  The automatic hand-out's "nobody touched it" test (services/leadAutoAssign):
  still with `repId` on the hand-out seen at `seenAt`, still pending and open, no
  activity by a person since (automatic lines carry no `by`), no CRM contact since.
*/
const untouchedLead = (leadId, repId, seenAt) => ({
  _id: leadId,
  assignedRep: repId,
  'autoAssign.at': seenAt,
  'autoAssign.dueAt': { $type: 'date' },
  status: { $in: OPEN_LEAD_STATUSES },
  activities: { $not: { $elemMatch: { at: { $gte: seenAt }, by: { $ne: null } } } },
  $or: [{ lastContactedAt: null }, { lastContactedAt: { $lt: seenAt } }],
});

class LeadRepository extends BaseRepository {
  constructor() {
    super(Lead);
  }

  /**
   * The checkout-rescue queue (services/checkoutRescueService.js): open leads with a
   * website payment attempt (failed / pending / cancelled) since `since`, ONE row per
   * phone — every attempt of every lead carrying that number folded together — biggest
   * attempt first. Keyset-paged on (amount desc, phone asc); `after` = { amount, phone }.
   * `phone` narrows it to one customer (the send re-reads the row it acts on).
   *
   * @returns {Promise<Array<{ _id: string, amount: number, lastAt: Date, attempts: object[] }>>}
   */
  async rescueRows({ types, since, openStatuses, after = null, phone = null, limit }) {
    const attempt = { type: { $in: types }, refModel: 'Order', capturedAt: { $gte: since } };
    const page = after
      ? [{ $match: { $or: [{ amount: { $lt: after.amount } }, { amount: after.amount, _id: { $gt: after.phone } }] } }]
      : [];
    return Lead.aggregate([
      { $match: { status: { $in: openStatuses }, ...(phone ? { phone } : { phone: { $type: 'string', $gt: '' } }), sources: { $elemMatch: attempt } } },
      {
        $project: {
          phone: 1, name: 1, assignedRep: 1,
          attempts: {
            $filter: {
              input: '$sources',
              as: 's',
              cond: { $and: [
                { $in: ['$$s.type', types] },
                { $eq: ['$$s.refModel', 'Order'] },
                { $gte: ['$$s.capturedAt', since] },
              ] },
            },
          },
        },
      },
      { $unwind: '$attempts' },
      {
        $group: {
          _id: '$phone',
          amount: { $max: { $ifNull: ['$attempts.snapshot.total', 0] } },
          lastAt: { $max: '$attempts.capturedAt' },
          attempts: {
            $push: {
              lead: '$_id', name: '$name', rep: '$assignedRep',
              type: '$attempts.type', ref: '$attempts.ref', at: '$attempts.capturedAt',
              total: '$attempts.snapshot.total', items: '$attempts.snapshot.items',
            },
          },
        },
      },
      ...page,
      { $sort: { amount: -1, _id: 1 } },
      { $limit: limit },
    ]);
  }

  /** Find by canonical dedup key (email:… / phone:…). */
  async findByIdentityKey(identityKey, session = null) {
    let q = Lead.findOne({ identityKey });
    if (session) q = q.session(session);
    return q;
  }

  async save(lead, session = null) {
    if (session) return lead.save({ session });
    return lead.save();
  }

  /**
   * Reverse-lookup: the leads whose `sources[]` reference any of `refs` (e.g. the
   * StockNotificationRequest ids in a Stock Requests drill-down), so each waitlist
   * requester can be paired with its CRM lead + status. Returns lean rows keyed by
   * ref via the returned `sources.ref`.
   */
  async findBySourceRefs(refs) {
    if (!refs?.length) return [];
    return Lead.find({ 'sources.ref': { $in: refs } })
      .select('status sources.ref')
      .lean();
  }

  /**
   * The lead for a phone number (10 significant digits, as Lead.phone stores it) —
   * the WhatsApp chat ↔ lead link. A person can have two leads (one keyed by e-mail
   * that also carries the phone, one keyed by phone alone): an OPEN one wins over a
   * closed one, then the most recently active. Bounded, on the `phone` index.
   * @returns lean lead with assignedRep { name, user } populated, or null
   */
  async findForPhone(digits, openStatuses) {
    if (!digits) return null;
    const rows = await Lead.find({ phone: digits })
      .select('name email status assignedRep identityKey updatedAt sources.type')
      .sort({ updatedAt: -1 })
      .limit(5)
      .populate('assignedRep', 'name user')
      .lean();
    return rows.find((l) => openStatuses.includes(l.status)) || rows[0] || null;
  }

  /**
   * Atomic claim for a name-only rep: assign an UNCLAIMED lead to `repId`. The
   * `assignedRep: null` filter makes this compare-and-set — a second concurrent
   * claim matches no document and returns null, so two browser tabs (or two
   * people on the shared admin login) can't both grab the same pool lead. Logs a
   * `claim` activity crediting the rep, with the operating admin as `by` (audit).
   * @returns the claimed lead, or null if it was already claimed.
   */
  async claimRepIfUnassigned(leadId, repId, adminId) {
    const now = new Date();
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: null },
      {
        $set: { assignedRep: repId, assignedTo: adminId, assignedAt: now },
        $push: { activities: { type: 'claim', by: adminId, rep: repId, at: now, notes: 'Claimed' } },
      },
      { new: true }
    );
  }

  /**
   * Release a lead back to the shared pool (clear the named owner). Admin-guarded
   * at the route; there is no per-rep login to guard on, so any admin can release.
   * @returns the released lead, or null if it doesn't exist.
   */
  async releaseRep(leadId, adminId) {
    const now = new Date();
    // Only clear + log when there is actually an owner to release; the
    // `assignedRep: { $ne: null }` filter makes a release of an already-pooled
    // lead a no-op (no spurious "Released to pool" activity).
    const released = await Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: { $ne: null } },
      {
        $set: { assignedRep: null, assignedTo: null, assignedAt: null },
        $push: { activities: { type: 'assignment', by: adminId, at: now, notes: 'Released to pool' } },
      },
      { new: true }
    );
    if (released) return released;
    // Already unassigned → return current state (idempotent success); null only
    // when the lead genuinely doesn't exist, so the caller still 404s correctly.
    return Lead.findById(leadId);
  }

  // ── Team panel (/team/leads) ───────────────────────────────────────────────
  // The GTM leads sheet. Every write below is a compare-and-set on the owner the
  // caller saw, so two people acting at once can never both win or log a history
  // line that describes a state the lead was not in.

  static TEAM_FIELDS = {
    name: 1, email: 1, phone: 1, primarySource: 1, 'sources.type': 1, 'sources.snapshot': 1, 'sources.capturedAt': 1,
    // The order / cart behind a signal, to read which products it held.
    'sources.ref': 1, 'sources.refModel': 1,
    followUpStatus: 1, followUpStatusAt: 1, noBuyReason: 1,
    status: 1, leadScore: 1, hasPurchased: 1, reopenCount: 1, assignedRep: 1, assignedAt: 1,
    lastContactedAt: 1, nextFollowUpAt: 1, nextFollowUpSetAt: 1, createdAt: 1, updatedAt: 1,
    lostReason: 1, resolution: 1,
    // Only the newest history line: enough for "last update" and the quiet tag.
    activities: { $slice: -1 },
  };

  /** One keyset page of the team sheet (lean rows, owner name + login populated). */
  async teamPage(query, { sort, limit }) {
    return Lead.find(query, LeadRepository.TEAM_FIELDS)
      .sort(sort).limit(limit)
      .populate('assignedRep', 'name user')
      .lean();
  }

  /** The lead's phone, or null (a Call tap: the number comes from our record, never the browser). */
  async phoneOf(leadId) {
    if (!mongoose.isValidObjectId(leadId)) return null;
    const doc = await Lead.findById(leadId, { phone: 1 }).lean();
    return doc?.phone || null;
  }

  /** One lead for the team panel, with its whole history (newest `historyLimit` lines). */
  /** A quotation made from this lead (services/leadQuoteService.js): what the form starts with. */
  async findForQuote(leadId) {
    return Lead.findById(leadId, { name: 1, phone: 1, email: 1, sources: 1, primarySource: 1, assignedRep: 1, status: 1 })
      .populate('assignedRep', 'user')
      .lean();
  }

  /** …and its "Quotation made" history line. */
  async pushQuoteActivity(leadId, entry) {
    return Lead.updateOne({ _id: leadId }, { $push: { activities: entry } });
  }

  async teamDetail(leadId, historyLimit = 50) {
    return Lead.findById(leadId, { ...LeadRepository.TEAM_FIELDS, activities: { $slice: -historyLimit }, edits: { $slice: -20 } })
      .populate('assignedRep', 'name user')
      .populate('activities.by', 'name')
      .populate('activities.rep', 'name')
      .lean();
  }

  /**
   * Follow up: give an UNCLAIMED, OPEN lead to `repId`. Compare-and-set on
   * `assignedRep: null` — of two simultaneous clicks exactly one matches.
   * @returns the updated lead, or null when it was not free (or not open).
   */
  async claimForTeam(leadId, { repId, actorId, openStatuses }) {
    const now = new Date();
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: null, status: { $in: openStatuses } },
      {
        // A new owner starts with no deadline of the last owner's.
        $set: { assignedRep: repId, assignedTo: actorId, assignedAt: now, nextFollowUpSetAt: null },
        $push: { activities: { type: 'claim', by: actorId, rep: repId, at: now, notes: 'Following up', meta: { via: 'team' } } },
      },
      { new: true, projection: { _id: 1 } }
    ).lean();
  }

  /**
   * Automatic hand-out (services/leadAutoAssign): free, never handed out, still
   * 'new', its cycle opened after `from`, and with at least one signal that is not
   * in `skipSources` (dormant sign-ups, WhatsApp-only). Oldest first.
   */
  async findAutoAssignCandidates(from, limit, skipSources) {
    return Lead.find(
      {
        // `updatedAt` ≥ `cycleStartedAt` always (opening a cycle is a write), and it bounds
        // the scan on { status, updatedAt } (measured: 6,666 docs → 166).
        assignedRep: null, status: 'new', updatedAt: { $gte: from }, autoAssign: { $exists: false }, cycleStartedAt: { $gte: from },
        sources: { $elemMatch: { type: { $nin: skipSources } } },
      },
      { _id: 1, name: 1, phone: 1, primarySource: 1, cycleStartedAt: 1, 'sources.type': 1 }
    ).sort({ cycleStartedAt: 1, _id: 1 }).limit(limit).lean();
  }

  /**
   * Give a free, never-handed-out, still-new lead its first owner. Compare-and-set,
   * like claimForTeam: of two sweeps (or a sweep and a click) exactly one wins.
   * The history line has no `by`: no person did it.
   * @returns the updated lead (_id + autoAssign), or null when it was not free.
   */
  async autoClaim(leadId, { repId, userId, at, autoAssign, notes }) {
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: null, status: 'new', autoAssign: { $exists: false } },
      {
        $set: { assignedRep: repId, assignedTo: userId, assignedAt: at, nextFollowUpSetAt: null, autoAssign },
        $push: { activities: { type: 'assignment', rep: repId, at, notes, meta: { via: 'auto', action: 'auto_assign', toRepId: repId } } },
      },
      { returnDocument: 'after', projection: { _id: 1, autoAssign: 1 } }
    ).lean();
  }

  /** Handed-out leads whose time to be touched has run out, oldest deadline first. */
  // Open and recently written: rides { status, updatedAt } instead of a full scan (10,000 → 1,075
  // docs on 10k leads). A pending hand-out was written recently (see dueLookbackDays); a closed
  // lead is never moved, so leaving it out loses nothing.
  async findAutoAssignDue(now, limit, recentFrom) {
    return Lead.find(
      { status: { $in: OPEN_LEAD_STATUSES }, updatedAt: { $gte: recentFrom }, 'autoAssign.dueAt': { $lte: now } },
      { _id: 1, name: 1, phone: 1, primarySource: 1, cycleStartedAt: 1, assignedRep: 1, autoAssign: 1 }
    ).sort({ 'autoAssign.dueAt': 1, _id: 1 }).limit(limit).lean();
  }

  /**
   * Move a handed-out lead nobody touched to `toRepId`. Compare-and-set on: the same
   * owner and hand-out, still pending, still open, no activity by a person since it
   * was given, and no contact logged by the admin CRM since. Null = it stays.
   */
  async autoMove(leadId, { fromRepId, seenAt, toRepId, toUserId, dueAt, at, notes }) {
    return Lead.findOneAndUpdate(
      untouchedLead(leadId, fromRepId, seenAt),
      {
        $set: { assignedRep: toRepId, assignedTo: toUserId, assignedAt: at, 'autoAssign.at': at, 'autoAssign.dueAt': dueAt },
        $inc: { 'autoAssign.round': 1 },
        $push: {
          'autoAssign.tried': toUserId,
          activities: { type: 'assignment', rep: toRepId, at, notes, meta: { via: 'auto', action: 'auto_reassign', fromRepId, toRepId } },
        },
      },
      { returnDocument: 'after', projection: { _id: 1, autoAssign: 1 } }
    ).lean();
  }

  /** Last round missed too: stop the clock, mark the head told. Null = touched meanwhile. */
  async autoMissed(leadId, { fromRepId, seenAt, at }) {
    return Lead.findOneAndUpdate(
      untouchedLead(leadId, fromRepId, seenAt),
      { $set: { 'autoAssign.dueAt': null, 'autoAssign.headAlertedAt': at } },
      { returnDocument: 'after', projection: { _id: 1 } }
    ).lean();
  }

  /** Someone worked on it, moved it or closed it: the hand-out is over for this lead. */
  async autoSettle(leadId, { seenAt, at }) {
    return Lead.updateOne(
      { _id: leadId, 'autoAssign.at': seenAt, 'autoAssign.dueAt': { $type: 'date' } },
      { $set: { 'autoAssign.dueAt': null, 'autoAssign.settledAt': at } }
    );
  }

  /**
   * Move a lead from `fromRepId` (null = free) to `toRepId` (null = free again),
   * only if it is still with `fromRepId`. Logs one `assignment` line.
   * @returns the updated lead, or null when the owner changed meanwhile.
   */
  async moveOwner(leadId, { fromRepId, toRepId, actorId, notes, action }) {
    const now = new Date();
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: fromRepId },
      {
        // Reassigned: the new owner inherits the deadline. Released: nobody owes it.
        $set: {
          assignedRep: toRepId, assignedTo: toRepId ? actorId : null, assignedAt: toRepId ? now : null,
          ...(!toRepId && { nextFollowUpSetAt: null }),
        },
        $push: {
          activities: {
            type: 'assignment', by: actorId, rep: toRepId, at: now, notes,
            meta: { via: 'team', action, fromRepId, toRepId },
          },
        },
      },
      { new: true, projection: { _id: 1 } }
    ).lean();
  }

  /**
   * Record a follow-up status on the team sheet: push the history line and keep
   * the newest status on the lead. Compare-and-set on the owner the caller saw and
   * on the lead still being open, so a follow-up never lands on a lead that was
   * reassigned, released or closed meanwhile.
   * @returns the updated lead (_id only), or null when it changed.
   */
  async recordTeamFollowUp(leadId, { ownerRepId, openStatuses, entry, set }) {
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: ownerRepId, status: { $in: openStatuses } },
      { $set: set, $push: { activities: entry } },
      { new: true, projection: { _id: 1 } }
    ).lean();
  }

  /**
   * Close an open lead as lost, only if it is still with `ownerRepId` (null = nobody).
   * One write: status, reason and history can never disagree. Null = it changed.
   */
  async resolveTeam(leadId, { ownerRepId, openStatuses, resolution, lostReason, entry }) {
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: ownerRepId, status: { $in: openStatuses } },
      {
        // A closed lead scores 0 (utils/leadScore.js) and owes nobody a follow-up.
        $set: { status: 'lost', resolution, lostReason, leadScore: 0, nextFollowUpAt: null, nextFollowUpSetAt: null },
        $push: { activities: entry },
      },
      { new: true, projection: { _id: 1 } },
    ).lean();
  }

  /** Open a lost lead again, only if it is still lost and with `ownerRepId`. Null = it changed. */
  async reopenTeam(leadId, { ownerRepId, set, clearFollowUpStatus, entry }) {
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: ownerRepId, status: 'lost' },
      {
        $set: { resolution: null, lostReason: '', ...set },
        ...(clearFollowUpStatus && { $unset: { followUpStatus: 1, followUpStatusAt: 1 } }),
        $push: { activities: entry },
      },
      { new: true, projection: { _id: 1 } },
    ).lean();
  }

  /** This customer's OTHER open leads (same phone), counted no further than `cap`. */
  countOpenForPhones(phones, openStatuses, exceptId, cap) {
    return Lead.countDocuments({ phone: { $in: phones }, status: { $in: openStatuses }, ...(exceptId && { _id: { $ne: exceptId } }) }).limit(cap);
  }

  /**
   * Website leads whose follow-up deadline, set on the GTM sheet, has passed: open,
   * owned (by `repId`, or by anyone when null) and marked `nextFollowUpSetAt`.
   * Swept "resurface" dates carry no mark, so they never count (see models/Lead.js).
   */
  countOverdue(now, repId = null) {
    return Lead.countDocuments(LeadRepository.overdueQuery(now, repId));
  }

  static overdueQuery(now, repId = null) {
    return {
      nextFollowUpSetAt: { $type: 'date' },
      nextFollowUpAt: { $type: 'date', $lt: now },
      assignedRep: repId ?? { $ne: null },
      status: { $in: OPEN_LEAD_STATUSES },
    };
  }

  /** Open, held leads whose deadline (set by a person) falls in [from, to], for the sales calendar. */
  calendarRange(from, to, repIds, limit) {
    return Lead.find({
      nextFollowUpAt: { $type: 'date', $gte: from, $lte: to },
      nextFollowUpSetAt: { $type: 'date' },
      assignedRep: repIds ? { $in: repIds } : { $ne: null },
      status: { $in: OPEN_LEAD_STATUSES },
    }, { name: 1, assignedRep: 1, followUpStatus: 1, nextFollowUpAt: 1 })
      .sort({ nextFollowUpAt: 1 }).limit(limit)
      .populate('assignedRep', 'name user')
      .lean();
  }

  /** Move the next follow-up, if the owner and the date are still what the caller saw. Null = it changed. */
  rescheduleTeam(leadId, { ownerRepId, openStatuses, seenNextAt, entry, set }) {
    return Lead.findOneAndUpdate(
      { _id: leadId, assignedRep: ownerRepId, status: { $in: openStatuses }, nextFollowUpAt: seenNextAt ?? null },
      { $set: set, $push: { activities: entry } },
      { new: true, projection: { _id: 1 } },
    ).lean();
  }

  /** Just what a details edit compares and its trail (services/teamLeadService.js). */
  async findForDetailsEdit(leadId) {
    return Lead.findById(leadId, { name: 1, phone: 1, email: 1, assignedRep: 1 })
      .populate('assignedRep', 'name user')
      .lean();
  }

  /**
   * Save a details edit only if name / phone / e-mail are still what the caller
   * compared against (`seen`) — of two people editing at once, the second gets
   * null and is told to reload instead of silently overwriting the first.
   */
  async applyDetailsEdit(leadId, seen, set, entry, cap) {
    const same = (v) => (v == null || v === '' ? { $in: [null, ''] } : v);
    return Lead.findOneAndUpdate(
      { _id: leadId, name: same(seen.name), phone: same(seen.phone), email: same(seen.email) },
      { $set: set, $push: { edits: { $each: [entry], $slice: -cap } } },
      { new: true, projection: { _id: 1 } }
    ).lean();
  }

  /** Website leads for these phones / e-mails: only enough to say "also a website lead". */
  async findContactsIn({ phones, emails, excludeSource }) {
    const or = [
      ...(phones.length ? [{ phone: { $in: phones } }] : []),
      ...(emails.length ? [{ email: { $in: emails } }] : []),
    ];
    if (!or.length) return [];
    return Lead.find({ $or: or, primarySource: { $ne: excludeSource } }, { phone: 1, email: 1 }).limit(200).lean();
  }

  // ── Coupon follow-ups (services/couponFollowUp) ──────────────────────────────

  /**
   * Every lead of these people, by the coupon itself, e-mail or phone (each on its own
   * index), newest first. One read for a whole list page.
   */
  findForCouponPeople({ refs, emails, phones }, limit) {
    const or = [
      ...(refs.length ? [{ 'sources.ref': { $in: refs } }] : []),
      ...(emails.length ? [{ email: { $in: emails } }] : []),
      ...(phones.length ? [{ phone: { $in: phones } }] : []),
    ];
    if (!or.length) return Promise.resolve([]);
    return Lead.find({ $or: or }, {
      email: 1, phone: 1, status: 1, primarySource: 1, 'sources.type': 1, 'sources.ref': 1, assignedRep: 1, followUpStatus: 1, noBuyReason: 1,
      nextFollowUpAt: 1, nextFollowUpSetAt: 1, resolution: 1, lostReason: 1, convertedAt: 1, updatedAt: 1,
    }).sort({ updatedAt: -1 }).limit(limit).populate('assignedRep', 'name user').lean();
  }

  /** Put the coupon on a lead that does not carry it yet. Safe to repeat. */
  async addCouponSource(leadId, source, priorityOf) {
    const lead = await Lead.findOne({ _id: leadId, 'sources.ref': { $ne: source.ref } }, { 'sources.type': 1, primarySource: 1 }).lean();
    if (!lead) return;
    const best = [...(lead.sources || []).map((s) => s.type), source.type].reduce((a, b) => (priorityOf(b) > priorityOf(a) ? b : a));
    await Lead.updateOne(
      { _id: leadId, 'sources.ref': { $ne: source.ref } },
      { $push: { sources: { ...source, capturedAt: new Date() } }, $set: { primarySource: best } },
    );
  }

  /** The first deadline of a lead just taken: only while it is still theirs and has none. */
  setFirstFollowUp(leadId, { repId, nextAt, now }) {
    return Lead.updateOne(
      { _id: leadId, assignedRep: repId, status: { $in: OPEN_LEAD_STATUSES }, nextFollowUpSetAt: null },
      { $set: { nextFollowUpAt: nextAt, nextFollowUpSetAt: now } },
    );
  }

  /** This person's open leads that hold a coupon. */
  findOpenCouponLeads({ email, phone }) {
    const or = [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])];
    if (!or.length) return Promise.resolve([]);
    return Lead.find({ $or: or, status: { $in: OPEN_LEAD_STATUSES }, 'sources.type': { $in: COUPON_SOURCES } }, { assignedRep: 1 }).limit(10).lean();
  }

  markPurchased(leadId) {
    return Lead.updateOne({ _id: leadId }, { $set: { hasPurchased: true } });
  }

  /** How many leads match, counting no further than `cap` (a tab badge shows "99+"). */
  countCapped(query, cap) {
    return Lead.countDocuments(query).limit(cap);
  }

  /** Status counts for list tab badges. */
  async statusCounts(baseQuery = {}) {
    const rows = await Lead.aggregate([
      { $match: baseQuery },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    return rows.reduce((acc, r) => ({ ...acc, [r._id]: r.count }), {});
  }
}

export default new LeadRepository();
