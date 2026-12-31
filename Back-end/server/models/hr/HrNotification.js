import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * One phone notification to one employee, keyed by the EVENT (e.g.
 * `leave:<requestId>:approved`). The unique `key` is the idempotency guard: a
 * retried decision, a replayed job or a second cron run finds the row and sends
 * nothing. `sentTo` lists tokens Expo already accepted, so a job retry after a
 * partial failure only sends to the rest.
 *
 * Low volume (a few per employee per month); no TTL — a clean-up, if ever
 * needed, is a cron, never a TTL (CLAUDE.md index rules).
 */
const HrNotificationSchema = new mongoose.Schema({
  key: { type: String, required: true, maxlength: 200 },
  employee: { type: ObjectId, ref: 'EmployeeProfile', required: true },
  type: { type: String, required: true, enum: ['leave_decided', 'on_duty_decided', 'early_leave_decided', 'approval_waiting', 'overtime_decided', 'payslip_ready', 'missed_punch', 'clock_in_reminder', 'clock_out_reminder', 'task_assigned', 'task_mentioned', 'attendance_reason', 'correction_decided', 'punch_rejected', 'attendance_unanswered', 'announcement', 'calendar', 'calendar_reminder'] },
  title: { type: String, required: true, maxlength: 120 },
  body: { type: String, required: true, maxlength: 300 },
  // Where the app opens on tap: a route inside the app, never a URL.
  path: { type: String, default: '/', maxlength: 100 },
  status: { type: String, enum: ['queued', 'sent', 'no_device', 'failed'], default: 'queued' },
  sentTo: { type: [String], default: [] },
  sentAt: { type: Date, default: null },
  error: { type: String, default: '', maxlength: 300 },
  // When the employee saw it in the app's notification list (null = unread).
  // Rows from before read-tracking have no field; the inbox only counts rows
  // from the last UNREAD_WINDOW_DAYS as unread (services/hr/notify/inbox.js).
  readAt: { type: Date, default: null },
}, { timestamps: true });

HrNotificationSchema.index({ key: 1 }, { name: 'hr_notify_key', unique: true });
HrNotificationSchema.index({ employee: 1, createdAt: -1, _id: -1 }, { name: 'hr_notify_employee_created' });

export default mongoose.models.HrNotification || mongoose.model('HrNotification', HrNotificationSchema);
