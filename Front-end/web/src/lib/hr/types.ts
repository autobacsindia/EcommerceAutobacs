/**
 * HR API shapes (docs/ADR-hr-system.md §4). Written against the contract and the
 * services on the foundation / attendance / leave branches.
 *
 * Conventions the server owns and the panel only DISPLAYS:
 *   - money is integer paise (`…Paise`); the panel never adds, multiplies or rounds pay
 *   - days are IST 'YYYY-MM-DD', months 'YYYY-MM'
 *   - leave is counted in half-days (integers)
 */

/** Every HR list: keyset cursor, `limit` ≤ 50. */
export type Page<T> = { items: T[]; nextCursor: string | null };

// ── Employees (foundation, built) ────────────────────────────────────────────
export type EmployeeStatus = 'onboarding' | 'active' | 'notice' | 'exited';
export type EmployeeListFilter = 'current' | 'all' | EmployeeStatus;
export type EmploymentType = 'full_time' | 'part_time' | 'intern' | 'contract';

export type EmployeeListRow = {
  id: string;
  employeeCode: string;
  status: EmployeeStatus;
  name: string;
  designation: string;
  team: string;
  joinDate: string | null;
  user: string | null;
  phone: string;
};

export type OnboardingItem = { key: string; label: string; done: boolean; doneAt: string | null };

export type Employee = EmployeeListRow & {
  workEmail: string;
  personalEmail: string;
  manager: string | null;
  employmentType: EmploymentType;
  exitDate: string | null;
  dob: string | null;
  gender: '' | 'male' | 'female' | 'other';
  address: string;
  /** The rest of the personal file (older servers omit these). */
  altPhone?: string;
  permanentAddress?: string;
  bloodGroup?: string;
  maritalStatus?: '' | 'single' | 'married' | 'divorced' | 'widowed';
  guardianName?: string;
  education?: string;
  experience?: string;
  confirmationDate?: string | null;
  /** Only on the single-employee read. */
  managerName?: string;
  emergencyContact: { name: string; relation: string; phone: string };
  /** Today's shift (null = the company hours). */
  shift: string | null;
  /** Changes of shift still to come. */
  shiftChanges?: { from: string; shift: string | null }[];
  /** false = an Admin who need not clock in. */
  clockNeeded?: boolean;
  /** Time away of someone who left and came back. */
  gaps?: { from: string; to: string }[];
  workSites: string[];
  anywhereAllowed: boolean;
  manualAttendance: boolean;
  /** Only the last four characters ever leave the server. */
  panLast4: string;
  aadhaarLast4: string;
  uan: string;
  esicNumber: string;
  taxRegime: 'new' | 'old';
  bank: { holderName: string; accountLast4: string; ifsc: string; hasUpi: boolean };
  onboarding: OnboardingItem[];
  rev: number;
  createdAt: string;
  updatedAt: string;
};

/**
 * What the add / edit form may send. PAN, Aadhaar and the bank account are
 * write-only: the server encrypts them and returns only the last four.
 */
export type EmployeeInput = {
  /** Create only: the staff login this person signs in with. */
  user?: string;
  name?: string;
  designation?: string;
  phone?: string;
  workEmail?: string;
  personalEmail?: string;
  altPhone?: string;
  dob?: string | null;
  gender?: Employee['gender'];
  bloodGroup?: string;
  maritalStatus?: Employee['maritalStatus'];
  guardianName?: string;
  address?: string;
  permanentAddress?: string;
  education?: string;
  experience?: string;
  emergencyContact?: Employee['emergencyContact'];
  manager?: string | null;
  confirmationDate?: string | null;
  esicNumber?: string;
  taxRegime?: Employee['taxRegime'];
  joinDate?: string | null;
  employmentType?: EmploymentType;
  status?: 'onboarding' | 'active';
  pan?: string;
  aadhaar?: string;
  uan?: string;
  bank?: { holderName?: string; accountNumber?: string; ifsc?: string; upi?: string };
  shift?: string | null;
  /** First day on that shift; today when left out. */
  shiftFrom?: string;
  clockNeeded?: boolean;
  workSites?: string[];
  anywhereAllowed?: boolean;
  manualAttendance?: boolean;
};

/** One setting for several people. `failed` says who was not changed, and why. */
export type AttendanceSetup = Pick<EmployeeInput, 'shift' | 'shiftFrom' | 'workSites' | 'anywhereAllowed' | 'manualAttendance'>;
export type AttendanceSetupResult = { saved: string[]; failed: { id: string; name: string; message: string }[] };

/** Optional phone alerts of an Admin or HR person. */
export type AlertChoices = { clock: boolean; team: boolean; tasks: boolean; news: boolean };

/** One clock-in, clock-out or break on a day. */
export type DayPunch = { id: string; type: ManualPunchType; at: string; status: string; breakKind: string | null; place: { kind: string; name: string } };
export type DayDetail = { date: string; day: AttendanceDay; punches: DayPunch[] };
export type DayChange = { id: string; at: string } | { id: string; remove: true } | { type: ManualPunchType; at: string };

/** Someone's sign-in, as HR and Admins manage it (GET /staff/logins). Never a password. */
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

// ── Settings (foundation, built) ─────────────────────────────────────────────
/** Office hours from an India day on, 'HH:MM'. */
export type OfficeHoursLine = { from: string; start: string; end: string };

export type HrSettings = {
  /** Changes of the office hours HR has planned, by first day. Older servers send nothing. */
  officeHours?: OfficeHoursLine[];
  faceMatchThreshold: number;
  /** Off = clock-in is one look at the camera. On = the app also asks for a head movement. */
  punchMovementCheck?: boolean;
  gpsMaxAccuracyM: number;
  offlineMaxHours: number;
  maxFaceAttempts: number;
  faceReviewPhotoDays: number;
  deviceChangeCooldownDays: number;
  autoCloseTime: string;
  leaveHeadStep: boolean;
  /** A comp-off can be used for this many days after the day worked. Older servers send nothing → 60. */
  compOffExpiryDays?: number;
  monthDayBasis: 'calendar' | 'fixed_30';
  payday: number;
  includeIncentives: boolean;
  onboardingItems: { key: string; label: string }[];
  /** Month rules (attendance policy, 2026-11-26). Every N marks = ½ day cut; 0 = never. */
  marksPerHalfDayLop: number;
  punctualityBonusPaise: number;
  /** Full bonus at or below this many marks… */
  punctualityFullMaxMarks: number;
  /** …half bonus at or below this many; none above. */
  punctualityHalfMaxMarks: number;
  /** App push: "You haven't clocked in" (shift start + grace + 15 min). */
  clockInReminder: boolean;
  /** App push: "Forgot to clock out?" (1 h after shift end). */
  clockOutReminder: boolean;
  /** Phone alarms (RV Team app 1.1.0+): ring and ask for a reason. Older servers send nothing → on. */
  alarmClockIn?: boolean;
  alarmClockOut?: boolean;
  alarmLeftArea?: boolean;
  alarmBreakOver?: boolean;
  /** An unanswered alarm rings again every N minutes, M times in all; then the team head is told. */
  alarmRepeatMinutes?: number;
  alarmRepeatTimes?: number;
  /** Breaks a day (0 = no limit) and minutes each. */
  breaksPerDay?: number;
  breakMinutes?: number;
  /** Leave early requests: minutes before closing at most, and times a month (0 = off). */
  earlyLeaveMaxMinutes?: number;
  earlyLeavePerMonth?: number;
  rev: number;
};

/** The month-level policy rules HR edits on the Attendance rules page. */
export type PolicySettingsInput = Partial<Pick<HrSettings,
  'marksPerHalfDayLop' | 'punctualityBonusPaise' | 'punctualityFullMaxMarks' | 'punctualityHalfMaxMarks'>>;

/** The settings HR edits from the panel (the statutory rates stay with the owner/CA). */
export type HrSettingsInput = Partial<Pick<HrSettings,
  'maxFaceAttempts' | 'offlineMaxHours' | 'gpsMaxAccuracyM' | 'leaveHeadStep' | 'payday' | 'includeIncentives' | 'compOffExpiryDays'
  | 'punchMovementCheck' | 'clockInReminder' | 'clockOutReminder'
  | 'alarmClockIn' | 'alarmClockOut' | 'alarmLeftArea' | 'alarmBreakOver' | 'alarmRepeatMinutes' | 'alarmRepeatTimes'
  | 'breaksPerDay' | 'breakMinutes' | 'officeHours' | 'earlyLeaveMaxMinutes' | 'earlyLeavePerMonth'>>;

// ── Attendance alarm answers (GET /hr/attendance-reasons) ────────────────────
export type AlarmKind = 'clock_in' | 'clock_out' | 'left_area';
export type AlarmChoice =
  | 'late' | 'not_coming' | 'working_outside'
  | 'overtime' | 'forgot' | 'left_early'
  | 'official_work' | 'on_break' | 'left_for_day' | 'other';
export type AttendanceReason = {
  id: string;
  clientId: string;
  date: string;
  kind: AlarmKind;
  /** null = the phone recorded leaving the site and nobody has answered yet. */
  choice: AlarmChoice | null;
  reason: string;
  eventAt: string;
  answeredAt: string | null;
  expectedAt: string | null;
  overtimeMinutes: number | null;
  headNotified: boolean;
  createdAt: string;
  employee?: { id: string; name: string; employeeCode: string; team: string };
};

// ── Team today (GET /hr/team/today) ──────────────────────────────────────────
export type TeamTodayGroup = 'present' | 'late' | 'on_leave' | 'not_in' | 'clocked_out' | 'off';
/** Counts computed by the server over everyone the caller may see. */
export type TeamTodaySummary = { date: string; total: number; truncated: boolean; counts: Record<TeamTodayGroup, number> };
export type TeamTodayPerson = {
  id: string; name: string; employeeCode: string; team: string; designation: string;
  status: TeamTodayGroup; off: 'weekly_off' | 'holiday' | 'no_clock' | null; late: boolean; lateMinutes: number;
  firstIn: string | null; shift: { start: string; end: string }; workFromHome?: boolean;
};

// ── Attendance (hr-attendance) ───────────────────────────────────────────────
export type DayStatus =
  | 'present' | 'half_day' | 'absent' | 'leave' | 'half_leave' | 'holiday' | 'weekly_off' | 'holiday_worked';

export type AttendanceDay = {
  date: string;
  status: DayStatus;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
  isLate: boolean;
  autoClosed: boolean;
  needsReview: boolean;
  breakMinutes?: number;
  earlyMinutes?: number;
  isEarly?: boolean;
  lateMark?: boolean;
  earlyMark?: boolean;
  /** Clocking in was not needed (an Admin). */
  noClock?: boolean;
  /** Approved work from home / on-duty covering this day. */
  workFromHome?: OnDutySession | null;
  onDuty?: OnDutySession | null;
};

export type TodayRow = {
  employee: { id: string; name: string; employeeCode: string; team: string; designation: string };
  day: AttendanceDay | null;
  state: 'not_in' | 'in' | 'out';
};

export type TodayBoard = Page<TodayRow> & { date: string };

export type WorkSite = {
  id: string; name: string; address: string; lat: number; lng: number; radiusM: number; active: boolean; rev: number;
};

export type Shift = {
  id: string;
  name: string;
  start: string;
  end: string;
  graceMinutes: number;
  /** Leaving earlier than end − this = 1 mark. */
  earlyGraceMinutes?: number;
  /** Worked less than this = absent. */
  absentBelowMinutes?: number;
  /** Worked less than this = half day. */
  halfDayMinMinutes?: number;
  fullDayMinutes?: number;
  /** Superseded by HrSettings.marksPerHalfDayLop; not read by the server any more. */
  latesPerHalfDayLop: number;
  weeklyOff: number[];
  isDefault: boolean;
  active: boolean;
  rev: number;
};

// ── Leave (hr-leave) ─────────────────────────────────────────────────────────
export type LeaveStatus = 'pending_head' | 'pending_hr' | 'approved' | 'rejected' | 'cancelled';

export type LeaveRequest = {
  id: string;
  number?: string;
  employee: string;
  employeeName?: string;
  employeeCode?: string;
  leaveType: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  from: string;
  to: string;
  firstHalfOnly: boolean;
  secondHalfOnly: boolean;
  halfDays: number;
  paid: boolean;
  reason: string;
  status: LeaveStatus;
  decisions: { step: string; decision: string; byName: string; at: string; note: string }[];
  /** Server-set: someone else in the same team is off on one of these days → only an admin may approve. */
  needsManagement?: boolean;
  /** Who was off when the clash was flagged. */
  teamClash?: { team: string; teamName: string; at: string; with: { requestId: string; number: string; name: string; dates: string[] }[] } | null;
  /** Pending rows only: who is off on these days RIGHT NOW. Empty on a flagged row = the clash has cleared. */
  teamClashNow?: { requestId: string; number: string; name: string; status: string; dates: string[] }[];
  /** Server-set at apply: long sick leave needs a medical certificate before HR can approve. */
  documentRequired?: boolean;
  /** The attached certificate (a private employee document). */
  certificate?: { documentId: string; fileName: string; mimeType: string; at: string } | null;
  rev: number;
  createdAt: string;
};

export type LeaveDecision = 'approved' | 'rejected';

/** POST /hr/employees/:id/leave — HR applies for someone (services/hr/leave/requests.js applyLeave, onBehalf). */
export type LeaveApplyInput = {
  clientRequestId: string; leaveType: string; from: string; to: string; firstHalfOnly: boolean; secondHalfOnly: boolean; reason: string;
};
/** POST /hr/employees/:id/leave/adjust (services/hr/leave/balances.js adjustBalance). Half-days on the wire. */
export type LeaveAdjustInput = { leaveType: string; year: number; deltaHalfDays: number; reason: string; clientRequestId: string };
/** Work away from the office (routes/hr/leave.js /on-duty). Approved = the days count as present. */
/** work_from_home: approved = may clock in and out from home that day; the punches still count as usual. */
export type AwayKind = 'on_duty' | 'work_from_home';
export type OnDutySession = 'full' | 'first_half' | 'second_half';
export type OnDutyRequest = {
  id: string;
  /** Older servers send nothing → on-duty. */
  kind?: AwayKind;
  number?: string;
  employee: string;
  employeeName?: string;
  employeeCode?: string;
  from: string;
  to: string;
  session: OnDutySession;
  sessionLabel?: string;
  /** Working days covered (server count, weekly offs/holidays left out); a half day = 0.5. */
  dayCount: number;
  place: string;
  reason: string;
  status: LeaveStatus;
  rev: number;
  createdAt: string;
};

/** Going home before closing (routes/hr/leave.js /early-leave). Approved = no early mark at that time or later. */
export type EarlyLeaveRequest = {
  id: string; number: string; employee: string; employeeName?: string; employeeCode?: string;
  date: string;
  /** IST 'HH:mm' */
  leaveAt: string;
  minutesEarly: number;
  reason: string; status: LeaveStatus; rev: number; createdAt: string;
};

/** POST /hr/employees/:id/on-duty. HR adding work from home for someone else approves it. */
export type AwayInput = { clientRequestId: string; kind: AwayKind; from: string; to: string; session: OnDutySession; place?: string; reason: string };

// ── Leave types (routes/hr/leave.js; quotas are HALF-days on the wire) ──
/** comp_off: earned by working a weekly off / holiday; each credit expires (HR setting). */
export type LeaveAccrual = 'yearly_upfront' | 'monthly' | 'comp_off';
export type LeaveType = {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  /** Half-days per year (16 = 8 days). */
  annualQuotaHalfDays: number;
  accrual: LeaveAccrual;
  carryForwardMaxHalfDays: number;
  encashable: boolean;
  allowHalfDay: boolean;
  minNoticeDays: number;
  sandwich: boolean;
  documentAfterDays: number;
  allowNegative: boolean;
  active: boolean;
  rev: number;
};
/** What the form may send. `code` is fixed after create (the server ignores it on edit). */
export type LeaveTypeInput = Partial<Omit<LeaveType, 'id' | 'rev'>>;

export type LeaveBalance = {
  leaveType: { id: string; code: string; name: string; paid: boolean };
  year: number;
  /** All half-days, server-computed. */
  granted: number;
  used: number;
  pending: number;
  balance: number;
  available: number;
};

/** GET /hr/employees/:id/attendance?month — the counts the employee is paid on (server-computed). */
export type MonthSummary = {
  daysInMonth: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  lateCount?: number;
  earlyCount?: number;
  marks?: number;
  marksPerHalfDayLop?: number;
  marksLopDays?: number;
  unresolvedDays?: number;
};
export type EmployeeMonth = { month: string; days: AttendanceDay[]; summary: MonthSummary };

/** POST /hr/employees/:id/punches — HR records a punch (services/hr/attendance/punchService.js hrManualPunch). */
export type ManualPunchType = 'in' | 'out' | 'break_start' | 'break_end';
export type ManualPunchInput = { clientPunchId: string; type: ManualPunchType; date: string; at: string; note: string };

/** GET /hr/employees/:id/face (services/hr/face/faceService.js faceStatus). Never the face itself. */
export type FaceStatus = {
  status: 'none' | 'enrolled' | 'reenrol_allowed' | 'withdrawn' | 'deleted' | string;
  enrolledAt: string | null;
  needsReenrol?: boolean;
};

// ── Payroll (hr-payroll, branch claude/hr-payroll-47d2ad) ────────────────────
export type PayrollRunStatus = 'draft' | 'locked' | 'approved';

/** One row of the run's payslip list (headcount-bounded, no paging). */
export type PayslipRow = {
  id: string;
  month: string;
  kind?: string;
  employee: string;
  name: string;
  employeeCode: string;
  grossPaise: number;
  deductionsPaise: number;
  netPaise: number;
  /** Server-written checks ("2 days need HR review"). */
  warnings: string[];
  released: boolean;
  payoutRequest: string | null;
};

export type PayrollRun = {
  id: string;
  month: string;
  status: PayrollRunStatus;
  rev: number;
  employeeCount: number;
  totals: { grossPaise: number; deductionsPaise: number; netPaise: number; employerPfPaise?: number; employerEsiPaise?: number };
  /** Payslips whose deductions are above earnings: lock is refused while > 0. */
  blockedCount: number;
  skipped: { employee: string; name: string; reason: string }[];
  /** Taken at compute; approve sends it back so the server can refuse a changed month. */
  fingerprint: string;
  computedAt: string | null;
  lockedAt: string | null;
  approvedAt: string | null;
  payoutsCreatedAt: string | null;
  payoutsCount: number;
  history: { action: string; at: string; byName: string; reason: string }[];
  payslips: PayslipRow[];
};

export type PayslipLine = {
  code: string;
  label: string;
  kind: 'earning' | 'deduction' | 'employer';
  amountPaise: number;
  /** The working, written by the server ("4 marks → ½ day LOP"). */
  calc: string;
  basis?: unknown;
};

export type Payslip = PayslipRow & {
  number: string;
  snapshot: { name: string; employeeCode: string; [k: string]: unknown };
  attendance: Record<string, unknown> | null;
  lines: PayslipLine[];
  employerPaise: number;
  releasedAt: string | null;
};

export type SalaryComponent = { code: string; label: string; kind: 'earning' | 'deduction'; monthlyPaise: number; prorate: boolean };

export type SalaryStructure = {
  id: string;
  employee: string;
  effectiveFrom: string;
  components: SalaryComponent[];
  /** Server sum of the earnings. */
  grossMonthlyPaise: number;
  pfApplicable: boolean;
  pfCapAtCeiling: boolean;
  esiApplicable: boolean;
  ptState: string;
  punctualityBonusEligible: boolean;
  tdsMonthlyPaise: number;
  reason: string;
  createdAt: string;
};

/** What HR types for a new salary row. Gross, net and statutory figures are never sent. */
export type SalaryInput = {
  effectiveFrom: string;
  components: SalaryComponent[];
  pfApplicable: boolean;
  pfCapAtCeiling: boolean;
  esiApplicable: boolean;
  ptState: string;
  punctualityBonusEligible: boolean;
  tdsMonthlyPaise: number;
  reason: string;
};

// ── Session ──────────────────────────────────────────────────────────────────
/** The subset of /auth/me the HR panel decides on. */
export type HrViewer = {
  role?: string;
  staff?: { team: string; isHead?: boolean } | null;
};

/** A staff login HR can link to a profile (GET /hr/logins). Never carries secrets. */
export type StaffLogin = {
  id: string;
  name: string;
  /** Empty for a company account (it signs in with `username`). */
  email: string;
  username: string;
  role: 'staff' | 'admin';
  team: string;
  active: boolean;
  /** The profile that already has this login, if any. */
  linkedTo?: { id: string; name: string; employeeCode: string } | null;
};

/** GET /hr/employees/:id/devices — a phone the employee punches from (services/hr/attendance/devices.js shapeDevice). */
export type EmployeeDevice = {
  deviceId: string;
  platform: 'ios' | 'android';
  model: string;
  active: boolean;
  pendingApproval: boolean;
  boundAt: string;
  approvedBy: string | null;
  revokedAt: string | null;
};

// ── Announcements (routes/hr/announcements.js) ───────────────────────────────
export type AnnouncementAudienceMode = 'all' | 'teams' | 'people';
export type AnnouncementPerson = { id: string; name: string; team: string };
export type Announcement = {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  status: 'published' | 'archived';
  publishedAt: string;
  editedAt: string | null;
  archivedAt: string | null;
  attachment: { fileName: string; mimeType: string; sizeBytes: number } | null;
  audience: { mode: AnnouncementAudienceMode; teams: string[]; employees: string[]; people: AnnouncementPerson[] };
  seenCount?: number;
};
export type AnnouncementInput = {
  title: string;
  body: string;
  pinned: boolean;
  audience: { mode: AnnouncementAudienceMode; teams?: string[]; employees?: string[] };
  file?: File | null;
  removeAttachment?: boolean;
};
export type AnnouncementSeenPerson = { id: string; name: string; team: string; employeeCode: string; seenAt?: string };
export type AnnouncementSeenReport = {
  id: string;
  audienceCount: number;
  seenCount: number;
  notSeenTotal: number;
  notSeen: AnnouncementSeenPerson[];
  seen: AnnouncementSeenPerson[];
};

// ── Comp-off (routes/hr/leave.js; all HALF-days on the wire) ──
export type CompOffCredit = {
  /** The weekly off / holiday that was worked. */
  workDate: string;
  /** Last day it can be used for leave. */
  expiresOn: string;
  earned: number;
  used: number;
  lapsed: number;
  left: number;
  expired: boolean;
};
export type CompOffSummary = {
  /** false = no active comp-off leave type yet (Leave types → Add standard leave types). */
  enabled: boolean;
  leaveType?: { id: string; code: string; name: string };
  expiryDays: number;
  balance: number;
  pending: number;
  available: number;
  credits: CompOffCredit[];
};
export type CompOffBalanceRow = { employeeId: string; name: string; employeeCode: string; team: string; balance: number };
/** HR grant (halfDays 1|2) or revoke (-1|-2) for one worked day. */
export type CompOffAdjustInput = { workDate: string; halfDays: 1 | 2 | -1 | -2; reason: string; clientRequestId: string };
/** GET /hr/holidays?year= (services/hr/leave/holidays.js shapeHoliday). No sites = the whole company. */
export type HolidayKind = 'holiday' | 'work_from_home';
export type Holiday = { id: string; date: string; year: number; name: string; kind?: HolidayKind; sites: string[]; optional: boolean; updatedAt?: string };
/** People whose approved leave falls on the holiday. Nothing is given back by itself. */
export type HolidaySaved = { holiday: Holiday; onLeave?: { name: string; number: string }[] };
export type HomeDaysResult = Record<'added' | 'waiting' | 'skipped', { id: string; name: string; why?: string }[]>;
export type HolidayInput = { date: string; name: string; kind: HolidayKind; optional: boolean; sites: string[] };
/** GET /hr/employees/:id/documents (services/hr/documents shapeDocument); config/hr.js EMPLOYEE_DOCUMENT_KINDS. */
export type EmployeeDocumentKind =
  | 'offer_letter' | 'appointment_letter' | 'pan' | 'aadhaar' | 'bank_proof' | 'photo'
  | 'resume' | 'education' | 'experience' | 'relieving_letter' | 'medical_certificate' | 'other';
export type EmployeeDocument = {
  id: string; employee: string; kind: EmployeeDocumentKind; fileName: string; mimeType: string; sizeBytes: number; note: string; createdAt: string;
};
/** config/hr.js PAYROLL_ADJUSTMENT_KINDS. */
export type PayrollAdjustmentKind = 'bonus' | 'arrears' | 'other_earning' | 'advance_recovery' | 'other_deduction' | 'leave_encashment';
/** GET /hr/payroll/:month/adjustments (services/hr/payroll/runService.js shapeAdjustment). */
export type PayrollAdjustment = {
  id: string; employee: string; month: string; kind: PayrollAdjustmentKind; amountPaise: number;
  earning: boolean; reason: string; system: boolean; cancelled: boolean;
};
export type PayrollAdjustmentInput = {
  employeeId: string; kind: PayrollAdjustmentKind; amountPaise: number; reason: string; clientRequestId: string;
};
/** GET /hr/leave/year-end/preview?year= (services/hr/leave/balances.js yearEndPreview). Half-days. */
export type YearEndRow = {
  employee: string; name: string; employeeCode: string; leaveType: string; leaveTypeCode: string; leaveTypeName: string;
  balanceBefore: number; carry: number; lapse: number; balanceAfter: number; nextYearIn: number;
};
export type YearEndPreview = {
  year: number; nextYear: number; rows: YearEndRow[]; truncated: boolean;
  totals: { employees: number; carriedHalfDays: number; lapsedHalfDays: number; alreadyClosed: number };
};
export type YearEndResult = { year: number; carriedHalfDays: number; lapsedHalfDays: number; rowsClosed: number };
export type ExitType = 'resignation' | 'termination' | 'contract_end' | 'absconding';
export type ExitStatus = 'requested' | 'accepted' | 'settled' | 'withdrawn';
export type ExitAsset = { label: string; returned: boolean };
/** GET /hr/employees/:id/exit — their open exit, else the latest (or null). */
export type ExitCase = {
  id: string;
  employee: string;
  employeeName?: string;
  employeeCode?: string;
  type: ExitType;
  status: ExitStatus;
  open: boolean;
  resignedOn: string;
  noticeDays: number;
  lastDay: string;
  reason: string;
  assets: ExitAsset[];
  rev: number;
  createdAt: string;
};
export type ExitInput = { type: ExitType; resignedOn: string; lastDay: string; reason: string; assets: ExitAsset[] };
/** GET /hr/corrections — a "fix a day" request (services/hr/attendance/correctionService.js shapeCorrection + names). */
export type AttendanceFix = {
  id: string;
  employee: string;
  employeeName: string;
  employeeCode: string;
  employeeTeam: string;
  date: string;
  punchType: 'in' | 'out' | 'break_start' | 'break_end';
  at: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  rev: number;
  createdAt: string;
};
export type FixDecision = 'approve' | 'reject';

/** GET /hr/punches/review — a clock-in/out held for HR (services/hr/attendance/reviewService.js). */
export type HeldPunch = {
  id: string;
  employee: string;
  employeeName: string;
  employeeCode: string;
  employeeTeam: string;
  type: 'in' | 'out' | 'break_start' | 'break_end';
  at: string;
  receivedAt: string;
  date: string;
  offline: boolean;
  geo: { verdict: string; distanceM: number | null; accuracyM: number | null; lat?: number | null; lng?: number | null };
  face: { verdict: string; score: number | null; livenessPassed: boolean };
  /** Why it was held: 'face' | 'offline_late' | 'impossible_jump' (others possible). */
  reasons: string[];
};
export type HeldPunchDecision = 'accept' | 'reject';

/** One line of the HR history (GET /hr/history), worded by the server. */
export interface HrHistoryItem {
  id: string;
  at: string;
  text: string;
  actorName: string;
  /** 'Admin', 'HR', 'Team head', 'Employee'; '' on lines from before roles were kept. */
  actorRole: string;
  employee: { id: string; name: string; code: string } | null;
  reason: string;
  changes: string[];
}
