import mongoose from 'mongoose';
import { DATE_RE, ALARM_KINDS, ALARM_CHOICES } from '../../config/hr.js';

const { ObjectId } = mongoose.Schema.Types;

/**
 * Why someone did not clock in / clock out / stayed outside the work site —
 * the answer to an attendance alarm in the Autobacs Team app (owner decisions
 * 2026-12-06). One row per answer, never edited by HR: a record of what the
 * employee said, for HR and the team head. It does NOT change attendance or
 * pay (late marks, overtime approval and corrections keep their own rules).
 *
 *   clock_in   choice late (+ expectedAt) | not_coming | working_outside
 *   clock_out  choice overtime (+ overtimeMinutes) | forgot | left_early
 *   left_area  choice official_work | on_break | left_for_day | other
 *              A left_area row is created UNANSWERED (pending) the moment the
 *              phone notices the exit, so the team head can be told if nobody
 *              answers; the answer fills the same row (same clientId).
 *
 * Idempotent on (employee, clientId): the phone's retry or offline replay
 * finds the row. `team` is copied from the profile so a head's list rides an
 * index instead of a member lookup.
 */
const AttendanceReasonSchema = new mongoose.Schema({
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  team: { type: String, default: '', maxlength: 60 },
  clientId: { type: String, required: true, maxlength: 64 },
  date: { type: String, required: true, match: DATE_RE },
  kind: { type: String, enum: ALARM_KINDS, required: true },
  choice: { type: String, enum: [...ALARM_CHOICES, null], default: null },
  reason: { type: String, default: '', maxlength: 500 },
  // When it happened: the alarm, or the moment the phone left the work site.
  eventAt: { type: Date, required: true },
  answeredAt: { type: Date, default: null },
  // true until answered (only a left_area row is ever created unanswered).
  pending: { type: Boolean, default: false },
  expectedAt: { type: Date, default: null }, // late: when they will arrive
  overtimeMinutes: { type: Number, default: null, min: 1, max: 720 }, // overtime: how long
  headNotifiedAt: { type: Date, default: null },
}, { timestamps: true });

AttendanceReasonSchema.index({ employee: 1, clientId: 1 }, { name: 'hr_reason_idempotency', unique: true });
// The app's own day + the escalation cron's "did they answer today?".
AttendanceReasonSchema.index({ employee: 1, date: 1, createdAt: 1 }, { name: 'hr_reason_employee_date' });
// HR's list of a day (newest first, keyset) and a head's list of their team's day.
AttendanceReasonSchema.index({ date: 1, createdAt: -1, _id: -1 }, { name: 'hr_reason_date_created' });
AttendanceReasonSchema.index({ team: 1, date: 1, createdAt: -1, _id: -1 }, { name: 'hr_reason_team_date_created' });
// Unanswered left-area alarms the cron may escalate. Equality partial (never $ne).
AttendanceReasonSchema.index(
  { pending: 1, eventAt: 1 },
  { name: 'hr_reason_pending', partialFilterExpression: { pending: true } },
);

export default mongoose.models.AttendanceReason || mongoose.model('AttendanceReason', AttendanceReasonSchema);
