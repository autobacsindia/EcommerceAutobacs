/**
 * Autobacs does not track or pay overtime (owner decision 2026-12-29).
 *
 * RV Team versions already on staff phones still read these fields and still
 * call the old overtime routes, so they get "none" instead of missing values.
 * Old AttendanceDay rows keep their overtime fields in the database untouched;
 * nothing reads or writes them any more.
 */
export const DAY_NO_OVERTIME = Object.freeze({
  overtimeMinutes: 0, overtimeApprovedMinutes: 0, overtimeStatus: 'none',
});
export const MONTH_NO_OVERTIME = Object.freeze({
  overtimeApprovedMinutes: 0, otApprovedMinutes: 0, otPendingMinutes: 0,
});
export const OVERTIME_OFF_MESSAGE = 'Overtime is no longer used. Nothing was changed.';
