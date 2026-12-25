import mongoose from 'mongoose';
import { LEAVE_STATUSES, DATE_RE, ON_DUTY_SESSIONS, AWAY_KINDS } from '../../config/hr.js';

const { ObjectId } = mongoose.Schema.Types;

/**
 * On-duty request: the employee works AWAY from the office (customer site,
 * supplier, installation) for a day or part of one, so they cannot clock in at
 * the geo-fenced site. Same approval path as leave (team head → HR), but an
 * approved on-duty day counts as PRESENT: no leave balance, no late/early mark.
 *
 * `kind: 'work_from_home'` is the same request for a day worked at home, decided by HR
 * alone. It never counts as present by itself: it only lets that day's clock-in/out
 * be made away from the work site (config/hr.js AWAY_KINDS). Rows without a kind are on-duty.
 *
 * `days` is the SERVER's snapshot of the working days covered (weekly offs and
 * site holidays left out), taken at apply time. Attendance reads approved rows
 * through services/hr/leave onDutyDaysInRange(). `rev` guards decisions (CAS).
 */
const DecisionSchema = new mongoose.Schema({
  step: { type: String, enum: ['head', 'hr'], required: true },
  decision: { type: String, enum: ['approved', 'rejected'], required: true },
  by: { type: ObjectId, ref: 'User', required: true },
  byName: { type: String, default: '', maxlength: 120 },
  at: { type: Date, required: true },
  note: { type: String, default: '', maxlength: 500 },
}, { _id: false });

const OnDutyRequestSchema = new mongoose.Schema({
  kind: { type: String, enum: AWAY_KINDS, default: 'on_duty' },
  // OD-0001 … ('on_duty_request' counter) or WFH-0001 … ('work_from_home_request').
  number: { type: String, required: true },
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  from: { type: String, required: true, match: DATE_RE },
  to: { type: String, required: true, match: DATE_RE },
  // A half day is only for a single date (from === to).
  session: { type: String, enum: ON_DUTY_SESSIONS, required: true },
  days: {
    type: [new mongoose.Schema({
      date: { type: String, required: true, match: DATE_RE },
      session: { type: String, enum: ON_DUTY_SESSIONS, required: true },
    }, { _id: false })],
    default: [],
  },
  place: { type: String, default: '', maxlength: 200 }, // where: "Customer site, Kakkanad"
  reason: { type: String, required: true, maxlength: 1000 },
  clientRequestId: { type: String, required: true, maxlength: 64 },
  status: { type: String, enum: LEAVE_STATUSES, required: true },
  approver: { type: ObjectId, ref: 'User', default: null }, // team head while pending_head
  decisions: { type: [DecisionSchema], default: [] },
  requestedBy: { type: ObjectId, ref: 'User', required: true },
  cancelledAt: { type: Date, default: null },
  rev: { type: Number, default: 0 },
}, { timestamps: true });

OnDutyRequestSchema.index({ number: 1 }, { name: 'hr_od_number_unique', unique: true });
OnDutyRequestSchema.index({ employee: 1, clientRequestId: 1 }, { name: 'hr_od_idempotency', unique: true });
OnDutyRequestSchema.index({ employee: 1, createdAt: -1, _id: -1 }, { name: 'hr_od_employee_created' });
OnDutyRequestSchema.index({ status: 1, createdAt: -1, _id: -1 }, { name: 'hr_od_status_created' });
OnDutyRequestSchema.index({ approver: 1, status: 1, createdAt: -1, _id: -1 }, { name: 'hr_od_approver_status_created' });
// Overlap check / approved-in-range (same shape as hr_leave_employee_to_from).
OnDutyRequestSchema.index({ employee: 1, to: 1, from: 1 }, { name: 'hr_od_employee_to_from' });

export default mongoose.models.OnDutyRequest || mongoose.model('OnDutyRequest', OnDutyRequestSchema);
