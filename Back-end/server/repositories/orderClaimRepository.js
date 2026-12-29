/**
 * Data access for order claims (services/orderClaimService.js): the claims, and the
 * bounded, projected order lookups that match a claim to a real order.
 */
import mongoose from 'mongoose';
import OrderClaim from '../models/OrderClaim.js';
import Order from '../models/Order.js';
import User from '../models/User.js';

const ORDER_CARD = 'wpId createdAt listDate paidAt totalAmount status paymentStatus source items.name items.quantity '
  + 'shippingAddress.fullName shippingAddress.phone shippingAddress.city shippingAddress.state salesUser salesRep';
const PEOPLE = [{ path: 'salesUser', select: 'name' }, { path: 'salesRep', select: 'name' }];
const MAX_TIME_MS = 5000;

// ── Claims ───────────────────────────────────────────────────────────────────

export const create = (doc) => OrderClaim.create(doc);
export const findById = (id, session = null) => OrderClaim.findById(id).session(session).lean();
export const page = (filter, limit) => OrderClaim.find(filter).sort({ _id: -1 }).limit(limit).lean();
export const countWaiting = (reviewerId) => OrderClaim.countDocuments({ status: 'waiting', submittedBy: { $ne: reviewerId } });
export const waitingFor = (userId, orderId) => OrderClaim.exists({ submittedBy: userId, order: orderId, status: 'waiting' });
/** Compare-and-set: only a waiting claim is ever decided. */
export const decide = (id, set, session = null) => OrderClaim.findOneAndUpdate(
  { _id: id, status: 'waiting' }, { $set: set }, { new: true, session, lean: true },
);
/** Live claims on these orders (to show two people claiming one order). */
export const liveOnOrders = (orderIds, limit = 200) => OrderClaim.find({ order: { $in: orderIds }, status: { $ne: 'rejected' } })
  .select('order submittedBy submittedByName status').limit(limit).lean();

// ── Orders ───────────────────────────────────────────────────────────────────

export const ordersByIds = (ids) => Order.find({ _id: { $in: ids } }).select(ORDER_CARD).populate(PEOPLE).lean();
export const orderIdByWpId = (wpId) => Order.find({ wpId }).select('_id').limit(2).lean();

/**
 * Orders whose id ends in these 8 characters (the number every screen and email shows).
 * A suffix cannot use an index range, so this reads ids only (a covered `_id` scan, no
 * documents) and gives up after 5 seconds.
 */
export const orderIdsByTail = (tail, limit = 5) => Order.aggregate([
  { $sort: { _id: -1 } },
  { $project: { _id: 1 } },
  { $match: { $expr: { $eq: [{ $substrBytes: [{ $toString: '$_id' }, 16, 8] }, tail] } } },
  { $limit: limit },
]).option({ maxTimeMS: MAX_TIME_MS });

/** The newest orders delivered to this 10-digit phone (index order_shipping_phone). */
export const orderIdsByPhone = (ten, limit = 5) => Order.find({
  'shippingAddress.phone': { $in: [ten, `+91${ten}`, `91${ten}`, `0${ten}`, `+91 ${ten}`] },
}).sort({ createdAt: -1 }).limit(limit).select('_id').maxTimeMS(MAX_TIME_MS).lean();

export const sellerById = (id) => User.findById(id).select('name role staff').lean();
export const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v ?? '')) && mongoose.isValidObjectId(String(v));
