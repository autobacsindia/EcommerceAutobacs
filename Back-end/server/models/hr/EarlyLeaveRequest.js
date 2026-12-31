import mongoose from 'mongoose';
import { LEAVE_STATUSES, DATE_RE, HHMM_RE } from '../../config/hr.js';

const { ObjectId } = mongoose.Schema.Types;

/**
 * "Leave early": permission to go home an hour or two before the shift ends on
 * one day. Approved, that day carries no early mark if the person clocks out at
 * `leaveAt` or later. It is deliberately NOT an on-duty request: on-duty makes a
 * day present, this changes nothing except the early mark.
 *
 * One approval: the team head, or HR when there is no head (HR may answer any).
 * `minutesEarly` is the server's figure when it was asked. `rev` guards decisions (CAS).
 */
const DecisionSchema = new mongoose.Schema({
  step: { type: String, enum: ['head', 'hr'], required: true },
  decision: { type: String, enum: ['approved', 'rejected'], required: true },
  by: { type: ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '', maxlength: 120 },
  at: { type: Date, required: true },
  note: { type: String, default: '', maxlength: 500 },
}, { _id: false });

const EarlyLeaveRequestSchema = new mongoose.Schema({
  number: { type: String, required: true }, // EL-0001 … ('early_leave_request' counter)
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  date: { type: String, required: true, match: DATE_RE },
  leaveAt: { type: String, required: true, match: HHMM_RE }, // IST
  minutesEarly: { type: Number, required: true, min: 1 },
  reason: { type: String, required: true, maxlength: 500 },
  clientRequestId: { type: String, required: true, maxlength: 64 },
  status: { type: String, enum: LEAVE_STATUSES, required: true },
  approver: { type: ObjectId, ref: 'User', default: null }, // team head while pending_head
  decisions: { type: [DecisionSchema], default: [] },
  requestedBy: { type: ObjectId, ref: 'User', required: true },
  cancelledAt: { type: Date, default: null },
  rev: { type: Number, default: 0 },
}, { timestamps: true });

EarlyLeaveRequestSchema.index({ employee: 1, clientRequestId: 1 }, { name: 'hr_el_idempotency', unique: true });
EarlyLeaveRequestSchema.index({ employee: 1, date: 1 }, { name: 'hr_el_employee_date' });
EarlyLeaveRequestSchema.index({ employee: 1, createdAt: -1, _id: -1 }, { name: 'hr_el_employee_created' });
EarlyLeaveRequestSchema.index({ status: 1, createdAt: -1, _id: -1 }, { name: 'hr_el_status_created' });

export default mongoose.models.EarlyLeaveRequest || mongoose.model('EarlyLeaveRequest', EarlyLeaveRequestSchema);
