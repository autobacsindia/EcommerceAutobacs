/**
 * HR system constants (docs/ADR-hr-system.md). One list per concept, shared by the
 * models (enums), the services (rules) and the tests, so a value can't drift
 * between the schema and the code that writes it.
 *
 * Conventions used across every HR collection:
 *   - Money is integer PAISE (`…Paise`). Never floats, never rupees.
 *   - Calendar days are IST strings 'YYYY-MM-DD'; payroll months are 'YYYY-MM'.
 *   - Leave is counted in HALF-DAYS (integer), so ½-day leave needs no floats.
 *   - Instants (`at`, `createdAt`) are real Dates (UTC).
 */

export const EMPLOYEE_STATUSES = Object.freeze(['onboarding', 'active', 'notice', 'exited']);
export const EMPLOYMENT_TYPES = Object.freeze(['full_time', 'part_time', 'intern', 'contract']);
export const BLOOD_GROUPS = Object.freeze(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);
export const MARITAL_STATUSES = Object.freeze(['single', 'married', 'divorced', 'widowed']);
export const TAX_REGIMES = Object.freeze(['new', 'old']);

export const EMPLOYEE_DOCUMENT_KINDS = Object.freeze([
  'offer_letter', 'appointment_letter', 'pan', 'aadhaar', 'bank_proof', 'photo',
  'resume', 'education', 'experience', 'relieving_letter', 'medical_certificate', 'other',
]);

/** Default onboarding checklist; HrSettings may override the list. */
export const DEFAULT_ONBOARDING_ITEMS = Object.freeze([
  Object.freeze({ key: 'offer_signed', label: 'Offer letter signed' }),
  Object.freeze({ key: 'pan', label: 'PAN uploaded' }),
  Object.freeze({ key: 'bank', label: 'Bank / UPI details added' }),
  Object.freeze({ key: 'face', label: 'Face enrolled in the app' }),
  Object.freeze({ key: 'login', label: 'Login created' }),
  Object.freeze({ key: 'welcome', label: 'Welcome call done' }),
]);

// ── Attendance ───────────────────────────────────────────────────────────────
export const PUNCH_TYPES = Object.freeze(['in', 'out', 'break_start', 'break_end']);
export const PUNCH_STATUSES = Object.freeze(['accepted', 'pending_review', 'rejected']);
// What a break is for (the app asks on "Start break"). Labels only; the limit is HrSettings.breaksPerDay.
export const BREAK_KINDS = Object.freeze(['lunch', 'tea', 'other']);
// Attendance alarms (app) and the answers they ask for — models/hr/AttendanceReason.js.
export const ALARM_KINDS = Object.freeze(['clock_in', 'clock_out', 'left_area']);
export const ALARM_CHOICES_BY_KIND = Object.freeze({
  clock_in: Object.freeze(['late', 'not_coming', 'working_outside']),
  clock_out: Object.freeze(['overtime', 'forgot', 'left_early']),
  left_area: Object.freeze(['official_work', 'on_break', 'left_for_day', 'other']),
});
export const ALARM_CHOICES = Object.freeze([...new Set(Object.values(ALARM_CHOICES_BY_KIND).flat())]);
export const PUNCH_SOURCES = Object.freeze(['app', 'hr_manual', 'correction', 'auto_close', 'jibble_import']);
export const GEO_VERDICTS = Object.freeze(['inside', 'anywhere_allowed', 'outside', 'mocked', 'low_accuracy', 'none']);
export const FACE_VERDICTS = Object.freeze(['match', 'no_match', 'liveness_failed', 'not_enrolled', 'skipped']);
export const DAY_STATUSES = Object.freeze([
  'present', 'half_day', 'absent', 'leave', 'half_leave', 'holiday', 'weekly_off', 'holiday_worked',
]);
export const CORRECTION_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'cancelled']);
export const FACE_PROFILE_STATUSES = Object.freeze(['enrolled', 'reenrol_allowed', 'withdrawn', 'deleted']);

/** Site radius bounds (metres). Under 50 m GPS noise alone fails honest punches. */
export const SITE_RADIUS_MIN_M = 50;
export const SITE_RADIUS_MAX_M = 2000;

// ── Leave ────────────────────────────────────────────────────────────────────
export const LEAVE_STATUSES = Object.freeze(['pending_head', 'pending_hr', 'approved', 'rejected', 'cancelled']);
/** Which part of a day an on-duty request covers (models/hr/OnDutyRequest.js). */
export const ON_DUTY_SESSIONS = Object.freeze(['full', 'first_half', 'second_half']);
/**
 * What the request is for. Same form and overlap rules; different effect:
 *   on_duty        — customer site / supplier: approved = PRESENT without punches.
 *   work_from_home — HR alone approves; may then clock in and out from home that day. The
 *                    punches still decide present / late / half day, as at the office.
 */
export const AWAY_KINDS = Object.freeze(['on_duty', 'work_from_home']);
/** What a day on the holiday list is: the office closed, or everyone working from home. */
export const HOLIDAY_KINDS = Object.freeze(['holiday', 'work_from_home']);
export const LEAVE_LEDGER_REASONS = Object.freeze([
  'grant', 'use', 'restore', 'adjust', 'carry_forward', 'lapse', 'encash', 'opening_balance',
]);
// comp_off: no quota — credits are earned by working a weekly off / holiday
// (services/hr/leave/compOff.js) and each credit expires on its own clock.
export const LEAVE_ACCRUALS = Object.freeze(['yearly_upfront', 'monthly', 'comp_off']);
// Where a comp-off credit came from: the attendance of the worked day, or HR by hand.
export const COMP_OFF_SOURCES = Object.freeze(['attendance', 'manual']);

// ── Payroll ──────────────────────────────────────────────────────────────────
export const PAYROLL_RUN_STATUSES = Object.freeze(['draft', 'locked', 'approved']);
export const PAYROLL_HISTORY_ACTIONS = Object.freeze(['prepared', 'recomputed', 'locked', 'unlocked', 'approved', 'reopened', 'payouts_created']);
export const PAYSLIP_KINDS = Object.freeze(['monthly', 'final_settlement']);
export const SALARY_COMPONENT_KINDS = Object.freeze(['earning', 'deduction']);
export const PAYROLL_ADJUSTMENT_KINDS = Object.freeze([
  'bonus', 'arrears', 'other_earning', 'advance_recovery', 'other_deduction', 'leave_encashment',
]);
export const MONTH_DAY_BASES = Object.freeze(['calendar', 'fixed_30']);

// ── Exit ─────────────────────────────────────────────────────────────────────
export const EXIT_STATUSES = Object.freeze(['requested', 'accepted', 'settled', 'withdrawn']);
export const EXIT_TYPES = Object.freeze(['resignation', 'termination', 'contract_end', 'absconding']);

/** IST calendar date / month shapes. */
export const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// HR announcements (services/hr/announcements.js): who a notice is aimed at.
// "Departments" here are the staff teams (config/staff.js).
export const ANNOUNCEMENT_AUDIENCES = Object.freeze(['all', 'teams', 'people']);
export const ANNOUNCEMENT_STATUSES = Object.freeze(['published', 'archived']);
