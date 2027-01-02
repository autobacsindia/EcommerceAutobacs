/**
 * Typed client for /api/v1/hr (docs/ADR-hr-system.md §4).
 *
 * Every call goes through lib/api-client (relative /api/v1, cookies + CSRF), so
 * there is no backend host here. Writes are sent with `retries: 0`: a decision,
 * a lock or an approval is never silently re-sent by the client — the server is
 * idempotent anyway (rev / clientRequestId), but a person should see the error
 * and choose to retry.
 */
import apiClient from '@/lib/api-client';
import { postForm } from '@/lib/postForm';
import { ApiError } from '@/lib/api-types';
import type {
  AlertChoices, AttendanceSetup, AttendanceSetupResult, DayChange, DayDetail, LoginAction, LoginPlace, LoginRow,
  AwayInput, HrHistoryItem,
  EmployeeDevice, AttendanceFix, FixDecision, HeldPunch, HeldPunchDecision, ExitAsset, ExitCase, ExitInput, EmployeeDocument, EmployeeDocumentKind, PayslipRow, Holiday, HolidayInput, HolidaySaved, HomeDaysResult, Announcement, AnnouncementInput, AnnouncementSeenReport,
  AttendanceDay, Employee, EmployeeInput, EmployeeListFilter, EmployeeListRow, EmployeeMonth, HrSettings, HrSettingsInput,
  AttendanceReason, CompOffAdjustInput, CompOffBalanceRow, CompOffSummary, FaceStatus, ManualPunchInput, LeaveBalance, LeaveDecision, LeaveType, LeaveTypeInput, LeaveRequest, EarlyLeaveRequest, OnDutyRequest, Page, Payslip, PayrollRun, PolicySettingsInput, YearEndPreview, YearEndResult, PayrollAdjustment, PayrollAdjustmentInput, LeaveAdjustInput, LeaveApplyInput,
  SalaryInput, SalaryStructure, Shift, StaffLogin, TeamTodayGroup, TeamTodayPerson, TeamTodaySummary, TodayBoard, WorkSite,
} from './types';

const WRITE = { retries: 0 } as const;
export const HR_PAGE_SIZE = 25;

const qs = (params: Record<string, string | number | undefined | null>): string => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : '';
};
const seg = encodeURIComponent;

/**
 * GET /hr/payroll/:month answers 404 "No payroll for this month yet." when the
 * month has no run. That is an empty month, not an error. "Route not found"
 * (endpoint not deployed) and every other failure still throw.
 */
const NO_RUN = /no payroll for this month/i;
async function runOrNull(month: string): Promise<PayrollRun | null> {
  try {
    const { run } = await apiClient.get<{ run: PayrollRun }>(`/hr/payroll/${seg(month)}`);
    return run ?? null;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404 && NO_RUN.test(err.message)) return null;
    throw err;
  }
}

type RunWrite = { run: PayrollRun };

// ── Employees ────────────────────────────────────────────────────────────────
export type EmployeeListParams = { status?: EmployeeListFilter; team?: string; q?: string; cursor?: string | null };

/** Multipart body for create/edit: audience goes as JSON, the file only if chosen. */
export function announcementForm(input: Partial<AnnouncementInput>): FormData {
  const form = new FormData();
  if (input.title !== undefined) form.set('title', input.title);
  if (input.body !== undefined) form.set('body', input.body);
  if (input.pinned !== undefined) form.set('pinned', input.pinned ? 'true' : 'false');
  if (input.audience) form.set('audience', JSON.stringify(input.audience));
  if (input.file) form.set('file', input.file);
  if (input.removeAttachment) form.set('removeAttachment', 'true');
  return form;
}

export const hrApi = {
  listEmployees: ({ status = 'current', team, q, cursor }: EmployeeListParams = {}) =>
    apiClient.get<Page<EmployeeListRow>>(`/hr/employees${qs({ status, team, q, cursor, limit: HR_PAGE_SIZE })}`),
  getEmployee: (id: string) => apiClient.get<{ employee: Employee }>(`/hr/employees/${seg(id)}`),
  createEmployee: (input: EmployeeInput) => apiClient.post<{ employee: Employee }>('/hr/employees', input, WRITE),
  /** Staff logins for the "Link login" picker (bounded, server-filtered). */
  searchLogins: (q: string) => apiClient.get<{ items: StaffLogin[] }>(`/hr/logins${qs({ q: q.trim() })}`),
  employeeLogin: (id: string) => apiClient.get<{ login: StaffLogin | null }>(`/hr/employees/${seg(id)}/login`),
  /** Link (`user` = login id), change, or unlink (`user` = null). CAS on rev. */
  setEmployeeLogin: (id: string, rev: number, user: string | null) =>
    apiClient.put<{ employee: Employee; login: StaffLogin | null }>(`/hr/employees/${seg(id)}/login`, { user, rev }, WRITE),
  updateEmployee: (id: string, rev: number, input: EmployeeInput, reason = '') =>
    apiClient.patch<{ employee: Employee }>(`/hr/employees/${seg(id)}`, { ...input, rev, reason }, WRITE),
  setOnboardingItem: (id: string, key: string, done: boolean) =>
    apiClient.put<{ employee: Employee }>(`/hr/employees/${seg(id)}/onboarding/${seg(key)}`, { done }, WRITE),

  /** Make a company login for this person and link it, in one step. */
  createEmployeeLogin: (id: string, input: LoginPlace & { username: string; password: string; phone: string; rev: number }) =>
    apiClient.post<{ employee: Employee; login: StaffLogin }>(`/hr/employees/${seg(id)}/login`, input, WRITE),
  setupMany: (employeeIds: string[], set: AttendanceSetup, reason: string) =>
    apiClient.post<AttendanceSetupResult>('/hr/employees/attendance-setup', { employeeIds, set, reason }, WRITE),
  alerts: (id: string) => apiClient.get<{ alerts: AlertChoices }>(`/hr/employees/${seg(id)}/alerts`),
  setAlerts: (id: string, input: Partial<AlertChoices>) => apiClient.put<{ alerts: AlertChoices }>(`/hr/employees/${seg(id)}/alerts`, input, WRITE),
  rejoin: (id: string, rejoinDate: string, reason: string) =>
    apiClient.post<{ employee: Employee }>(`/hr/employees/${seg(id)}/rejoin`, { rejoinDate, reason }, WRITE),

  // ── Logins (HR and Admins; the server checks each) ──
  staffLogins: (state: 'current' | 'removed') => apiClient.get<{ logins: LoginRow[] }>(`/staff/logins${qs({ state })}`),
  loginAction: (id: string, action: LoginAction, reason: string) => apiClient.post(`/staff/members/${seg(id)}/${action}`, { reason }, WRITE),
  /** Give access back, or move an Admin to a team. A company login needs a new password to come back. */
  placeLogin: (id: string, action: 'restore' | 'remove-admin', input: LoginPlace & { password?: string; reason: string }) =>
    apiClient.post(`/staff/members/${seg(id)}/${action}`, input, WRITE),
  editLogin: (id: string, input: { name: string; phone: string; username?: string } & Partial<LoginPlace>) => apiClient.put(`/staff/members/${seg(id)}`, input, WRITE),
  setPassword: (id: string, password: string) => apiClient.post(`/staff/members/${seg(id)}/password`, { password }, WRITE),

  // ── Settings ──
  getSettings: () => apiClient.get<{ settings: HrSettings }>('/hr/settings'),
  updateSettings: (rev: number, input: HrSettingsInput, reason = '') =>
    apiClient.patch<{ settings: HrSettings }>('/hr/settings', { ...input, rev, reason }, WRITE),

  // ── Team today (counts over everyone in scope; names one group at a time) ──
  teamToday: ({ team }: { team?: string } = {}) => apiClient.get<TeamTodaySummary>(`/hr/team/today${qs({ team })}`),
  teamTodayPeople: ({ group, team, cursor }: { group: TeamTodayGroup; team?: string; cursor?: string | null }) =>
    apiClient.get<Page<TeamTodayPerson>>(`/hr/team/today/people${qs({ group, team, cursor, limit: HR_PAGE_SIZE })}`),

  // ── Attendance ──
  todayBoard: ({ team, cursor }: { team?: string; cursor?: string | null } = {}) =>
    apiClient.get<TodayBoard>(`/hr/attendance/today${qs({ team, cursor, limit: HR_PAGE_SIZE })}`),
  listSites: (cursor?: string | null) => apiClient.get<Page<WorkSite>>(`/hr/sites${qs({ active: 'all', cursor, limit: 50 })}`),
  createSite: (input: Pick<WorkSite, 'name' | 'address' | 'lat' | 'lng' | 'radiusM'>) =>
    apiClient.post<{ site: WorkSite }>('/hr/sites', input, WRITE),
  updateSite: (id: string, rev: number, input: Partial<Pick<WorkSite, 'name' | 'address' | 'lat' | 'lng' | 'radiusM' | 'active'>>) =>
    apiClient.patch<{ site: WorkSite }>(`/hr/sites/${seg(id)}`, { ...input, rev }, WRITE),
  listHolidays: (year: number, cursor?: string | null) =>
    apiClient.get<Page<Holiday>>(`/hr/holidays${qs({ year, home: 'true', cursor, limit: 50 })}`),
  /** The same day + name twice is refused (409), never a duplicate. */
  createHoliday: (input: HolidayInput) => apiClient.post<HolidaySaved>('/hr/holidays', input, WRITE),
  /** 409 when someone changed it since `updatedAt`. */
  updateHoliday: (id: string, updatedAt: string, input: HolidayInput) => apiClient.patch<HolidaySaved>(`/hr/holidays/${seg(id)}`, { ...input, updatedAt }, WRITE),
  homeDays: (input: { batchId: string; employeeIds: string[]; from: string; to: string; reason: string }) => apiClient.post<HomeDaysResult>('/hr/on-duty/home-days', input, WRITE),
  deleteHoliday: (id: string) => apiClient.delete<{ holiday: Holiday }>(`/hr/holidays/${seg(id)}`, WRITE),
  listShifts: (cursor?: string | null) => apiClient.get<Page<Shift>>(`/hr/shifts${qs({ active: 'all', cursor, limit: 50 })}`),
  createShift: (input: Pick<Shift, 'name' | 'start' | 'end' | 'weeklyOff'>) => apiClient.post<{ shift: Shift }>('/hr/shifts', input, WRITE),
  updateShift: (id: string, rev: number, input: Partial<Pick<Shift,
    'name' | 'start' | 'end' | 'weeklyOff' | 'active' | 'graceMinutes' | 'earlyGraceMinutes' | 'absentBelowMinutes' | 'halfDayMinMinutes'>>, reason = '') =>
    apiClient.patch<{ shift: Shift }>(`/hr/shifts/${seg(id)}`, { ...input, rev, reason }, WRITE),
  updatePolicy: (rev: number, input: PolicySettingsInput, reason = '') =>
    apiClient.patch<{ settings: HrSettings }>('/hr/settings', { ...input, rev, reason }, WRITE),
  /** Phones this employee punches from: the active one and any waiting for HR. */
  employeeExit: (id: string) => apiClient.get<{ exit: ExitCase | null }>(`/hr/employees/${seg(id)}/exit`),
  recordExit: (id: string, input: ExitInput) => apiClient.post<{ exit: ExitCase }>(`/hr/employees/${seg(id)}/exit`, input, WRITE),
  updateExit: (exitId: string, rev: number, input: { lastDay?: string; assets?: ExitAsset[]; reason?: string }) =>
    apiClient.patch<{ exit: ExitCase }>(`/hr/exits/${seg(exitId)}`, { ...input, rev }, WRITE),
  withdrawExit: (exitId: string, rev: number, reason: string) =>
    apiClient.post<{ exit: ExitCase }>(`/hr/exits/${seg(exitId)}/withdraw`, { rev, reason }, WRITE),
  completeExit: (exitId: string, rev: number) =>
    apiClient.post<{ exit: ExitCase }>(`/hr/exits/${seg(exitId)}/complete`, { rev }, WRITE),
  employeeDevices: (id: string) => apiClient.get<{ items: EmployeeDevice[] }>(`/hr/employees/${seg(id)}/devices`),
  /** Approve a phone parked as "waiting for HR" (a second phone change inside the cooldown). */
  approveDevice: (id: string, deviceId: string) =>
    apiClient.post<{ device: EmployeeDevice }>(`/hr/employees/${seg(id)}/devices/${seg(deviceId)}/approve`, {}, WRITE),
  /** One employee's month: days + the counts they are paid on (all server-computed). */
  employeeMonth: (id: string, month: string) =>
    apiClient.get<EmployeeMonth>(`/hr/employees/${seg(id)}/attendance${qs({ month })}`),
  employeeDay: (id: string, date: string) => apiClient.get<DayDetail>(`/hr/employees/${seg(id)}/attendance/${seg(date)}`),
  /** Put a day's times right. The first entries are kept on the server; the same clientEditId never saves twice. */
  editDay: (id: string, date: string, input: { changes: DayChange[]; reason: string; clientEditId: string }) =>
    apiClient.put<{ day: AttendanceDay; replay: boolean }>(`/hr/employees/${seg(id)}/attendance/${seg(date)}`, input, WRITE),
  /** HR records a punch for someone. Same clientPunchId again → the same punch (replay), never two. */
  addPunch: (id: string, input: ManualPunchInput) =>
    apiClient.post<{ punch: unknown; day: AttendanceDay | null; replay: boolean }>(`/hr/employees/${seg(id)}/punches`, input, WRITE),
  employeeFace: (id: string) => apiClient.get<{ face: FaceStatus }>(`/hr/employees/${seg(id)}/face`),
  /** Lets an enrolled person scan their face again in the app (new phone, changed look). */
  allowFaceReenrol: (id: string) => apiClient.post<{ face: FaceStatus }>(`/hr/employees/${seg(id)}/face/allow-reenrol`, {}, WRITE),

  /** Answers to the phone's attendance alarms for one IST day, newest first (HR: everyone; head: own team). */
  attendanceReasons: ({ date, team, cursor }: { date: string; team?: string; cursor?: string | null }) =>
    apiClient.get<Page<AttendanceReason>>(`/hr/attendance-reasons${qs({ date, team, cursor, limit: HR_PAGE_SIZE })}`),

  // ── Attendance fixes (HR/admin only, server-enforced) ──
  /** "Fix a day" requests still waiting, newest first. */
  pendingFixes: (cursor?: string | null) =>
    apiClient.get<Page<AttendanceFix>>(`/hr/corrections${qs({ status: 'pending', cursor, limit: HR_PAGE_SIZE })}`),
  /** `rev` is the request HR was shown: a changed one is refused (409), never decided blind. */
  decideFix: (id: string, decision: FixDecision, rev: number, note = '') =>
    apiClient.post<{ correction: AttendanceFix }>(`/hr/corrections/${seg(id)}/decide`, { decision, rev, note }, WRITE),
  /** Who changed what in HR, newest first. */
  history: (employee?: string, cursor?: string | null) =>
    apiClient.get<Page<HrHistoryItem>>(`/hr/history${qs({ employee, cursor, limit: HR_PAGE_SIZE })}`),
  heldPunches: (cursor?: string | null) =>
    apiClient.get<Page<HeldPunch>>(`/hr/punches/review${qs({ cursor, limit: HR_PAGE_SIZE })}`),
  /** A short-lived private link to the photo taken at a failed face check (404 when there is none). */
  heldPunchPhoto: (id: string) => apiClient.get<{ url: string }>(`/hr/punches/${seg(id)}/photo`),
  decideHeldPunch: (id: string, decision: HeldPunchDecision, note = '') =>
    apiClient.post<{ punch: HeldPunch }>(`/hr/punches/${seg(id)}/decide`, { decision, note }, WRITE),

  // ── Leave types (HR/admin see inactive ones too) ──
  listLeaveTypes: () => apiClient.get<Page<LeaveType>>('/hr/leave-types'),
  createLeaveType: (input: LeaveTypeInput) => apiClient.post<{ leaveType: LeaveType }>('/hr/leave-types', input, WRITE),
  /** CAS on rev: a stale screen gets 409, never a silent overwrite. */
  updateLeaveType: (id: string, rev: number, input: LeaveTypeInput, reason = '') =>
    apiClient.patch<{ leaveType: LeaveType }>(`/hr/leave-types/${seg(id)}`, { ...input, rev, reason }, WRITE),
  /** Creates CL / SL / EL / LOP where the code doesn't exist yet. Idempotent server-side. */
  seedDefaultLeaveTypes: () =>
    apiClient.post<{ created: LeaveType[]; types: LeaveType[] }>('/hr/leave-types/seed-defaults', {}, WRITE),
  /**
   * Hand out leave to every current employee: `{ year }` for the yearly types,
   * `{ month: 'YYYY-MM' }` for the monthly ones. Idempotent server-side (one
   * ledger row per employee/type/period), so pressing it twice adds nothing.
   */
  grantLeave: (period: { year: number } | { month: string }) =>
    apiClient.post<{ year?: number; month?: string; types: string[]; inserted: number }>('/hr/leave/grants', period, WRITE),

  /** Dry run: per person/type what closing `year` would carry and lapse. Writes nothing. */
  yearEndPreview: (year: number) => apiClient.get<YearEndPreview>(`/hr/leave/year-end/preview${qs({ year })}`),
  /** Idempotent server-side; refused (422) until the year has ended. */
  closeLeaveYear: (year: number) => apiClient.post<YearEndResult>('/hr/leave/year-end', { year }, WRITE),

  // ── Leave ──
  leaveInbox: (cursor?: string | null) =>
    apiClient.get<Page<LeaveRequest>>(`/hr/leave/inbox${qs({ cursor, limit: HR_PAGE_SIZE })}`),
  /** A rejection needs a reason (server rule: ≥ 3 characters). `rev` guards against a stale screen. */
  /** A 5-minute private link to an employee document (e.g. a medical certificate). */
  // ── Announcements ──
  listAnnouncements: (status: 'published' | 'archived', cursor: string | null) =>
    apiClient.get<Page<Announcement>>(`/hr/announcements${qs({ status, cursor, limit: HR_PAGE_SIZE })}`),
  /** Publishing sends the phone notification (once). */
  createAnnouncement: (input: AnnouncementInput) =>
    postForm<{ announcement: Announcement }>('/hr/announcements', announcementForm(input)),
  /** Editing never sends another notification. */
  updateAnnouncement: (id: string, input: Partial<AnnouncementInput>) =>
    postForm<{ announcement: Announcement }>(`/hr/announcements/${seg(id)}`, announcementForm(input), 'PATCH'),
  archiveAnnouncement: (id: string, archived: boolean) =>
    apiClient.post<{ announcement: Announcement }>(`/hr/announcements/${seg(id)}/${archived ? 'archive' : 'restore'}`, {}, WRITE),
  announcementSeen: (id: string) => apiClient.get<AnnouncementSeenReport>(`/hr/announcements/${seg(id)}/seen`),
  announcementFileUrl: (id: string) =>
    apiClient.get<{ url: string; fileName: string; mimeType: string }>(`/hr/announcements/${seg(id)}/attachment`),
  employeeDocuments: (id: string, cursor?: string | null) =>
    apiClient.get<Page<EmployeeDocument>>(`/hr/employees/${seg(id)}/documents${qs({ cursor, limit: 20 })}`),
  /** Multipart (field "file"); the server checks the real file type and size again. */
  uploadDocument: (id: string, file: File, kind: EmployeeDocumentKind, note = '') => {
    const form = new FormData();
    form.append('kind', kind);
    if (note) form.append('note', note);
    form.append('file', file);
    return postForm<{ document: EmployeeDocument }>(`/hr/employees/${seg(id)}/documents`, form);
  },
  documentUrl: (id: string) =>
    apiClient.get<{ url: string; fileName: string; mimeType: string; expiresInSeconds: number }>(`/hr/documents/${seg(id)}/url`),
  decideLeave: (id: string, decision: LeaveDecision, rev: number, note = '') =>
    apiClient.post<{ request: LeaveRequest; replay?: boolean }>(`/hr/leave/${seg(id)}/decide`, { decision, note, rev }, WRITE),
  employeeLeave: (id: string, cursor?: string | null) =>
    apiClient.get<Page<LeaveRequest>>(`/hr/employees/${seg(id)}/leave${qs({ cursor, limit: 20 })}`),
  /** Same clientRequestId again → the same request (replay), never two. */
  applyLeaveFor: (id: string, input: LeaveApplyInput) =>
    apiClient.post<{ request: LeaveRequest; replay: boolean }>(`/hr/employees/${seg(id)}/leave`, input, WRITE),
  /** HR may cancel any live request, approved ones too (the days go back to the balance). */
  cancelLeaveAsHr: (requestId: string, reason: string) =>
    apiClient.post<{ request: LeaveRequest }>(`/hr/leave/${seg(requestId)}/cancel`, { reason }, WRITE),
  adjustLeaveBalance: (id: string, input: LeaveAdjustInput) =>
    apiClient.post<unknown>(`/hr/employees/${seg(id)}/leave/adjust`, input, WRITE),
  // ── Leave early (one answer: the team head or HR) ──
  earlyLeaveInbox: (cursor?: string | null) =>
    apiClient.get<Page<EarlyLeaveRequest>>(`/hr/early-leave/inbox${qs({ cursor, limit: HR_PAGE_SIZE })}`),
  decideEarlyLeave: (id: string, decision: LeaveDecision, rev: number, note = '') =>
    apiClient.post<{ request: EarlyLeaveRequest; replay?: boolean }>(`/hr/early-leave/${seg(id)}/decide`, { decision, note, rev }, WRITE),
  employeeEarlyLeave: (id: string, cursor?: string | null) =>
    apiClient.get<Page<EarlyLeaveRequest>>(`/hr/employees/${seg(id)}/early-leave${qs({ cursor, limit: 20 })}`),
  cancelEarlyLeaveAsHr: (requestId: string, reason: string) =>
    apiClient.post<{ request: EarlyLeaveRequest }>(`/hr/early-leave/${seg(requestId)}/cancel`, { reason }, WRITE),
  // ── On-duty (same approvers as leave) ──
  onDutyInbox: (cursor?: string | null) =>
    apiClient.get<Page<OnDutyRequest>>(`/hr/on-duty/inbox${qs({ cursor, limit: HR_PAGE_SIZE })}`),
  decideOnDuty: (id: string, decision: LeaveDecision, rev: number, note = '') =>
    apiClient.post<{ request: OnDutyRequest; replay?: boolean }>(`/hr/on-duty/${seg(id)}/decide`, { decision, note, rev }, WRITE),
  /** One employee's work-from-home and on-duty requests, newest first. */
  employeeAway: (id: string, cursor?: string | null) =>
    apiClient.get<Page<OnDutyRequest>>(`/hr/employees/${seg(id)}/on-duty${qs({ cursor, limit: 20 })}`),
  addAwayFor: (id: string, input: AwayInput) =>
    apiClient.post<{ request: OnDutyRequest; replay: boolean }>(`/hr/employees/${seg(id)}/on-duty`, input, WRITE),
  cancelAwayAsHr: (requestId: string, reason: string) =>
    apiClient.post<{ request: OnDutyRequest }>(`/hr/on-duty/${seg(requestId)}/cancel`, { reason }, WRITE),
  employeeBalances: (id: string, year: number) =>
    apiClient.get<Page<LeaveBalance>>(`/hr/employees/${seg(id)}/leave/balances${qs({ year })}`),

  // ── Comp-off ──
  employeeCompOff: (id: string) => apiClient.get<CompOffSummary>(`/hr/employees/${seg(id)}/comp-off`),
  /** Same clientRequestId again → the first answer (replay), never a second row. */
  adjustCompOff: (id: string, input: CompOffAdjustInput) =>
    apiClient.post<{ entry: { id: string; workDate: string; deltaHalfDays: number }; replay: boolean; summary: CompOffSummary }>(
      `/hr/employees/${seg(id)}/comp-off`, input, WRITE,
    ),
  compOffBalances: () =>
    apiClient.get<{ enabled: boolean; items: CompOffBalanceRow[] }>('/hr/comp-off/balances'),
  /** Run tonight's comp-off job now (credit worked days off, reverse changed ones, expire old ones). Idempotent. */
  runCompOff: () =>
    apiClient.post<{ granted?: number; reversed?: number; lapsed?: number; skipped?: string }>('/hr/comp-off/run', {}, WRITE),

  // ── Payroll ──
  /** The month's run with its payslip rows, or null when it isn't prepared yet. */
  payrollRun: runOrNull,
  preparePayroll: (month: string) => apiClient.post<RunWrite & { created: boolean }>(`/hr/payroll/${seg(month)}/prepare`, {}, WRITE),
  recomputePayroll: (month: string, rev: number) => apiClient.post<RunWrite>(`/hr/payroll/${seg(month)}/recompute`, { rev }, WRITE),
  /** Lock = frozen and handed to admin for approval. */
  lockPayroll: (month: string, rev: number) => apiClient.post<RunWrite>(`/hr/payroll/${seg(month)}/lock`, { rev }, WRITE),
  unlockPayroll: (month: string, rev: number, reason: string) =>
    apiClient.post<RunWrite>(`/hr/payroll/${seg(month)}/unlock`, { rev, reason }, WRITE),
  /** Admin only (server-enforced); the server re-checks rev and the inputs fingerprint. */
  approvePayroll: (month: string, rev: number, fingerprint: string) =>
    apiClient.post<RunWrite & { replay: boolean }>(`/hr/payroll/${seg(month)}/approve`, { rev, fingerprint }, WRITE),
  /** Admin only: retry the salary payment requests that are still missing. */
  createPayouts: (month: string) => apiClient.post<{ payouts: unknown }>(`/hr/payroll/${seg(month)}/payouts`, {}, WRITE),
  /** Admin only: back to draft, only while no payment request was raised. */
  reopenPayroll: (month: string, rev: number, reason: string) =>
    apiClient.post<RunWrite>(`/hr/payroll/${seg(month)}/reopen`, { rev, reason }, WRITE),
  /** HR sees unreleased months too (server decides). Newest month first, keyset. */
  employeePayslips: (employeeId: string, cursor?: string | null) =>
    apiClient.get<Page<PayslipRow>>(`/hr/employees/${seg(employeeId)}/payslips${qs({ cursor, limit: 12 })}`),
  adjustments: (month: string) => apiClient.get<Page<PayrollAdjustment>>(`/hr/payroll/${seg(month)}/adjustments`),
  /**
   * A one-off line (bonus, advance recovery…). `amountPaise` is the only money
   * HR types; the payslip totals are recomputed by the server. Draft months
   * only (409 otherwise). Same clientRequestId again → the same line.
   */
  addAdjustment: (month: string, input: PayrollAdjustmentInput) =>
    apiClient.post<{ adjustment: PayrollAdjustment; replay: boolean }>(`/hr/payroll/${seg(month)}/adjustments`, input, WRITE),
  /** Marks the line removed (kept for the audit trail, never deleted). */
  cancelAdjustment: (id: string, reason: string) =>
    apiClient.post<{ adjustment: PayrollAdjustment }>(`/hr/adjustments/${seg(id)}/cancel`, { reason }, WRITE),
  payslip: (employeeId: string, id: string) =>
    apiClient.get<{ payslip: Payslip }>(`/hr/employees/${seg(employeeId)}/payslips/${seg(id)}`),

  // ── Salary ──
  salaryRows: (employeeId: string, cursor?: string | null) =>
    apiClient.get<Page<SalaryStructure>>(`/hr/employees/${seg(employeeId)}/salary${qs({ cursor, limit: 20 })}`),
  /** Same month + same figures again → the same row (replay). Different figures → 409. */
  addSalary: (employeeId: string, input: SalaryInput) =>
    apiClient.post<{ structure: SalaryStructure; replay: boolean }>(`/hr/employees/${seg(employeeId)}/salary`, input, WRITE),
};

export type HrApi = typeof hrApi;

/** Opened as a plain link: the browser downloads it with the session cookie. */
export const payslipPdfUrl = (employeeId: string, id: string): string =>
  `/api/v1/hr/employees/${seg(employeeId)}/payslips/${seg(id)}/pdf`;
