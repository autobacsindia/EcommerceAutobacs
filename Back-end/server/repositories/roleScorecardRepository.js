/**
 * Reads for the weekly role scorecard (services/roleScorecardService.js). Read-only:
 * every number comes from records the panel already writes; nothing here writes.
 *
 * Every query is scoped to one page of people (`ids`, at most PAGE_SIZE) and one
 * week, rides an existing index, and returns one small row per person (grouped in
 * the database), never the underlying documents.
 */
import mongoose from 'mongoose';
import User from '../models/User.js';
import SalesRep from '../models/SalesRep.js';
import Lead from '../models/Lead.js';
import MetaLead from '../models/MetaLead.js';
import SalesQuotation from '../models/SalesQuotation.js';
import Order from '../models/Order.js';
import FollowUpDelay from '../models/FollowUpDelay.js';
import StaffTask from '../models/StaffTask.js';
import GtmReplyDay from '../models/GtmReplyDay.js';
import userRepository from './userRepository.js';

const DAY_MS = 86_400_000;
/** Same constant as services/staffTaskService.js placeOf (done rank = d + (TIME_MAX − completedAt)). */
const TIME_MAX = 9_999_999_999_999;
/** A quotation is won within this long of being made; bounds the `_id` range walked. */
export const QUOTE_WON_LOOKBACK_DAYS = 180;
/** A hot-soup step closes within this long of its row being made; bounds the `_id` range walked. */
export const SOUP_LOOKBACK_DAYS = 60;

const oidAt = (date) => mongoose.Types.ObjectId.createFromTime(Math.floor(new Date(date).getTime() / 1000));
export const doneRank = (date) => `d${String(TIME_MAX - new Date(date).getTime()).padStart(13, '0')}`;

const roleScorecardRepository = {
  /**
   * One keyset page of active staff (never admins, never people past their last
   * day), oldest account first. `teams` null = every team. People added after the
   * week ended were not here that week.
   */
  async people({ teams = null, onlyId = null, before, afterId = null, limit }) {
    const q = { role: 'staff', 'staff.active': true };
    if (teams) q['staff.team'] = { $in: teams };
    if (onlyId) q._id = onlyId;
    else if (afterId) q._id = { $gt: afterId };
    q.$or = [{ 'staff.addedAt': { $lt: before } }, { 'staff.addedAt': null }];
    return User.find(await userRepository.withoutLeft(q))
      .select('name role staff')
      .sort({ _id: 1 })
      .limit(limit)
      .lean();
  },

  /** SalesRep profile ids of these users (website leads are owned by rep). */
  // `$type` restates the partial filter of the user index, so the planner can use it.
  repsOf: (ids) => SalesRep.find({ user: { $in: ids, $type: 'objectId' } }).select('_id user').lean(),

  /** Website leads that became each rep's in the week and are still theirs. */
  websiteLeadsTaken: (repIds, from, to) => Lead.aggregate([
    { $match: { assignedRep: { $in: repIds }, assignedAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$assignedRep', n: { $sum: 1 } } },
  ]),

  /** Meta leads that became each person's in the week and are still theirs. */
  metaLeadsTaken: (ids, from, to) => MetaLead.aggregate([
    { $match: { followingUpBy: { $in: ids }, followingUpAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$followingUpBy', n: { $sum: 1 } } },
  ]),

  /**
   * Distinct website leads each person recorded a follow-up on in the week
   * (the same rule as the GTM metrics' "responded").
   */
  websiteFollowUps: (ids, from, to) => Lead.aggregate([
    { $match: { updatedAt: { $gte: from }, activities: { $elemMatch: { type: 'follow_up', at: { $gte: from, $lt: to }, by: { $in: ids } } } } },
    { $project: { activities: 1 } },
    { $unwind: '$activities' },
    { $match: { 'activities.type': 'follow_up', 'activities.at': { $gte: from, $lt: to }, 'activities.by': { $in: ids } } },
    { $group: { _id: { by: '$activities.by', lead: '$_id' } } },
    { $group: { _id: '$_id.by', n: { $sum: 1 } } },
  ]),

  /**
   * Meta leads: distinct leads followed up, plus each FIRST follow-up after taking a
   * lead (when it happened and how many clock minutes after the take), for the
   * office-minute "first reply" time. Rides meta_lead_log_at.
   */
  metaFollowUps: (ids, from, to) => MetaLead.aggregate([
    { $match: { 'followUpLog.at': { $gte: from, $lt: to } } },
    { $project: { log: { $filter: {
      input: '$followUpLog',
      cond: { $and: [
        { $eq: ['$$this.type', 'follow_up'] },
        { $gte: ['$$this.at', from] },
        { $lt: ['$$this.at', to] },
        { $in: ['$$this.by', ids] },
      ] },
    } } } },
    { $unwind: '$log' },
    { $group: {
      _id: '$log.by',
      leads: { $addToSet: '$_id' },
      firsts: { $push: { $cond: [{ $eq: [{ $type: '$log.minutesSinceClaim' }, 'missing'] }, '$$REMOVE', { at: '$log.at', min: '$log.minutesSinceClaim' }] } },
    } },
    { $project: { leads: { $size: '$leads' }, firsts: 1 } },
  ]).allowDiskUse(true),

  /**
   * WhatsApp reply-days of these people in [fromDay, toDay] (India days, both
   * included). `_id` = `${user}:${day}` is the only index: one _id range per person.
   */
  replyDays: (ids, fromDay, toDay) => GtmReplyDay.find({
    $or: ids.map((id) => ({ _id: { $gte: `${id}:${fromDay}`, $lte: `${id}:${toDay}` } })),
  }).select('user replies officeMinutes').lean(),

  /** Quotations made in the week: how many, how many from a lead, their value. quotation_seller_recent. */
  quotesMade: (ids, from, to) => SalesQuotation.aggregate([
    { $match: { salesUser: { $in: ids }, _id: { $gte: oidAt(from), $lt: oidAt(to) } } },
    { $group: {
      _id: '$salesUser',
      made: { $sum: 1 },
      fromLeads: { $sum: { $cond: [{ $eq: [{ $type: '$lead.id' }, 'objectId'] }, 1, 0] } },
      value: { $sum: { $ifNull: ['$totalAmount', 0] } },
    } },
  ]),

  /** Quotations accepted (an order made from them) in the week, whenever they were made. */
  quotesWon: (ids, from, to) => SalesQuotation.aggregate([
    { $match: {
      salesUser: { $in: ids },
      _id: { $gte: oidAt(new Date(from).getTime() - QUOTE_WON_LOOKBACK_DAYS * DAY_MS) },
      status: 'accepted',
      acceptedAt: { $gte: from, $lt: to },
    } },
    { $group: { _id: '$salesUser', won: { $sum: 1 }, value: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
  ]),

  /** Paid orders credited to each seller, created in the week. staff_sales_by_payment. */
  paidOrders: (ids, from, to) => Order.aggregate([
    { $match: { salesUser: { $in: ids }, paymentStatus: 'paid', createdAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$salesUser', orders: { $sum: 1 }, value: { $sum: { $ifNull: ['$totalAmount', 0] } } } },
  ]),

  /** Hot-soup items that went past their time limit in the week, charged to who held them then. followup_owner_late. */
  soupLate: (ids, from, to) => FollowUpDelay.aggregate([
    // `$type` restates the index's partial filter; without it the planner scans the collection.
    { $match: { 'ownerAtLate.user': { $in: ids }, lateAt: { $gte: from, $lt: to, $type: 'date' } } },
    { $group: { _id: '$ownerAtLate.user', n: { $sum: 1 } } },
  ]),

  /**
   * Hot-soup items finished in the week without going late. Only items that came
   * close to their limit have a row (the engine writes one at 75% of the time
   * limit), so this is "close calls finished in time", not every finished item.
   */
  soupInTime: (ids, from, to) => FollowUpDelay.aggregate([
    { $match: {
      _id: { $gte: oidAt(new Date(from).getTime() - SOUP_LOOKBACK_DAYS * DAY_MS) },
      'owner.user': { $in: ids },
      open: false,
      lateAt: null,
      resolvedAt: { $gte: from, $lt: to },
    } },
    { $group: { _id: '$owner.user', n: { $sum: 1 } } },
  ]),

  /** Tasks each person finished in the week (shared tasks count for each person). Never personal tasks. */
  tasksDone: (ids, from, to) => StaffTask.aggregate([
    { $match: { 'assignees.user': { $in: ids }, bucket: 'done', rank: { $gt: doneRank(to), $lte: doneRank(from) }, personal: { $ne: true } } },
    { $project: { assignees: '$assignees.user' } },
    { $unwind: '$assignees' },
    { $match: { assignees: { $in: ids } } },
    { $group: { _id: '$assignees', n: { $sum: 1 } } },
  ]),

  /**
   * Open tasks past their deadline right now. `nowKey` = 'YYYY-MM-DD HH:mm' (IST),
   * `todayKey` = 'YYYY-MM-DD': a task due today with no time is not late until tomorrow.
   */
  tasksOverdue: (ids, todayKey, nowKey) => StaffTask.aggregate([
    { $match: { 'assignees.user': { $in: ids }, bucket: 'open', rank: { $lt: nowKey, $ne: todayKey }, personal: { $ne: true } } },
    { $project: { assignees: '$assignees.user' } },
    { $unwind: '$assignees' },
    { $match: { assignees: { $in: ids } } },
    { $group: { _id: '$assignees', n: { $sum: 1 } } },
  ]),
};

export default roleScorecardRepository;
