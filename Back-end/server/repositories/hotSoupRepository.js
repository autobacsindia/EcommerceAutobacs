/**
 * Reads for the hot-soup sources (services/hotSoup/sources.js): one keyset page
 * of OPEN items per source, `.lean()` and projected to the fields a step needs.
 * Every page is bounded by `limit`; the caller bounds the walk.
 *
 * Each walk is ascending on (field, _id) and runs on an index the collection
 * already has — named next to each reader. No new index is needed for the
 * feature pass (measured in the optimization pass).
 */
import mongoose from 'mongoose';
import StaffTask from '../models/StaffTask.js';
import MetaLead from '../models/MetaLead.js';
import Lead from '../models/Lead.js';
import SalesRep from '../models/SalesRep.js';
import SalesQuotation from '../models/SalesQuotation.js';
import PaymentRequest from '../models/PaymentRequest.js';
import BankTransfer from '../models/BankTransfer.js';
import OrderExtraCharge from '../models/OrderExtraCharge.js';
import ReturnRequest from '../models/ReturnRequest.js';
import LeaveRequest from '../models/hr/LeaveRequest.js';
import SupplierEnquiry from '../models/SupplierEnquiry.js';
import StaffProblem from '../models/StaffProblem.js';
import Order from '../models/Order.js';
import OrderInstallerRequest, { INSTALLER_STATUS } from '../models/OrderInstallerRequest.js';
import { CALL_STATUSES } from '../config/lifeCycle.js';
import { gstInvoiceWaitingQuery } from '../config/gstInvoice.js';
import { OPEN_LEAD_STATUSES, WEBSITE_LEAD } from '../config/leadConstants.js';

/** `{ [field]: value, _id }` → the filter for "strictly after it" on (field, _id) ascending. */
function after(field, cursor) {
  if (!cursor) return {};
  if (field === '_id') return { _id: { $gt: cursor.id } };
  return { $or: [{ [field]: { $gt: cursor.value } }, { [field]: cursor.value, _id: { $gt: cursor.id } }] };
}

function page(Model, filter, field, cursor, limit, select) {
  const sort = field === '_id' ? { _id: 1 } : { [field]: 1, _id: 1 };
  return Model.find({ ...filter, ...after(field, cursor) }).sort(sort).limit(limit).select(select).lean();
}

const sinceId = (since) => mongoose.Types.ObjectId.createFromTime(Math.floor(since.getTime() / 1000));

const hotSoupRepository = {
  /** Open, dated, shared tasks — `staff_task_due_sweep` (bucket open, dueOn string). */
  tasks: (cursor, limit) => page(StaffTask, { bucket: 'open', dueOn: { $type: 'string' } }, 'dueOn', cursor, limit,
    'number title dueOn dueTime assignee assignees team teams personal createdAt'),

  /** Meta leads someone is following up, with a deadline — `meta_lead_next_follow_up`. */
  metaLeads: (cursor, limit) => page(MetaLead, { nextFollowUpAt: { $type: 'date' }, followingUpBy: { $ne: null } }, 'nextFollowUpAt', cursor, limit,
    'name followingUpBy followingUpAt followUpStatusAt nextFollowUpAt'),

  /**
   * Open website leads created since `since` — `{ status, createdAt }`. WhatsApp-only
   * leads are not here: the WhatsApp chats screen (chat owner) is where they are worked.
   */
  leads: (cursor, limit, since) => page(Lead, { status: { $in: OPEN_LEAD_STATUSES }, createdAt: { $gte: since }, ...WEBSITE_LEAD }, 'createdAt', cursor, limit,
    'name status assignedRep assignedAt lastContactedAt nextFollowUpAt createdAt'),

  /** The login behind each sales rep (a rep without one has `user: null`). */
  repUsers: async (repIds) => (repIds.length
    ? SalesRep.find({ _id: { $in: repIds } }).select('user name').lean()
    : []),

  /** Open quotations created since `since` — `quotation_status_recent` { status, _id }. */
  quotations: (cursor, limit, since) => page(SalesQuotation, { status: 'open', _id: { $gte: sinceId(since) } }, '_id', cursor, limit,
    'number customer.name salesUser discountApproval.status discountApproval.requestedAt hold validUntil createdAt'),

  /** Payments / expenses waiting on Accounts or the admin — `payment_request_status`. */
  paymentRequests: (cursor, limit) => page(PaymentRequest, { status: { $in: ['submitted', 'on_hold', 'approved'] } }, 'createdAt', cursor, limit,
    'number kind status team requestedBy amount createdAt approvedAt editedAt'),

  /** Transfers Accounts has not confirmed — `bank_transfer_status_recent`. */
  bankTransfers: (cursor, limit) => page(BankTransfer, { status: 'pending' }, 'createdAt', cursor, limit,
    'orderNumber amount reference recordedBy createdAt'),

  /** Extra charges waiting on Accounts or on the customer — `extra_charge_status_recent`. */
  extraCharges: (cursor, limit) => page(OrderExtraCharge, { status: { $in: ['awaiting_accounts', 'approved'] } }, 'createdAt', cursor, limit,
    'orderNumber sequence amount status salesUser requestedBy createdAt decidedAt'),

  /**
   * Dispatched orders Accounts has not uploaded the GST invoice for, placed since
   * `since` — `{ status, createdAt }`.
   */
  gstInvoices: (cursor, limit, since) => page(Order, gstInvoiceWaitingQuery(since), 'createdAt', cursor, limit,
    'status createdAt shipments.shippedAt fulfillmentMetrics.shippedAt statusHistory.status statusHistory.timestamp'),

  /**
   * Orders marked "customer needs an installer" with something still to do: an installer
   * to find, or (the installer journey) any step until the vehicle is back.
   * Walked on _id; the collection holds only marked orders, so it is small.
   */
  orderInstallers: (cursor, limit) => page(OrderInstallerRequest, { $or: [
    { status: { $in: [INSTALLER_STATUS.NEEDED, INSTALLER_STATUS.FOUND] } },
    { status: INSTALLER_STATUS.DONE, 'journey.fitted': { $type: 'object' }, 'journey.handover': null },
  ] }, '_id', cursor, limit, `status neededAt lifeCycle installer.name installer.place installer.workshop installer.address history.at history.action journey.rounds.at ${
    ['customer', 'ask', 'agreed', 'before', 'release', 'arrived', 'after', 'problem', 'fitted', 'handover'].map((k) => `journey.${k}`).join(' ')}`),

  /** The orders behind them: only what decides whether Operations has the order. */
  installerOrders: (ids) => (ids.length
    ? Order.find({ _id: { $in: ids } }).select('orderNumber status paymentStatus paidAt salesUser workflow.enteredAt shipments.shippedAt shipments.deliveredAt fulfillmentMetrics.shippedAt fulfillmentMetrics.deliveredAt').limit(ids.length).lean()
    : []),

  /** Orders in the life cycle (placed since `since`) that are still being worked on — `{ status, createdAt }`. */
  lifeCycleOrders: (cursor, limit, since) => page(Order, { status: { $in: CALL_STATUSES }, createdAt: { $gte: since }, source: { $ne: 'woocommerce' } }, 'createdAt', cursor, limit,
    'orderNumber createdAt source status paymentStatus paidAt salesUser workflow.enteredAt'),

  /** The orders behind life-cycle records whose customer is still to be asked how it went. */
  feedbackOrders: (ids) => (ids.length
    ? Order.find({ _id: { $in: ids } }).select('orderNumber createdAt source status paymentStatus paidAt salesUser workflow.enteredAt shipments.deliveredAt fulfillmentMetrics.deliveredAt').limit(ids.length).lean()
    : []),

  /** Returns still moving — `{ status, createdAt }`. */
  returns: (cursor, limit) => page(ReturnRequest, { status: { $in: ['pending', 'approved', 'courier_booked', 'received'] } }, 'createdAt', cursor, limit,
    'status order createdAt timeline.status timeline.timestamp inspection.at inspection.supplierCheck.passed destination.kind pickup.mode refund.status'),

  /**
   * Returns with a supplier claim still waiting on the supplier (answer, agreement or
   * the promised money/replacement), whatever the customer side's status — the
   * customer refund never waits for the supplier, so the return may be long closed.
   * Filter rides `supplier_claim_status`; walked on _id (the matched set is the few
   * claims still open, so the sort is small and bounded by `limit`).
   */
  supplierReturns: (cursor, limit) => page(ReturnRequest, { 'supplierClaims.status': { $in: ['open', 'accepted', 'promised'] } }, '_id', cursor, limit,
    'order createdAt supplierClaims._id supplierClaims.status supplierClaims.supplierName supplierClaims.openedAt supplierClaims.answer.at supplierClaims.settlement.promisedAt'),

  /** Leave waiting on a head, HR or management — `hr_leave_status_created`. */
  leaves: (cursor, limit) => page(LeaveRequest, { status: { $in: ['pending_head', 'pending_hr'] } }, 'createdAt', cursor, limit,
    'number status approver needsManagement decisions.at createdAt'),

  /** Enquiries not closed — `supplier_enquiry_status_newest`. */
  enquiries: (cursor, limit) => page(SupplierEnquiry, { status: { $in: ['sent', 'replied'] } }, 'createdAt', cursor, limit,
    'ref status createdBy createdByName createdAt suppliers.repliedAt'),

  /** Problems not solved — `staff_problem_status` { status, _id }. */
  problems: (cursor, limit) => page(StaffProblem, { status: { $in: ['open', 'trying'] } }, '_id', cursor, limit,
    'title by team status createdAt reopenedAt'),
};

export default hotSoupRepository;
