/**
 * Read-only counts for the Approvals tab (services/approvalsHubService.js).
 *
 * Each queue's "waiting" filter is owned by its service; this only runs it: one
 * capped count and the oldest row's id. Kept in one place so the hub never loads
 * documents, only numbers.
 */
import Order from '../models/Order.js';
import PaymentRequest from '../models/PaymentRequest.js';
import BankTransfer from '../models/BankTransfer.js';
import SalesQuotation from '../models/SalesQuotation.js';
import OrderExtraCharge from '../models/OrderExtraCharge.js';
import SupplierLedgerEntry from '../models/SupplierLedgerEntry.js';
import ReturnRequest from '../models/ReturnRequest.js';
import GoogleReviewSubmission from '../models/GoogleReviewSubmission.js';
import OrderClaim from '../models/OrderClaim.js';
import Reel from '../models/Reel.js';
import Affiliate from '../models/Affiliate.js';
import StaffTask from '../models/StaffTask.js';
import LeaveRequest from '../models/hr/LeaveRequest.js';
import AttendanceDay from '../models/hr/AttendanceDay.js';
import AttendanceCorrection from '../models/hr/AttendanceCorrection.js';
import AttendancePunch from '../models/hr/AttendancePunch.js';
import EmployeeProfile from '../models/hr/EmployeeProfile.js';

const MODELS = Object.freeze({
  order: Order,
  paymentRequest: PaymentRequest,
  bankTransfer: BankTransfer,
  salesQuotation: SalesQuotation,
  orderExtraCharge: OrderExtraCharge,
  supplierLedgerEntry: SupplierLedgerEntry,
  returnRequest: ReturnRequest,
  googleReviewSubmission: GoogleReviewSubmission,
  orderClaim: OrderClaim,
  reel: Reel,
  affiliate: Affiliate,
  staffTask: StaffTask,
  leaveRequest: LeaveRequest,
  attendanceDay: AttendanceDay,
  attendanceCorrection: AttendanceCorrection,
  attendancePunch: AttendancePunch,
});

export const COLLECTIONS = Object.freeze(Object.keys(MODELS));

const modelOf = (name) => {
  const model = MODELS[name];
  if (!model) throw new Error(`approvalsHubRepository: unknown collection "${name}"`);
  return model;
};

/** How many rows match, counting at most `cap + 1` (so "more than cap" is known without a scan). */
export const countUpTo = (name, filter, cap) => modelOf(name).countDocuments(filter).limit(cap + 1);

/** The oldest matching row's id (ObjectId order = creation order), or null. */
export const oldestId = async (name, filter) => {
  const doc = await modelOf(name).findOne(filter).sort({ _id: 1 }).select('_id').lean();
  return doc?._id ?? null;
};

/** The HR records of one team's members (id + login), bounded. */
export const teamEmployees = (team, limit) =>
  EmployeeProfile.find({ team }).select('_id user').limit(limit).lean();

export default { COLLECTIONS, countUpTo, oldestId, teamEmployees };
