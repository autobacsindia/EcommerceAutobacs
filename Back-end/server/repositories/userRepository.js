import BaseRepository from './baseRepository.js';
import User from '../models/User.js';
import StaffDeparture from '../models/StaffDeparture.js';
import EmployeeProfile from '../models/hr/EmployeeProfile.js';
import Counter from '../models/Counter.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { formatIsoDateIST } from '../utils/datetime.js';
import { escapeRegex as escapeRegexForSearch } from '../utils/listQuery.js';

class UserRepository extends BaseRepository {
  constructor() {
    super(User);
  }

  /** A company-account login by username (config/staff.js). */
  async findByUsername(username) {
    return User.findOne({ username: String(username || '').trim().toLowerCase() });
  }

  /** Create one login inside a transaction. */
  async createInSession(doc, session) {
    const [user] = await User.create([doc], { session });
    return user;
  }

  /** Set a password on a staff or admin login, and end every session it has. No readable copy is kept. */
  async setStaffPassword(userId, passwordHash, session = null) {
    return User.findOneAndUpdate(
      { _id: userId, role: { $in: ['staff', 'admin'] } },
      { $set: { passwordHash }, $unset: { staffPasswordView: '' }, $inc: { sessionVersion: 1 } },
      { new: true, session }
    );
  }

  /**
   * One write to a login, only while it still matches `where` (null otherwise, so two
   * people acting at once never both win). `endSessions` refuses every token already out.
   */
  changeLogin(userId, where, { set = {}, unset = [], endSessions = false }, session = null) {
    return User.findOneAndUpdate(
      { _id: userId, ...where },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(unset.length ? { $unset: Object.fromEntries(unset.map((k) => [k, ''])) } : {}),
        ...(endSessions ? { $inc: { sessionVersion: 1 } } : {}),
      },
      { new: true, runValidators: true, session }
    );
  }

  /**
   * Admins who can sign in, counted inside `session`. The counter write makes two such
   * transactions run one after the other, so two admins cannot remove each other at once.
   */
  async countOpenAdmins(session) {
    await Counter.updateOne({ _id: 'admin_login_guard' }, { $inc: { seq: 1 } }, { upsert: true, session });
    return User.countDocuments({ role: 'admin', loginPausedAt: null }).session(session);
  }

  /** Every login that is or was staff, and every admin. People, not customers: tens of rows. */
  async findTeamLogins({ state, limit }) {
    const where = state === 'removed'
      ? { 'staff.team': { $in: Object.values(STAFF_TEAMS) }, 'staff.active': false, role: 'customer' }
      : { $or: [{ role: 'admin' }, { role: 'staff', 'staff.active': true }] };
    return User.find(where)
      .select('name email phone role staff createdAt username companyAccount loginPausedAt lastLoginAt')
      .sort({ name: 1, _id: 1 }).limit(limit).lean();
  }

  async findByEmail(email, session = null) {
    let q = User.findOne({ email: email.toLowerCase() });
    if (session) q = q.session(session);
    return q;
  }

  /** [{ _id, email }] for these exact (lower-case) e-mails. */
  findIdsByEmails(emails) {
    return emails.length ? User.find({ email: { $in: emails } }).select('email').lean() : Promise.resolve([]);
  }

  async findByPhone(phone, session = null) {
    let q = User.findOne({ phone });
    if (session) q = q.session(session);
    return q;
  }

  async save(user, session = null) {
    if (session) return user.save({ session });
    return user.save();
  }

  /**
   * Store an enterprise buyer's details so the next checkout can prefill them.
   *
   * `runValidators` is on (BaseRepository.update default) so a malformed profile
   * is rejected here too — this path is only ever fed by services/buyerService.js,
   * but a saved profile prefills a future order, and a bad value written once
   * would be re-submitted on every subsequent purchase.
   */
  async setBusinessProfile(userId, profile, session = null) {
    /*
      Conditional on purpose: a repeat B2B customer sends the SAME profile on
      every order, so an unconditional update rewrote identical data each time —
      bumping the user document and adding an oplog entry for nothing.

      The `$or` moves that decision into the query, so an unchanged profile costs
      one match and no write, in the same round trip. Measured against a real
      replica set, 300 repeat saves for an unchanged profile:

          unconditional   2233 ms   (7.44 ms/op)   300 writes
          conditional      241 ms   (0.80 ms/op)     0 writes

      9.3x, and more importantly zero write amplification on the user collection.
      This is DB load rather than buyer-facing latency — the caller fires and
      forgets after the order is already committed — which is exactly why it was
      worth fixing cheaply and not worth fixing expensively.

      ⚠️ `$ne` here is a QUERY operator and is entirely fine. The repo's standing
      warning is about `$ne` inside a `partialFilterExpression`, where MongoDB
      rejects the spec and silently never builds the index. Different thing.

      Returns null when nothing changed. Callers must not read that as failure.
    */
    const next = { ...profile, updatedAt: new Date() };
    const billing = profile.billingAddress || {};

    /*
      EVERY stored field is compared, not just the interesting-looking ones.

      The first version listed only gstin/legalName/addressLine1/city/postalCode,
      so a buyer correcting ONLY their billing addressLine2, phone, country or
      state matched nothing and the edit was silently dropped — and because this
      profile prefills the next checkout, the stale value would then be
      re-submitted on every subsequent order. A comparison that is a subset of
      what it writes is worse than no comparison at all.

      `?? null` because Mongoose strips `undefined` out of a query: a field the
      caller omitted would otherwise vanish from the `$or` and stop being
      compared. Against `null`, a missing stored field correctly reads as equal
      (Mongo treats missing as null), so an omitted-and-absent field is still a
      no-op rather than a spurious write.
    */
    const differs = (path, value) => ({ [path]: { $ne: value ?? null } });
    const query = {
      _id: userId,
      $or: [
        differs('businessProfile.legalName', profile.legalName),
        differs('businessProfile.gstin', profile.gstin),
        differs('businessProfile.stateCode', profile.stateCode),
        differs('businessProfile.billingAddress.addressLine1', billing.addressLine1),
        differs('businessProfile.billingAddress.addressLine2', billing.addressLine2),
        differs('businessProfile.billingAddress.city', billing.city),
        differs('businessProfile.billingAddress.state', billing.state),
        differs('businessProfile.billingAddress.stateCode', billing.stateCode),
        differs('businessProfile.billingAddress.postalCode', billing.postalCode),
        differs('businessProfile.billingAddress.country', billing.country),
        differs('businessProfile.billingAddress.phone', billing.phone),
      ],
    };
    let q = User.findOneAndUpdate(query, { $set: { businessProfile: next } }, {
      new: true,
      runValidators: true,
    });
    if (session) q = q.session(session);
    return q;
  }

  /**
   * The two fields campaign eligibility turns on: which mailbox this account is, and
   * whether that mailbox has been proven. Projected because it runs on every checkout
   * quote, and kept as its own method so the eligibility gate can never accidentally
   * be handed a document missing `isVerified` (which would read as "unverified" and
   * silently deny a legitimate invitee).
   */
  /** Who a salesman coupon credits: just enough to run config/staff.js canSell(). */
  async getSellerIdentity(userId, session = null) {
    let q = User.findById(userId).select('name role staff').lean();
    if (session) q = q.session(session);
    return q;
  }

  /** The account's own phone (salesman coupon customer check). */
  async getPhone(userId, session = null) {
    let q = User.findById(userId).select('phone').lean();
    if (session) q = q.session(session);
    return q;
  }

  /** What the coupon form may fill in for this person. Only ever call it with their own id. */
  async getOwnContact(userId) {
    return User.findById(userId)
      .select('name email phone addresses.fullName addresses.phone addresses.isDefault').lean();
  }

  async getCampaignIdentity(userId, session = null) {
    let q = User.findById(userId).select('email isVerified').lean();
    if (session) q = q.session(session);
    return q;
  }

  /**
   * What a campaign landing page needs to decide which door to show someone who has
   * typed their email: register, set a password, confirm the address, or just log in.
   *
   * Returns null when no account exists. Callers must only expose this for an address
   * already known to be on a campaign allowlist — otherwise it is an account-existence
   * oracle for arbitrary emails.
   */
  async getCampaignAccountState(email, session = null) {
    let q = User.findOne({ email: String(email || '').toLowerCase().trim() })
      .select('name email isVerified mustResetPassword isGuest')
      .lean();
    if (session) q = q.session(session);
    return q;
  }

  // ── Karma points ────────────────────────────────────────────────────────────

  async getKarma(userId, session = null) {
    let q = User.findById(userId).select('karmaPoints');
    if (session) q = q.session(session);
    return q;
  }

  /**
   * Guarded karma debit: only succeeds when the balance covers `points`, preventing
   * double-spend across concurrent checkouts. Returns the updated user, or null.
   */
  async debitKarmaGuarded(userId, points, session) {
    return User.findOneAndUpdate(
      { _id: userId, karmaPoints: { $gte: points } },
      { $inc: { karmaPoints: -points } },
      { new: true, session }
    );
  }

  /** Unconditional karma delta (earn / reverse / adjust). Caller floors at 0. */
  async incrementKarma(userId, delta, session = null) {
    return User.findByIdAndUpdate(userId, { $inc: { karmaPoints: delta } }, { new: true, session });
  }

  /**
   * Active staff, optionally for one team. Rides the existing `role` index: staff
   * are a handful of rows, so the team filter is applied to that small set.
   */
  /** Ids of everyone ever on a team, departed staff included (their ratings still count). */
  async findTeamMemberIds(team) {
    const rows = await User.find({ role: 'staff', 'staff.team': team }).select('_id').limit(1000).lean();
    return rows.map((u) => u._id);
  }

  /**
   * People whose recorded last day has passed but whose staff access was never
   * removed. A resignation changes nothing on the account, so `staff.active`
   * alone still calls them staff: this is the other half of "no longer works
   * here". The last day itself is still a working day. Cancelled and closed
   * records have no `active` flag, so they never match. Rides staff_departure_due.
   *
   * HR can also record the exit on the employee file alone (services/hr/exit), so a
   * last day passed there counts the same. Someone given access again after that day
   * has come back, and is not left out.
   */
  async findLeftStaffIds(today = formatIsoDateIST(new Date())) {
    return (await this.findLeftStaff(today)).map((d) => d.user);
  }

  /** The same people with the last day recorded for each: `{ user, lastDay, successor }`. */
  async findLeftStaff(today = formatIsoDateIST(new Date())) {
    // One round trip: this rides on nearly every staff read (withoutLeft).
    const rows = await StaffDeparture.aggregate([
      { $match: { active: true, lastDay: { $lt: today } } },
      { $limit: 1000 },
      { $project: { _id: 0, user: 1, lastDay: 1, successor: 1, recordedAt: '$createdAt' } },
      { $unionWith: {
        coll: EmployeeProfile.collection.name,
        pipeline: [
          { $match: { status: { $in: ['notice', 'exited'] }, exitDate: { $type: 'string', $lt: today }, user: { $type: 'objectId' } } },
          { $limit: 1000 },
          { $project: { _id: 0, user: 1, lastDay: '$exitDate' } },
        ],
      } },
      { $lookup: { from: User.collection.name, localField: 'user', foreignField: '_id', pipeline: [{ $project: { 'staff.addedAt': 1 } }], as: 'login' } },
      { $project: { user: 1, lastDay: 1, successor: 1, recordedAt: 1, addedAt: { $first: '$login.staff.addedAt' } } },
    ]);
    const seen = new Set();
    return rows.filter((d) => {
      // Given access again after that day (and after the resignation was recorded): they came back.
      const back = d.addedAt && formatIsoDateIST(new Date(d.addedAt)) > d.lastDay
        && !(d.recordedAt && d.addedAt <= d.recordedAt);
      if (back || seen.has(String(d.user))) return false;
      seen.add(String(d.user));
      return true;
    });
  }

  /** Whose staff access was removed at or after `since`. A handful of rows a year (staff_past_members). */
  async findAccessRemovedSince(since) {
    return User.find({ 'staff.team': { $in: Object.values(STAFF_TEAMS) }, 'staff.active': false, 'staff.deactivatedAt': { $gte: since } }).select('staff.team staff.deactivatedAt').limit(1000).lean();
  }

  /** `filter`, minus the people findLeftStaffIds names (no-op when nobody has left). */
  async withoutLeft(filter) {
    const left = await this.findLeftStaffIds();
    return left.length ? { $and: [filter, { _id: { $nin: left } }] } : filter;
  }

  /**
   * `includeLeft` keeps people past their last day: only for the screen where
   * their access is removed, which must still list them.
   */
  async findActiveStaff(team = null, { includeLeft = false } = {}) {
    let query = { role: 'staff', 'staff.active': true };
    if (team) query['staff.team'] = team;
    if (!includeLeft) query = await this.withoutLeft(query);
    return User.find(query)
      .select('name email phone role staff createdAt username companyAccount')
      .sort({ 'staff.isHead': -1, name: 1 })
      .lean();
  }

  /** Ids of everyone in `team` now, or in it when their access was removed (staff_past_members). */
  async findTeamEverIds(team) {
    const [now, past] = await Promise.all([
      User.find({ role: 'staff', 'staff.active': true, 'staff.team': team }).select('_id').lean(),
      User.find({ 'staff.team': team, 'staff.active': false }).select('_id').limit(1000).lean(),
    ]);
    return [...now, ...past].map((u) => u._id);
  }

  /** Active heads of `teams` (the managers of a task's due date). A handful of rows. */
  async findTeamHeads(teams) {
    if (!teams?.length) return [];
    return User.find(await this.withoutLeft({ role: 'staff', 'staff.active': true, 'staff.isHead': true, 'staff.team': { $in: teams } }))
      .select('_id name role staff').lean();
  }

  /** Every admin account. A handful of rows (rides the role index). */
  async findAdmins() {
    return User.find({ role: 'admin' }).select('_id name role phone').lean();
  }

  /** Who can use team chat: admins and active staff. The finders below also drop staff past their last day. */
  static CHAT_USER_FILTER = { $or: [{ role: 'admin' }, { role: 'staff', 'staff.active': true }] };

  /** Everyone who can chat, by name. A handful of rows (rides the role index). */
  async findChatUsers() {
    return User.find(await this.withoutLeft(UserRepository.CHAT_USER_FILTER)).select('name role staff avatar.url').sort({ name: 1 }).lean();
  }

  /** The chat-eligible subset of `ids`. */
  async findChatUsersByIds(ids) {
    if (!ids?.length) return [];
    return User.find(await this.withoutLeft({ _id: { $in: ids }, ...UserRepository.CHAT_USER_FILTER })).select('name role staff avatar.url').lean();
  }

  /** Names/roles for display (any account — e.g. a DM partner who has since left). */
  async findDisplayByIds(ids) {
    if (!ids?.length) return [];
    return User.find({ _id: { $in: ids } }).select('name role staff avatar.url').lean();
  }

  /** Name + email for notifying people (chat mentions). Never sent to a browser. */
  async findContactsByIds(ids) {
    if (!ids?.length) return [];
    return User.find({ _id: { $in: ids } }).select('name email').lean();
  }

  /** Role + staff membership + name, for linking an HR profile to a login. */
  async findStaffPrincipal(id) {
    return User.findById(id).select('name role staff').lean();
  }

  /**
   * HR's login picker: active staff + admins whose name, email or username
   * matches. Bounded; `role` is indexed and staff are a few hundred at most.
   */
  async searchStaffLogins(q, limit) {
    // Each rule is its own clause: withoutLeft may itself return an $and, so nothing is assigned over one.
    const clauses = [{ $or: [{ role: 'admin' }, { role: 'staff', 'staff.active': true }] }];
    if (q) {
      const re = new RegExp(escapeRegexForSearch(q), 'i');
      clauses.push({ $or: [{ name: re }, { email: re }, { username: re }] });
    }
    return User.find(await this.withoutLeft({ $and: clauses })).select('name email username role staff.team').sort({ name: 1, _id: 1 }).limit(limit).lean();
  }

  /** The login linked to an HR profile, for display (no secrets). */
  async findLoginSummary(id) {
    return User.findById(id).select('name email username role companyAccount loginPausedAt staff.team staff.isHead staff.active staff.waplifyAgentId').lean();
  }

  /** The account, only if it exists and was not deleted. */
  async findNotDeletedId(id) {
    return User.findOne({ _id: id, deletedAt: null }).select('_id').lean();
  }

  /** Fresh role/staff/session state for re-checking a long-lived chat stream. */
  async findChatPrincipal(id) {
    return User.findById(id).select('name role staff sessionVersion').lean();
  }

  /**
   * Grant staff access to an existing account (an invite was redeemed). Bumps
   * sessionVersion so any session opened under the old role is re-issued.
   */
  async grantStaff(userId, { passwordHash, staff, phone }) {
    const set = { role: 'staff', staff, passwordHash, isVerified: true, mustResetPassword: false };
    if (phone) set.phone = phone;
    return User.findOneAndUpdate(
      { _id: userId, role: { $ne: 'admin' } },
      { $set: set, $unset: { staffPasswordView: '', loginPausedAt: '' }, $inc: { sessionVersion: 1 } },
      { new: true }
    );
  }

  /**
   * Remove staff access: back to an ordinary customer account. Conditional on the
   * account still being active staff so a double click is a no-op, not a second
   * sessionVersion bump. Returns the updated user, or null if nothing changed.
   */
  /** The active staff member already linked to Waplify agent `agentId`, other than `exceptId`. */
  findByWaplifyAgent(agentId, exceptId = null) {
    return User.findOne({
      role: 'staff', 'staff.active': true, 'staff.waplifyAgentId': String(agentId),
      ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    }).select('_id name').lean();
  }

  /** Link (or with agentId null, unlink) a staff member to a Waplify agent. */
  setWaplifyAgent(userId, agentId, agentName = '') {
    return User.findOneAndUpdate(
      { _id: userId, role: 'staff', 'staff.active': true },
      agentId
        ? { $set: { 'staff.waplifyAgentId': String(agentId), 'staff.waplifyAgentName': String(agentName || '').slice(0, 100) } }
        : { $unset: { 'staff.waplifyAgentId': '', 'staff.waplifyAgentName': '' } },
      { new: true },
    ).select('_id name staff').lean();
  }

  async revokeStaff(userId, deactivatedBy, now = new Date(), session = null) {
    return User.findOneAndUpdate(
      { _id: userId, role: 'staff', 'staff.active': true },
      {
        $set: {
          role: 'customer',
          'staff.active': false,
          'staff.deactivatedBy': deactivatedBy,
          'staff.deactivatedAt': now,
        },
        $unset: { staffPasswordView: '', loginPausedAt: '' },
        $inc: { sessionVersion: 1 },
      },
      { new: true, session }
    );
  }

  /** Assignable sales reps for the CRM assign dropdown + reporting. */
  async findSalesReps() {
    return User.find({ isSalesRep: true }).select('name email salesTarget').sort({ name: 1 }).lean();
  }

  /**
   * Ids of users whose name, email, OR phone matches `term` (case-insensitive
   * substring). Backs admin filters that let staff search orders by customer. The
   * term is regex-escaped (untrusted input). The cap is a safety valve against a
   * pathological match (e.g. "a") producing an unbounded `$in`; it's set high enough
   * that a realistic customer search (name / partial email / phone) is never truncated.
   */
  async findIdsByNameOrEmail(term, { limit = 10000 } = {}) {
    const escaped = String(term).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!escaped) return [];
    const rx = new RegExp(escaped, 'i');
    const users = await User.find({ $or: [{ name: rx }, { email: rx }, { phone: rx }] })
      .select('_id')
      .limit(limit)
      .lean();
    return users.map(u => u._id);
  }

  /**
   * Denormalize a completed purchase onto the user (drives the CRM "customer"
   * tag + lifetime value). Sets `firstPurchaseAt` only on the first ever
   * purchase, flips `hasPurchased`, stamps `lastOrderAt`, increments the
   * paid-order counter, and adds this order's value to net LTV. Called once per
   * order at its first paid transition, so no double-count guard is needed.
   *
   * @param {string} userId
   * @param {{ amountPaise?: number, when?: Date }} [opts] integer paise for LTV
   * @param {import('mongoose').ClientSession|null} [session]
   */
  async markPurchased(userId, { amountPaise = 0, when = new Date() } = {}, session = null) {
    if (!userId) return null;
    await User.updateOne(
      { _id: userId, firstPurchaseAt: null },
      { $set: { firstPurchaseAt: when } },
      session ? { session } : {}
    );
    return User.findByIdAndUpdate(
      userId,
      {
        $set: { hasPurchased: true, lastOrderAt: when },
        $inc: { paidOrderCount: 1, totalSpentPaise: Math.max(0, Math.round(amountPaise)) },
      },
      { new: true, ...(session && { session }) }
    );
  }

  /**
   * Reverse a counted purchase on refund/return: subtract this order's value from
   * net LTV and decrement the paid-order count. Both floor at 0 so a refund can
   * never drive the denorm negative (e.g. a legacy order counted before this guard
   * existed). Single atomic aggregation-pipeline update — no read-then-write race.
   * Caller must gate with orderRepository.markPurchaseReversedOnce so this runs
   * exactly once per order. (PAY-2 / ADR-006)
   *
   * @param {string} userId
   * @param {{ amountPaise?: number }} [opts] integer paise removed from LTV
   * @param {import('mongoose').ClientSession|null} [session]
   */
  async reversePurchase(userId, { amountPaise = 0 } = {}, session = null) {
    if (!userId) return null;
    const dec = Math.max(0, Math.round(amountPaise));
    return User.findByIdAndUpdate(
      userId,
      [
        {
          $set: {
            totalSpentPaise: { $max: [0, { $subtract: [{ $ifNull: ['$totalSpentPaise', 0] }, dec] }] },
            paidOrderCount: { $max: [0, { $subtract: [{ $ifNull: ['$paidOrderCount', 0] }, 1] }] },
          },
        },
        // hasPurchased reflects the post-decrement count (evaluated after the stage above).
        { $set: { hasPurchased: { $gt: ['$paidOrderCount', 0] } } },
      ],
      { new: true, updatePipeline: true, ...(session && { session }) }
    );
  }

  /**
   * Reduce net LTV by a refunded amount WITHOUT touching the paid-order count — for a
   * PARTIAL return refund, where the order still counts as a purchase but the customer
   * got some money back. Spend-only counterpart to reversePurchase (ADR-006).
   * @param {string} userId
   * @param {{ amountPaise: number }} args
   */
  async decrementSpend(userId, { amountPaise = 0 } = {}, session = null) {
    if (!userId) return null;
    const dec = Math.max(0, Math.round(amountPaise));
    if (dec === 0) return null;
    return User.findByIdAndUpdate(
      userId,
      [
        {
          $set: {
            totalSpentPaise: { $max: [0, { $subtract: [{ $ifNull: ['$totalSpentPaise', 0] }, dec] }] },
          },
        },
      ],
      { new: true, updatePipeline: true, ...(session && { session }) }
    );
  }

  /**
   * Put spend BACK on net LTV — the inverse of decrementSpend, for an admin withdrawing
   * a refund record that was a mistake. Leaves `paidOrderCount` alone for the same
   * reason decrementSpend does: the order counted as a purchase throughout, and the
   * refund that is being withdrawn never touched the count.
   *
   * ⚠️ NOT clamped to any ceiling, because there is no honest one to clamp to —
   * `totalSpentPaise` is a running denorm across every order the customer has ever
   * placed, so nothing here can tell what share of it belongs to this order. The caller
   * is responsible for passing exactly what was subtracted; it reads that figure from
   * the refund record rather than re-deriving it, so mark and revert are symmetric by
   * construction. `decrementSpend` floors at 0, so a customer whose LTV was already at
   * the floor gains back more than was taken — an unavoidable consequence of a floored
   * counter, and the direction that overstates rather than hides a real purchase.
   *
   * @param {string} userId
   * @param {{ amountPaise: number }} args
   */
  async incrementSpend(userId, { amountPaise = 0 } = {}, session = null) {
    if (!userId) return null;
    const inc = Math.max(0, Math.round(amountPaise));
    if (inc === 0) return null;
    return User.findByIdAndUpdate(
      userId,
      { $inc: { totalSpentPaise: inc } },
      { new: true, ...(session && { session }) }
    );
  }

  /** Name and contact for the message-history page (services/customerMessageService.js). */
  findForMessageHistory(userIds) {
    return User.find({ _id: { $in: userIds } }).select('name email phone').lean();
  }

  // ── Sign in with Apple (services/auth/appleSignIn.js) ──

  /** The account linked to this Apple id (`sub`), or null. */
  async findByAppleSub(sub) {
    return User.findOne({ appleSub: sub });
  }

  /**
   * Link an Apple id to an account. Conditional: never re-points an account
   * already linked to ANOTHER Apple id. Returns the updated user or null.
   */
  async linkAppleSub(userId, sub) {
    return User.findOneAndUpdate(
      { _id: userId, $or: [{ appleSub: { $exists: false } }, { appleSub: null }, { appleSub: sub }] },
      { $set: { appleSub: sub } },
      { new: true },
    );
  }

  // ── Delete my account (services/account/accountDeletionService.js) ──

  /** Only what the deletion checks read. */
  async findDeletionState(userId) {
    return User.findById(userId).select('role companyAccount staff wallet karmaPoints deletedAt').lean();
  }

  /**
   * Anonymise a customer row in one guarded write: only a customer not already
   * deleted, so a double tap deletes once. Returns the updated row or null.
   */
  async anonymiseCustomer(userId, { set, unset }) {
    return User.findOneAndUpdate(
      { _id: userId, deletedAt: { $exists: false }, role: 'customer' },
      { $set: set, $unset: unset, $inc: { sessionVersion: 1 } },
      { new: true, runValidators: false },
    );
  }
}

export default new UserRepository();
