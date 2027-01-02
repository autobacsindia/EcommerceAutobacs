/**
 * Shapes of the HR API (/api/v1/hr), typed from docs/ADR-hr-system.md §4 and
 * the attendance / leave branches' route handlers. Dates are IST 'YYYY-MM-DD',
 * months 'YYYY-MM', instants ISO strings. Money is integer paise; leave is
 * integer half-days. The app never computes money or balances itself — it only
 * formats what the server sent.
 */

// ── foundation ───────────────────────────────────────────────────────────────

export type Employee = {
  id: string;
  employeeCode: string;
  status: 'onboarding' | 'active' | 'notice' | 'exited' | string;
  name: string;
  designation: string;
  team: string;
  joinDate: string | null;
  // Profile details (GET /hr/me, services/hr/employeeService.js shapeEmployee).
  // Optional: the demo data and older servers may leave them out.
  workEmail?: string;
  phone?: string;
  employmentType?: string;
  dob?: string | null;
  address?: string;
  emergencyContact?: { name: string; relation: string; phone: string };
  panLast4?: string;
  uan?: string;
  bank?: { holderName: string; accountLast4: string; ifsc: string; hasUpi: boolean };
  // HR view of someone else (GET /hr/employees/:id). Masked numbers are last 4 only.
  aadhaarLast4?: string;
  esicNumber?: string;
  exitDate?: string | null;
  manualAttendance?: boolean;
  anywhereAllowed?: boolean;
  onboarding?: { key: string; label: string; done: boolean; doneAt: string | null }[];
  /** Version for a change: sent back, so two people cannot overwrite each other. */
  rev?: number;
  /** The linked staff login's id (null = not linked). */
  user?: string | null;
  manager?: string | null;
  /** Empty when there is no manager, or that login is gone. */
  managerName?: string;
  confirmationDate?: string | null;
  shift?: string | null;
  /** Shift changes still to come. Older servers omit it, as the two below. */
  shiftChanges?: { from: string; shift: string | null }[];
  /** False: an Admin who need not clock in. */
  clockNeeded?: boolean;
  /** Times away: left, then came back to the same record. */
  gaps?: { from: string; to: string }[];
  workSites?: string[];
  personalEmail?: string;
  altPhone?: string;
  gender?: string;
  bloodGroup?: string;
  maritalStatus?: string;
  guardianName?: string;
  permanentAddress?: string;
  education?: string;
  experience?: string;
  taxRegime?: 'new' | 'old';
};

/** One row of GET /hr/employees (HR/admin; keyset by name). */
export type StaffRow = {
  id: string;
  employeeCode: string;
  status: string;
  name: string;
  designation: string;
  team: string;
  joinDate: string | null;
  phone: string;
};

/** One row of GET /hr/employees/:id/payslips. HR also sees unreleased drafts. */
export type StaffPayslipRow = PayslipSummary & { released: boolean };

/** GET /hr/me/app — what this login may do. Only decides what the app SHOWS. */
export type AppCapabilities = {
  canApprove: { leave: boolean; fixDay: boolean };
  /** Today dashboard (GET /hr/team/today). Missing on older servers = no. */
  canSeeToday?: boolean;
  isHr: boolean;
  isHead: boolean;
  /** Missing on older servers = no. */
  isAdmin?: boolean;
};

/** GET /hr/team/calendar — approved leave + holidays. Never the leave reason. */
export type TeamLeaveDay = {
  employeeId: string;
  name: string;
  team: string;
  date: string;
  half: boolean;
  leaveType: string;
  me: boolean;
};
export type TeamCalendar = {
  from: string;
  to: string;
  scope: 'hr' | 'head' | 'manager' | 'employee';
  teamSize: number;
  truncated: boolean;
  holidays: { date: string; name: string; allSites: boolean }[];
  leave: TeamLeaveDay[];
};

export type TodayGroup = 'present' | 'late' | 'on_leave' | 'not_in' | 'clocked_out' | 'off';
/** GET /hr/team/today — counts over everyone this login may see. */
export type TodaySummary = {
  date: string;
  total: number;
  truncated: boolean;
  counts: Record<TodayGroup, number>;
};
export type TodayPerson = {
  id: string;
  name: string;
  employeeCode: string;
  team: string;
  designation: string;
  status: TodayGroup;
  off: 'weekly_off' | 'holiday' | 'no_clock' | null;
  late: boolean;
  lateMinutes: number;
  firstIn: string | null;
  /** Clocked in on an approved home day. Older servers omit it. */
  workFromHome?: boolean;
  shift: { start: string; end: string };
};

export type PushRegistration = { deviceId: string; token: string; platform: 'ios' | 'android' };

/** One row of GET /hr/me/notifications — every phone notification, sent or not. */
export type AppNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  /** Where a tap goes; checked against src/push/routes.ts before use. */
  path: string;
  /** The exact record, when there is one (older servers omit it). Used before `path`. */
  openPath?: string | null;
  createdAt: string;
  read: boolean;
};
export type NotificationPage = { items: AppNotification[]; nextCursor: string | null; unread: number };

/** One HR notice from GET /hr/me/announcements — the server only returns posts aimed at me. */
export type Announcement = {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  publishedAt: string;
  editedAt: string | null;
  attachment: { fileName: string; mimeType: string; sizeBytes: number } | null;
  seen: boolean;
};
/** Pinned first, then newest (keyset cursor); `unread` is for the dot. */
export type AnnouncementPage = { items: Announcement[]; nextCursor: string | null; unread: number };

/** POST /auth/login → the staff login (email or company username). */
export type LoginUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  username: string | null;
};

export type LoginResult = {
  user: LoginUser;
  /**
   * Present only if the server hands the app a Bearer pair. Today /auth/login
   * sets httpOnly cookies instead (the native cookie jar keeps them); see
   * api/client.ts "Auth".
   */
  accessToken?: string;
  refreshToken?: string;
};

// ── attendance ───────────────────────────────────────────────────────────────

export type PunchType = 'in' | 'out' | 'break_start' | 'break_end';
export type PunchState = 'none' | 'in' | 'break' | 'out';
export type GeoVerdict = 'inside' | 'anywhere_allowed' | 'outside' | 'mocked' | 'low_accuracy' | 'none';

export type Punch = {
  id: string;
  clientPunchId: string;
  type: PunchType;
  at: string;
  date: string;
  source: string;
  offline: boolean;
  status: 'accepted' | 'pending_review' | 'rejected';
  site: string | null;
  geo: { verdict: GeoVerdict; distanceM: number | null; accuracyM: number | null };
  face: { verdict: string; score: number | null; livenessPassed: boolean };
  reviewNote: string;
  /** break_start only: what the break was for (older servers omit it). */
  breakKind?: BreakKind | null;
};

export type BreakKind = 'lunch' | 'tea' | 'other';

export type DayStatus =
  | 'present'
  | 'half_day'
  | 'absent'
  | 'leave'
  | 'half_leave'
  | 'holiday'
  | 'holiday_worked'
  | 'weekly_off'
  | 'in_progress'
  | string;

export type AttendanceDay = {
  date: string;
  status: DayStatus;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  isLate: boolean;
  earlyMinutes?: number;
  isEarly?: boolean;
  /** The server's mark: late/early on a `present` day only (a half day is not marked). */
  lateMark?: boolean;
  earlyMark?: boolean;
  /** Left early with an approved request, so there is no mark. */
  earlyAllowed?: boolean;
  autoClosed: boolean;
  needsReview: boolean;
  /** Approved on-duty (work away from the office) on this day: counts as present. */
  onDuty?: OnDutySession | null;
  /** Approved work from home on this day: a label only, the punches still decide the day. */
  workFromHome?: OnDutySession | null;
  /** Before the joining date or after the last day: not counted (older servers omit it). */
  outsideEmployment?: boolean;
  /** Clocking in was not needed: a working day counts as present (older servers omit it). */
  noClock?: boolean;
};

export type DayPlace = { kind: 'site' | 'home' | 'away' | 'outside' | 'hr' | 'correction' | 'auto' | 'unknown' | string; name: string };
export type DayPunch = { id: string; type: PunchType; at: string; status: string; offline: boolean; breakKind: string | null; place: DayPlace };
export type RequestDecision = { step: string; decision: string; byName: string; at: string; note: string };

/** GET /hr/me/attendance/:date and /hr/employees/:id/attendance/:date. */
export type DayDetail = {
  date: string;
  day: AttendanceDay;
  /** Why the day shows as it does when nobody clocked in. */
  note: 'before_joining' | 'after_leaving' | 'before_first_punch' | string | null;
  shift: { name: string; start: string; end: string; graceMinutes: number; breakAllowanceMinutes: number };
  punches: DayPunch[];
  corrections: { id: string; punchType: PunchType; at: string; status: string; createdAt: string; decidedAt: string | null; reason: string; decisionNote: string }[];
  leave: { id: string; number: string; name: string; from: string; to: string; status: LeaveStatus; needsManagement: boolean; reason: string; decisions: RequestDecision[] }[];
  away: { id: string; number: string; kind: AwayKind; sessionLabel: string; from: string; to: string; status: LeaveStatus; place: string; reason: string; decisions: RequestDecision[] }[];
  /** Leave early requests (older servers omit it). */
  leaveEarly?: { id: string; number: string; leaveAt: string; status: LeaveStatus; reason: string; decisions: RequestDecision[] }[];
  alarms: { id: string; kind: string; choice: string | null; reason: string; eventAt: string; answeredAt: string | null }[];
};

export type FaceStatus = {
  status: 'none' | 'enrolled' | 'reenrol_allowed' | 'withdrawn' | 'deleted';
  consentVersion: string | null;
  consentCurrent: boolean;
  currentConsentVersion: string;
  enrolledAt: string | null;
  /** The setup was made by an older face engine: every punch would be refused until it is redone (older servers omit it). */
  needsReenrol?: boolean;
};

export type WorkSite = { id: string; name: string; lat: number; lng: number; radiusM: number };

export type Shift = { id: string | null; name: string; start: string; end: string; weeklyOff: number[]; graceMinutes?: number;
  /** Break minutes a day that count as worked time (older servers omit it: 60, the server's default). */
  breakAllowanceMinutes?: number };

// ── attendance alarms ────────────────────────────────────────────────────────

export type AlarmKind = 'clock_in' | 'clock_out' | 'left_area';
/** What the phone rings for (break_over needs no answer, only "End break"). */
export type RingKind = AlarmKind | 'break_over';
export type AlarmChoice =
  | 'late'
  | 'not_coming'
  | 'working_outside'
  | 'overtime'
  | 'forgot'
  | 'left_early'
  | 'official_work'
  | 'on_break'
  | 'left_for_day'
  | 'other';

/** An answer to an alarm (POST /hr/me/attendance-reasons). */
export type AlarmAnswer = {
  id: string;
  clientId: string;
  date: string;
  kind: AlarmKind;
  choice: AlarmChoice | null;
  reason: string;
  eventAt: string;
  answeredAt: string | null;
  expectedAt: string | null;
  overtimeMinutes: number | null;
};

export type AlarmAnswerInput = {
  clientId: string;
  kind: AlarmKind;
  /** null only for left_area: "the phone saw me leave", answered later on the same clientId. */
  choice: AlarmChoice | null;
  reason?: string;
  eventAt?: string;
  expectedAt?: string;
  overtimeMinutes?: number;
};

export type QuietReason = 'holiday' | 'weekly_off' | 'leave' | 'half_leave' | 'on_duty' | 'half_on_duty';

/** The status's alarm block: everything the phone needs to ring on time, offline. */
export type AlarmPlan = {
  enabled: { clockIn: boolean; clockOut: boolean; leftArea: boolean; breakOver: boolean };
  graceMinutes: number;
  repeatMinutes: number;
  repeatTimes: number;
  breaks: { perDay: number; minutes: number; used: number; startedAt: string | null };
  /** Today and the next days on which the clock-in alarm stays quiet. */
  quietDays: Record<string, QuietReason>;
  /** Each coming day's shift start, 'HH:MM': the hours can change on a date (older servers omit it). */
  startByDate?: Record<string, string>;
  answers: AlarmAnswer[];
};

/** GET /me/attendance/status — everything the Today screen needs, one call. */
export type AttendanceStatus = {
  date: string;
  /** The server's clock when it answered (older servers omit it). */
  now?: string;
  /** Set by this app on arrival: server clock minus phone clock, so live timers are right on a phone whose time is wrong. */
  clockSkewMs?: number;
  face: FaceStatus;
  manualAttendance: boolean;
  /** False: no clock-in needed today; the day counts as a full day (older servers omit it). */
  clockNeeded?: boolean;
  /** True for field staff, and for everyone on an approved work-from-home day. */
  anywhereAllowed: boolean;
  /** Approved work from home today (older servers omit it). */
  workFromHome?: OnDutySession | null;
  shift: Shift;
  sites: WorkSite[];
  /** The punch refuses a GPS fix rougher than this (optional: older servers omit it). */
  gpsMaxAccuracyM?: number;
  today: { state: PunchState; allowedTypes: PunchType[]; punches: Punch[]; day: AttendanceDay | null };
  /** Attendance alarms (older servers omit it: then the phone rings nothing). */
  alarms?: AlarmPlan;
};

export type MonthSummary = {
  daysInMonth: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
  lateMarks: number;
  unresolvedDays: number;
  // Attendance policy (late/early marks) — optional until that
  // server branch lands. The app only shows what the server counted.
  lateCount?: number;
  earlyCount?: number;
  marks?: number;
  marksPerHalfDayLop?: number;
  marksLopDays?: number;
  rules?: MarkRules;
};

/** The pay rules as the server applies them (HrSettings). */
export type MarkRules = {
  graceMinutes?: number;
  earlyGraceMinutes?: number;
  marksPerHalfDayLop?: number;
  punctualityBonusPaise?: number;
};

export type MonthView = { month: string; days: AttendanceDay[]; summary: MonthSummary };

export type ChallengeAction = 'turn_left' | 'turn_right' | 'move_closer';
export type ChallengePurpose = 'punch' | 'enrol' | 'offline';
/**
 * How the server will check this face check (it decides, not the phone):
 *   look   — one photo matched to the enrolled face (the everyday clock-in);
 *   motion — two photos and the random `action`;
 *   poses  — three photos for set-up: straight, right, left.
 * A server from before 2026-12 sends no mode: that is `motion`.
 */
export type ChallengeMode = 'look' | 'motion' | 'poses';
export type Challenge = { challengeId: string; action: ChallengeAction; purpose: ChallengePurpose; mode?: ChallengeMode; expiresAt: string };

/** A captured camera frame on disk (deleted right after upload). */
export type Frame = { uri: string; mimeType: 'image/jpeg' };

export type PunchInput = {
  clientPunchId: string;
  type: PunchType;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  mocked: boolean;
  deviceId: string;
  platform: 'ios' | 'android' | 'web';
  offline: boolean;
  /** Only for offline punches: when it really happened. */
  at?: string;
  challengeId: string;
  frames: Frame[];
  /** break_start only. */
  breakKind?: BreakKind;
};

export type PunchResult = { punch: Punch; day: AttendanceDay | null; replay: boolean };

/** 422 reason codes (attendance hand-over notes). */
export type RefusalCode =
  | 'break_limit'
  | 'outside_fence'
  | 'low_accuracy'
  | 'mocked_location'
  | 'face_no_match'
  | 'liveness_failed'
  | 'not_enrolled'
  | 'sequence'
  | 'device_blocked'
  | 'manual_attendance'
  | 'bad_time';

export type CorrectionInput = {
  clientRequestId: string;
  date: string;
  punchType: PunchType;
  at: string;
  reason: string;
};

export type Correction = {
  id: string;
  employee?: string;
  /** HR's list only (older servers omit them). */
  employeeName?: string;
  employeeCode?: string;
  rev?: number;
  createdAt?: string;
  date: string;
  punchType: PunchType;
  at: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | string;
};

// ── leave ────────────────────────────────────────────────────────────────────

export type LeaveType = {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  allowHalfDay: boolean;
  minNoticeDays: number;
  allowNegative: boolean;
  active: boolean;
  /** More than this many days needs a medical certificate (0 = never). */
  documentAfterDays?: number;
  /** 'comp_off' = earned by working a weekly off / holiday (older servers may not send it). */
  accrual?: 'yearly_upfront' | 'monthly' | 'comp_off';
};

/** One worked weekly off / holiday and what is left of it. Half-days. */
export type CompOffCredit = {
  workDate: string;
  /** Last day it can be used for leave. */
  expiresOn: string;
  earned: number;
  used: number;
  lapsed: number;
  left: number;
  expired: boolean;
};

/** GET /hr/me/comp-off. `enabled: false` = HR has not switched comp-off on. Half-days. */
export type CompOffSummary = {
  enabled: boolean;
  leaveType?: { id: string; code: string; name: string };
  expiryDays: number;
  balance: number;
  pending: number;
  available: number;
  credits: CompOffCredit[];
};

/** All figures in half-days. `available` = balance − pending. */
export type LeaveBalance = {
  leaveType: LeaveType;
  year: number;
  granted: number;
  used: number;
  pending: number;
  balance: number;
  available: number;
};

export type LeaveStatus = 'pending_head' | 'pending_hr' | 'approved' | 'rejected' | 'cancelled';

export type LeaveRequest = {
  id: string;
  rev?: number;
  employee?: string;
  employeeName?: string;
  employeeCode?: string;
  number?: string;
  leaveType: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  from: string;
  to: string;
  firstHalfOnly: boolean;
  secondHalfOnly: boolean;
  halfDays: number;
  /** false = this leave is not paid (older servers omit it). */
  paid?: boolean;
  reason: string;
  status: LeaveStatus;
  /** Server-set: someone else in my team is off on one of these days → management (admin) approves. */
  needsManagement?: boolean;
  teamClash?: { team: string; teamName: string; at: string; with: { requestId: string; number: string; name: string; dates: string[] }[] } | null;
  /** Pending rows: who is off on these days right now (empty on a flagged row = clash cleared). */
  teamClashNow?: { requestId: string; number: string; name: string; status: string; dates: string[] }[];
  /** Server-set: this leave needs a medical certificate before HR can approve it. */
  documentRequired?: boolean;
  certificate?: { documentId: string; fileName: string; mimeType: string; at: string } | null;
  /** Each answer so far, oldest first; `note` is the reason given with a rejection. */
  decisions?: { step: string; decision: Decision; byName: string; at: string; note: string }[];
  createdAt: string;
};

/** GET /hr/me/leave/team-clash — would these dates clash with my team? Name + dates only. */
export type TeamClashPreview = {
  team: string;
  teamName: string;
  needsManagement: boolean;
  clashes: { name: string; dates: string[]; status: string }[];
};

export type LeaveInput = {
  clientRequestId: string;
  leaveType: string;
  from: string;
  to: string;
  firstHalfOnly?: boolean;
  secondHalfOnly?: boolean;
  reason: string;
};

// ── on-duty (work away from the office; counts as present) ───────────────────

/** on_duty: approved = counts as present. work_from_home: approved = clock in and out from home, same rules. */
export type AwayKind = 'on_duty' | 'work_from_home';
export type OnDutySession = 'full' | 'first_half' | 'second_half';

export type OnDutyRequest = {
  id: string;
  /** Older servers omit it → on-duty. */
  kind?: AwayKind;
  rev?: number;
  number?: string;
  employee?: string;
  employeeName?: string;
  employeeCode?: string;
  from: string;
  to: string;
  session: OnDutySession;
  sessionLabel?: string;
  /** Working days covered (server count: weekly offs and holidays left out); a half day = 0.5. */
  dayCount: number;
  place: string;
  reason: string;
  status: LeaveStatus;
  decisions?: { step: 'head' | 'hr'; decision: Decision; byName: string; at: string; note: string }[];
  createdAt: string;
};

export type OnDutyInput = {
  clientRequestId: string;
  kind: AwayKind;
  from: string;
  to: string;
  session: OnDutySession;
  place?: string;
  reason: string;
};

// ── leave early (approved = no early mark at that time or later) ─────────────

export type EarlyLeaveRequest = {
  id: string;
  rev?: number;
  number?: string;
  employee?: string;
  employeeName?: string;
  employeeCode?: string;
  date: string;
  /** IST 'HH:mm'. */
  leaveAt: string;
  /** Minutes before closing, counted by the server when it was asked. */
  minutesEarly: number;
  reason: string;
  status: LeaveStatus;
  decisions?: { step: 'head' | 'hr'; decision: Decision; byName: string; at: string; note: string }[];
  createdAt: string;
};
export type EarlyLeaveInput = { clientRequestId: string; date: string; leaveAt: string; reason: string };
/** What the form may offer for one day. `ok` false → `why` says it in words. */
export type EarlyLeaveOptions = {
  date: string; start: string; end: string; maxMinutes: number; graceMinutes: number; perMonth: number; used: number; ok: boolean; why: string;
  /** My waiting or approved request for this day. */
  request: { id: string; number: string; leaveAt: string; status: LeaveStatus } | null;
};

// ── payslips (payroll branch shapes, mapped in api/hr.ts) ────────────────────

/** `note` explains the figure, e.g. "Late/early marks: 4 → ½ day LOP". */
export type PayslipLine = { label: string; amountPaise: number; note?: string };

/** One row of GET /hr/me/payslips. Only released payslips are listed. */
export type PayslipSummary = {
  id: string;
  number: string;
  month: string;
  kind: 'monthly' | 'final_settlement';
  grossPaise: number;
  deductionsPaise: number;
  netPaise: number;
};

export type PayslipAttendance = {
  daysInMonth?: number;
  paidDays?: number;
  lopDays?: number;
  marks?: number;
  lateCount?: number;
  earlyCount?: number;
};

/** GET /hr/me/payslips/:id, with lines split into earnings and deductions. */
export type Payslip = PayslipSummary & {
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  attendance: PayslipAttendance;
  releasedAt: string | null;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

// ── profile extras ───────────────────────────────────────────────────────────

export type EmployeeDocument = {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  note: string;
  createdAt: string;
};

export type Holiday = { id: string; date: string; year: number; name: string; optional: boolean };

// ── approvals (heads / HR) ───────────────────────────────────────────────────

export type Decision = 'approved' | 'rejected';

// ── my salary (GET /hr/me/salary — newest first) ─────────────────────────────

export type SalaryComponent = { code: string; label: string; kind: 'earning' | 'deduction'; monthlyPaise: number; prorate: boolean };

export type SalaryStructure = {
  id: string;
  /** YYYY-MM the row starts from. */
  effectiveFrom: string;
  components: SalaryComponent[];
  /** Server sum of the earnings — the app never adds money up itself. */
  grossMonthlyPaise: number;
  pfApplicable: boolean;
  esiApplicable: boolean;
  /** Older servers omit these. */
  punctualityBonusEligible?: boolean;
  pfCapAtCeiling?: boolean;
  ptState?: string;
  tdsMonthlyPaise?: number;
  reason?: string;
};

/** A new salary from a month (POST /hr/employees/:id/salary). Totals, PF, ESI and PT are never sent. */
export type SalaryInput = {
  effectiveFrom: string; components: SalaryComponent[]; pfApplicable: boolean; pfCapAtCeiling: boolean; esiApplicable: boolean;
  ptState: string; punctualityBonusEligible: boolean; tdsMonthlyPaise: number; reason: string;
};

// ── HR: clock-ins the face/location check doubted (GET /hr/punches/review) ───

export type ReviewReason = 'face' | 'offline_late' | 'impossible_jump' | string;

export type ReviewPunch = {
  id: string;
  employee: string;
  /** Older servers omit them. */
  employeeName?: string;
  employeeCode?: string;
  type: PunchType;
  at: string;
  date: string;
  offline: boolean;
  geo: { verdict: string; distanceM: number | null };
  face: { verdict: string; score: number | null };
  reasons: ReviewReason[];
};

// ── HR: records of other people (src/api/staffAdmin.ts) ──────────────────────

/**
 * What HR may send for a profile. PAN, Aadhaar, the account number and the UPI ID go one way:
 * the server keeps them encrypted (Aadhaar: last 4 only) and never sends them back.
 */
export type EmployeeInput = Partial<{
  /** Create only: the staff login this person signs in with. */
  user: string;
  name: string; designation: string; phone: string; workEmail: string; personalEmail: string; altPhone: string;
  joinDate: string | null; confirmationDate: string | null; dob: string | null;
  employmentType: string; status: 'onboarding' | 'active'; manager: string | null;
  shift: string | null; workSites: string[]; manualAttendance: boolean; anywhereAllowed: boolean;
  /** First day on the new shift (none = today). */
  shiftFrom: string;
  /** Admins only, set by an Admin. */
  clockNeeded: boolean;
  gender: string; bloodGroup: string; maritalStatus: string; guardianName: string;
  address: string; permanentAddress: string; education: string; experience: string;
  emergencyContact: { name: string; relation: string; phone: string };
  pan: string; aadhaar: string; uan: string; esicNumber: string; taxRegime: 'new' | 'old';
  bank: { holderName?: string; accountNumber?: string; ifsc?: string; upi?: string };
}>;

/** A staff login HR can link to a profile (GET /hr/logins). Never carries secrets. */
export type StaffLogin = {
  id: string; name: string;
  /** Empty for a company account: it signs in with `username`. */
  email: string; username: string; role: string; team: string; active: boolean;
  linkedTo?: { id: string; name: string; employeeCode: string } | null;
};

export type EmployeeDevice = {
  deviceId: string; platform: 'ios' | 'android'; model: string; active: boolean; pendingApproval: boolean;
  boundAt: string; approvedBy: string | null; revokedAt: string | null;
};

export type HrShift = { id: string; name: string; start: string; end: string; active: boolean };
export type HrSite = { id: string; name: string; active: boolean };

/** GET /hr/holidays?home=true. A home day is a normal working day everyone works from home. */
export type HolidayKind = 'holiday' | 'work_from_home';
export type HolidayRecord = Holiday & { kind?: HolidayKind; sites: string[]; updatedAt?: string };

/** One person on the attendance board (GET /hr/attendance/today). */
export type TodayRow = {
  /** The employee's id (added by the app, so pages join without repeats). */
  id: string;
  employee: { id: string; name: string; employeeCode: string; team: string; designation: string };
  day: AttendanceDay | null;
  state: 'not_in' | 'in' | 'out';
};

/** One answer to an attendance alarm, for HR and the team head. */
export type AlarmAnswerRow = AlarmAnswer & {
  headNotified: boolean;
  employee?: { id: string; name: string; employeeCode: string; team: string };
};

/** One line of the HR history, worded by the server. */
export type HrHistoryRow = {
  id: string;
  at: string;
  text: string;
  actorName: string;
  /** 'Admin', 'HR', 'Team head', 'Employee'; '' on old lines. */
  actorRole: string;
  employee: { id: string; name: string; code: string } | null;
  reason: string;
  changes: string[];
};

/** Half-days. */
export type CompOffBalanceRow = { employeeId: string; name: string; employeeCode: string; team: string; balance: number };

export type AudiencePerson = { id: string; name: string; team: string };
/** A notice as HR sees it: who it is for, and how many have opened it. */
export type HrAnnouncement = Omit<Announcement, 'seen'> & {
  status: 'published' | 'archived';
  audience: { mode: 'all' | 'teams' | 'people'; teams: string[]; employees: string[]; people: AudiencePerson[] };
  seenCount?: number;
};
export type SeenPerson = AudiencePerson & { employeeCode: string; seenAt?: string };
export type SeenReport = { audienceCount: number; seenCount: number; notSeenTotal: number; notSeen: SeenPerson[]; seen: SeenPerson[] };

// ── logins and day corrections (HR and Admins; the server checks each) ───────

/** Someone's sign-in (GET /staff/logins). Never a password. */
export type LoginRow = {
  id: string; name: string; email: string; username: string | null; companyAccount: boolean; phone: string;
  isHead: boolean; subRole: string | null; roleLabel: string | null; team: string | null; teamLabel: string;
  role: 'admin' | 'staff' | 'removed'; status: 'active' | 'paused' | 'removed';
  lastLoginAt: string | null; removedAt: string | null;
  employee: { id: string; name: string; employeeCode: string } | null;
  canManage: boolean; isSelf: boolean;
};
export type LoginAction = 'pause' | 'resume' | 'sign-out' | 'make-admin' | 'deactivate';
export type LoginPlace = { team: string; isHead: boolean; subRole?: string };
export type DayChange = { id: string; at: string } | { id: string; remove: true } | { type: PunchType; at: string };
/** Optional phone alerts of an Admin or HR person. */
export type AlertChoices = { clock: boolean; team: boolean; tasks: boolean; news: boolean };
export type AttendanceSetup = { shift?: string | null; shiftFrom?: string; workSites?: string[]; manualAttendance?: boolean; anywhereAllowed?: boolean };
export type AttendanceSetupResult = { saved: string[]; failed: { id: string; name: string; message: string }[] };
