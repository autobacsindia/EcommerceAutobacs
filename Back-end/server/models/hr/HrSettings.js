import mongoose from 'mongoose';
import { MONTH_DAY_BASES } from '../../config/hr.js';

/**
 * Company-wide HR settings: ONE document, key 'default' (same pattern as
 * models/TaskRulesConfig.js). Read through services/hr/settings.js, which fills
 * in these defaults when the document doesn't exist yet.
 *
 * Statutory rates are SETTINGS, not code, because the government changes them;
 * each payroll run snapshots what it used. Defaults are the published rates at
 * the time of writing and must be confirmed by the owner/CA before go-live.
 */
const PtSlabSchema = new mongoose.Schema({
  // Gross monthly wage from which this slab applies (paise), and the monthly PT.
  fromPaise: { type: Number, required: true, min: 0 },
  ptPaise: { type: Number, required: true, min: 0 },
}, { _id: false });

const HrSettingsSchema = new mongoose.Schema({
  key: { type: String, required: true, default: 'default' },

  // Attendance
  faceMatchThreshold: { type: Number, default: 0.6, min: 0, max: 1 },
  // Off (owner decision 2026-12-08): clock-in is one look at the camera, matched to the
  // enrolled face. On: the phone also asks for a head movement, which a photo cannot do.
  punchMovementCheck: { type: Boolean, default: false },
  gpsMaxAccuracyM: { type: Number, default: 100, min: 10, max: 1000 },
  offlineMaxHours: { type: Number, default: 24, min: 1, max: 168 },
  maxFaceAttempts: { type: Number, default: 3, min: 1, max: 10 },
  faceReviewPhotoDays: { type: Number, default: 30, min: 1, max: 90 },
  deviceChangeCooldownDays: { type: Number, default: 30, min: 0, max: 365 },
  autoCloseTime: { type: String, default: '23:59' }, // IST; closes open days at the shift end

  // Attendance policy (owner decisions 2026-11-26). Day-level rules (grace,
  // early grace, half day, absent-below, overtime-after) live on HrShift.
  // Every this-many late/early marks in a payroll month = ½ day LOP (0 = never).
  marksPerHalfDayLop: { type: Number, default: 3, min: 0, max: 31 },
  // Approved overtime is paid at this × the hourly rate (payroll reads it).
  overtimeMultiplier: { type: Number, default: 2, min: 1, max: 5 },
  // Punctuality bonus per month: full for ≤ fullMaxMarks, half for ≤ halfMaxMarks,
  // none above that or with any unapproved absence (payroll reads it).
  punctualityBonusPaise: { type: Number, default: 50000, min: 0 }, // ₹500
  punctualityFullMaxMarks: { type: Number, default: 2, min: 0, max: 62 },
  punctualityHalfMaxMarks: { type: Number, default: 4, min: 0, max: 62 },

  // Phone reminders (Autobacs Team app). "You haven't clocked in" ~15 min after
  // shift start + grace; "Forgot to clock out?" ~1 h after shift end. Working days only.
  clockInReminder: { type: Boolean, default: true },
  clockOutReminder: { type: Boolean, default: true },

  // Attendance alarms in the app (owner decisions 2026-12-06). The PHONE rings
  // (10 s+ alarm tone + vibration) and asks for a reason; the server stores the
  // reason (AttendanceReason) and tells the team head when nobody answers.
  //   alarmClockIn    not clocked in by shift start + grace ("I'm late" → arrival time)
  //   alarmClockOut   still clocked in at shift end ("overtime" → how long)
  //   alarmLeftArea   left the work-site circle while clocked in, not on a break
  //   alarmBreakOver  a break ran past breakMinutes
  alarmClockIn: { type: Boolean, default: true },
  alarmClockOut: { type: Boolean, default: true },
  alarmLeftArea: { type: Boolean, default: true },
  alarmBreakOver: { type: Boolean, default: true },
  // An unanswered alarm rings again every alarmRepeatMinutes, alarmRepeatTimes in all.
  alarmRepeatMinutes: { type: Number, default: 5, min: 1, max: 30 },
  alarmRepeatTimes: { type: Number, default: 3, min: 1, max: 10 },
  // Breaks: at most breaksPerDay a day (0 = no limit), each breakMinutes long.
  breaksPerDay: { type: Number, default: 2, min: 0, max: 6 },
  breakMinutes: { type: Number, default: 30, min: 5, max: 180 },

  // Leave approval chain: head then HR (headStep false = HR only).
  leaveHeadStep: { type: Boolean, default: true },
  // A comp-off credit (worked a weekly off / holiday) can be used for this many
  // days after the worked day; then the unused part lapses (nightly HR leave job).
  compOffExpiryDays: { type: Number, default: 60, min: 1, max: 365 },

  // "Leave early" requests (owner, 2026-12-31): how long before closing, and how many
  // a person may have in a month (0 = switched off). Rules in services/hr/leave/earlyLeave.js.
  earlyLeaveMaxMinutes: { type: Number, default: 120, min: 15, max: 240 },
  earlyLeavePerMonth: { type: Number, default: 2, min: 0, max: 31 },

  // Changes of the company's hours, by first day. Checked in services/hr/officeHours.js.
  officeHours: {
    type: [new mongoose.Schema({
      from: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
      start: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
      end: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
    }, { _id: false })],
    default: [],
  },

  // Payroll
  monthDayBasis: { type: String, enum: MONTH_DAY_BASES, default: 'calendar' },
  payday: { type: Number, default: 7, min: 1, max: 28 },
  // A month paid on another day than `payday` gives (services/hr/salaryDate.js). Dates only, never amounts.
  paydayOverrides: {
    type: [new mongoose.Schema({
      month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
      date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    }, { _id: false })],
    default: [],
  },
  pfEmployeeRate: { type: Number, default: 0.12, min: 0, max: 1 },
  pfEmployerRate: { type: Number, default: 0.12, min: 0, max: 1 },
  pfWageCeilingPaise: { type: Number, default: 1500000, min: 0 }, // ₹15,000
  esiEmployeeRate: { type: Number, default: 0.0075, min: 0, max: 1 },
  esiEmployerRate: { type: Number, default: 0.0325, min: 0, max: 1 },
  esiGrossThresholdPaise: { type: Number, default: 2100000, min: 0 }, // ₹21,000
  // State → PT slabs (ascending fromPaise). Empty until the owner confirms the state.
  ptSlabs: { type: Map, of: [PtSlabSchema], default: () => new Map() },
  // Include the approved Roav Points/incentive month on the payslip.
  includeIncentives: { type: Boolean, default: false },

  onboardingItems: {
    type: [new mongoose.Schema({
      key: { type: String, required: true, maxlength: 40 },
      label: { type: String, required: true, maxlength: 120 },
    }, { _id: false })],
    default: undefined, // undefined = config/hr.js DEFAULT_ONBOARDING_ITEMS
  },

  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rev: { type: Number, default: 0 },
}, { timestamps: true });

HrSettingsSchema.index({ key: 1 }, { name: 'hr_settings_key_unique', unique: true });

export default mongoose.models.HrSettings || mongoose.model('HrSettings', HrSettingsSchema);
