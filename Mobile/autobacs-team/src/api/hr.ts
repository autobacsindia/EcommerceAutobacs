/**
 * The typed HR API the screens use. One interface, two implementations: the
 * real one below (talks to /api/v1) and the demo one in mock.ts (sample people
 * only, for previews while the backend branches are unmerged).
 */
import { withClockSkew } from '../punch/dayClock';
import { statementFileName } from '../lib/payDocs';
import type { Http } from './http';
import type { PickedFile } from '../lib/certificate';
import type {
  AppCapabilities,
  NotificationPage,
  Announcement,
  AnnouncementPage,
  Decision,
  EmployeeDocument,
  Holiday,
  TeamCalendar,
  TodayGroup,
  TodayPerson,
  TodaySummary,
  PushRegistration,
  AttendanceStatus,
  Challenge,
  ChallengePurpose,
  Correction,
  DayDetail,
  ReviewPunch,
  SalaryStructure,
  CorrectionInput,
  Employee,
  FaceStatus,
  Frame,
  LeaveBalance,
  CompOffSummary,
  LeaveInput,
  TeamClashPreview,
  LeaveRequest,
  EarlyLeaveInput,
  EarlyLeaveOptions,
  EarlyLeaveRequest,
  OnDutyInput,
  OnDutyRequest,
  LoginResult,
  MonthView,
  Page,
  Payslip,
  PayslipSummary,
  PayslipAttendance,
  PayslipLine,
  PunchInput,
  PunchResult,
  AlarmAnswer,
  AlarmAnswerInput,
  StaffRow,
  StaffPayslipRow,
} from './types';

export interface HrApi {
  login(identifier: string, password: string): Promise<LoginResult>;
  /** Finishes "Sign in with Google": the one-time code plus the secret this phone started with. */
  loginWithGoogle(code: string, verifier: string): Promise<LoginResult>;
  logout(): Promise<void>;
  me(): Promise<Employee>;
  status(): Promise<AttendanceStatus>;
  month(month: string): Promise<MonthView>;
  /** One day in full. `employeeId` = someone else's (HR, or their team head). */
  attendanceDay(date: string, employeeId?: string): Promise<DayDetail>;
  /** One leave request: my own, or one I may decide. */
  leaveRequest(id: string): Promise<LeaveRequest>;
  onDutyRequest(id: string): Promise<OnDutyRequest>;
  challenge(purpose: ChallengePurpose): Promise<Challenge>;
  consent(version: string, deviceId: string): Promise<FaceStatus>;
  enrol(challengeId: string, frames: Frame[], deviceId: string): Promise<FaceStatus>;
  /** Withdraw face consent: the server deletes my face template. Set up again any time. */
  withdrawFace(): Promise<FaceStatus>;
  punch(input: PunchInput): Promise<PunchResult>;
  requestReview(clientPunchId: string, frame: Frame): Promise<PunchResult>;
  /** Answer an attendance alarm (idempotent on clientId). */
  submitAlarmAnswer(input: AlarmAnswerInput): Promise<{ reason: AlarmAnswer; replay: boolean }>;
  corrections(): Promise<Page<Correction>>;
  createCorrection(input: CorrectionInput): Promise<{ correction: Correction; replay: boolean }>;
  /** Withdraw my own fix-day request while it is still pending (409 once HR decided). */
  cancelCorrection(id: string): Promise<Correction>;
  leaveBalances(year: number): Promise<LeaveBalance[]>;
  /** My comp-off: balance and each worked day off with its use-by date. */
  myCompOff(): Promise<CompOffSummary>;
  myLeave(cursor?: string | null): Promise<Page<LeaveRequest>>;
  applyLeave(input: LeaveInput): Promise<{ request: LeaveRequest; replay: boolean }>;
  /** Before submit: is anyone else in my team off on these days? The server re-decides at submit. */
  leaveTeamClash(input: Omit<LeaveInput, 'clientRequestId' | 'reason'>): Promise<TeamClashPreview>;
  cancelLeave(id: string): Promise<void>;
  /** Attach a medical certificate (photo or PDF) to one of my waiting requests. */
  attachLeaveCertificate(id: string, file: PickedFile): Promise<LeaveRequest>;
  /** On-duty: working away from the office (counts as present once approved). */
  earlyLeaveOptions(date: string): Promise<EarlyLeaveOptions>;
  earlyLeaveRequest(id: string): Promise<EarlyLeaveRequest>;
  myEarlyLeave(cursor?: string | null): Promise<Page<EarlyLeaveRequest>>;
  applyEarlyLeave(input: EarlyLeaveInput): Promise<{ request: EarlyLeaveRequest; replay: boolean }>;
  cancelEarlyLeave(id: string): Promise<void>;
  myOnDuty(cursor?: string | null): Promise<Page<OnDutyRequest>>;
  applyOnDuty(input: OnDutyInput): Promise<{ request: OnDutyRequest; replay: boolean }>;
  cancelOnDuty(id: string): Promise<void>;
  payslips(cursor?: string): Promise<Page<PayslipSummary>>;
  payslip(id: string): Promise<Payslip>;
  /** Downloads the released payslip PDF to a local file; returns its uri. */
  payslipPdf(id: string): Promise<string>;
  /** Financial years ('2025-26') that have a released payslip, newest first. */
  salaryStatementYears(): Promise<string[]>;
  /** Downloads the yearly salary statement PDF (April–March) to a local file; returns its uri. */
  salaryStatementPdf(fy: string): Promise<string>;
  /** My salary rows, newest first (the first is the one in force). */
  mySalary(): Promise<Page<SalaryStructure>>;

  // profile
  capabilities(): Promise<AppCapabilities>;
  documents(employeeId: string, cursor?: string | null): Promise<Page<EmployeeDocument>>;
  /** A short-lived (5 min) link to open one document. */
  documentUrl(docId: string): Promise<{ url: string; fileName: string; mimeType: string }>;
  holidays(year: number): Promise<Holiday[]>;
  registerPush(input: PushRegistration): Promise<void>;
  unregisterPush(deviceId: string): Promise<void>;
  /** My notification list, newest first (keyset cursor). */
  notifications(cursor?: string | null): Promise<NotificationPage>;
  unreadCount(): Promise<number>;
  /** No ids = mark all read. Returns the new unread count. */
  markNotificationsRead(ids?: string[]): Promise<number>;
  /** HR notices aimed at me: pinned first, then newest (keyset cursor). */
  announcements(cursor?: string | null): Promise<AnnouncementPage>;
  announcementsUnread(): Promise<number>;
  announcement(id: string): Promise<Announcement>;
  /** Opening a notice marks it seen. Returns the new unread count. */
  markAnnouncementSeen(id: string): Promise<number>;
  /** A short-lived (5 min) link to the notice's PDF or photo. */
  announcementFileUrl(id: string): Promise<{ url: string; fileName: string; mimeType: string }>;

  // approvals — every decision is the server's; the app never assumes it worked
  leaveInbox(cursor?: string | null): Promise<Page<LeaveRequest>>;
  decideLeave(id: string, decision: Decision, note: string, rev: number | undefined): Promise<LeaveRequest>;
  /** On-duty waiting for me (same people as the leave inbox). */
  earlyLeaveInbox(cursor?: string | null): Promise<Page<EarlyLeaveRequest>>;
  decideEarlyLeave(id: string, decision: Decision, note: string, rev: number | undefined): Promise<EarlyLeaveRequest>;
  onDutyInbox(cursor?: string | null): Promise<Page<OnDutyRequest>>;
  decideOnDuty(id: string, decision: Decision, note: string, rev: number | undefined): Promise<OnDutyRequest>;
  pendingCorrections(cursor?: string | null): Promise<Page<Correction>>;
  decideCorrection(id: string, decision: Decision, note: string, rev: number | undefined): Promise<void>;
  /** Name + code for one employee (HR sees all; used to label fix-day requests). */
  employeeName(employeeId: string): Promise<{ name: string; employeeCode: string }>;
  /** HR: clock-ins held for a look (face not matched, late offline, location jump). */
  reviewPunches(cursor?: string | null): Promise<Page<ReviewPunch>>;
  /** HR: a short-lived link to the photo taken at that clock-in (404 = none kept). */
  reviewPhoto(punchId: string): Promise<{ url: string }>;
  decidePunch(punchId: string, decision: Decision, note: string): Promise<void>;

  // team views — the server decides whose names come back
  teamCalendar(from: string, to: string): Promise<TeamCalendar>;
  todaySummary(team?: string): Promise<TodaySummary>;
  todayPeople(group: TodayGroup, cursor?: string | null, team?: string): Promise<Page<TodayPerson>>;

  // HR: everyone's records, read-only (the server answers 403/404 to anyone else)
  staffList(filter: StaffFilter, cursor?: string | null): Promise<Page<StaffRow>>;
  staffMember(employeeId: string): Promise<Employee>;
  staffMonth(employeeId: string, month: string): Promise<MonthView>;
  staffFace(employeeId: string): Promise<FaceStatus>;
  staffLeaveBalances(employeeId: string, year: number): Promise<LeaveBalance[]>;
  staffLeave(employeeId: string, cursor?: string | null): Promise<Page<LeaveRequest>>;
  staffSalary(employeeId: string, cursor?: string | null): Promise<Page<SalaryStructure>>;
  staffPayslips(employeeId: string, cursor?: string | null): Promise<Page<StaffPayslipRow>>;
  /** Downloads one person's payslip PDF to a local file; returns its uri. */
  staffPayslipPdf(employeeId: string, payslipId: string): Promise<string>;
}

const enc = encodeURIComponent;

/** One page of a list. `path` already has its `?limit=`; the server's cursor is added for the next page. */
export async function listPage<T>(http: Pick<Http, 'get'>, path: string, cursor?: string | null): Promise<Page<T>> {
  const r = await http.get<Partial<Page<T>>>(`${path}${cursor ? `&cursor=${enc(cursor)}` : ''}`);
  return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
}

/** A payslip as the payroll branch serves it (list rows have no lines). */
export type RawPayslip = {
  id: string;
  number: string;
  month: string;
  kind: 'monthly' | 'final_settlement';
  grossPaise: number;
  deductionsPaise: number;
  netPaise: number;
  attendance?: PayslipAttendance;
  lines?: { code?: string; label: string; kind: 'earning' | 'deduction' | 'employer'; amountPaise: number; calc?: string }[];
  releasedAt?: string | null;
};

function summary(r: RawPayslip): PayslipSummary {
  return {
    id: r.id,
    number: r.number,
    month: r.month,
    kind: r.kind === 'final_settlement' ? 'final_settlement' : 'monthly',
    grossPaise: r.grossPaise,
    deductionsPaise: r.deductionsPaise,
    netPaise: r.netPaise,
  };
}

/** HR list rows keep `released` (drafts are visible to HR only). */
export function toStaffPayslipPage(raw: Page<RawPayslip & { released?: boolean }>): Page<StaffPayslipRow> {
  return {
    items: (raw.items ?? []).map((r) => ({ ...summary(r), released: r.released ?? !!r.releasedAt })),
    nextCursor: raw.nextCursor ?? null,
  };
}

/** `status` as the HR panel filters it; left out = everyone who works here now. */
export type StaffFilter = { q?: string; team?: string; status?: 'current' | 'onboarding' | 'exited' | 'all' };

/** `?q=…&team=…&status=…&limit=25&cursor=…`, leaving out empty values. */
export function staffListQuery(filter: StaffFilter, cursor?: string | null): string {
  const q = new URLSearchParams();
  const words = (filter.q ?? '').trim().slice(0, 60);
  if (words) q.set('q', words);
  if (filter.team) q.set('team', filter.team);
  if (filter.status && filter.status !== 'current') q.set('status', filter.status);
  q.set('limit', '25');
  if (cursor) q.set('cursor', cursor);
  return q.toString();
}

export function toPayslipPage(raw: Page<RawPayslip>): Page<PayslipSummary> {
  return { items: (raw.items ?? []).map(summary), nextCursor: raw.nextCursor ?? null };
}

/** Employer-only lines (e.g. employer PF) are not part of take-home, so they are left out. */
export function toPayslip(r: RawPayslip): Payslip {
  const line = (l: NonNullable<RawPayslip['lines']>[number]): PayslipLine => ({
    label: l.label,
    amountPaise: l.amountPaise,
    ...(l.calc ? { note: l.calc } : {}),
  });
  const lines = r.lines ?? [];
  return {
    ...summary(r),
    earnings: lines.filter((l) => l.kind === 'earning').map(line),
    deductions: lines.filter((l) => l.kind === 'deduction').map(line),
    attendance: r.attendance ?? {},
    releasedAt: r.releasedAt ?? null,
  };
}

/** Reads a file on the phone's disk into memory. Injected so the logic stays testable. */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

/**
 * One file as a multipart part, for the phone.
 *
 * Expo's `fetch` (the global one since SDK 52) does NOT accept React Native's
 * old `{ uri, name, type }` part: it throws before anything is sent, which the
 * app then showed as "No internet". It accepts a part that carries its own
 * bytes, so that is what this builds. `bytes` is read only when the request is
 * sent.
 */
export function filePart(uri: string, name: string, type: string, readFile: ReadFile): Blob {
  return { name, type, bytes: () => readFile(uri) } as unknown as Blob;
}

/** Turn local frames into multipart parts (React Native and web). */
export async function appendFrames(form: FormData, frames: Frame[], isWeb: boolean, readFile: ReadFile): Promise<void> {
  let i = 0;
  for (const f of frames) {
    i += 1;
    const name = `frame-${i}.jpg`;
    if (isWeb) {
      const blob = await (await fetch(f.uri)).blob();
      form.append('frames', blob, name);
    } else {
      form.append('frames', filePart(f.uri, name, f.mimeType, readFile));
    }
  }
}

export function punchForm(input: PunchInput): FormData {
  const form = new FormData();
  const put = (k: string, v: string | number | boolean | null | undefined) => {
    if (v !== null && v !== undefined) form.append(k, String(v));
  };
  put('clientPunchId', input.clientPunchId);
  put('type', input.type);
  put('lat', input.lat);
  put('lng', input.lng);
  put('accuracyM', input.accuracyM);
  put('mocked', input.mocked);
  put('deviceId', input.deviceId);
  put('platform', input.platform);
  put('offline', input.offline);
  if (input.offline) put('at', input.at);
  put('challengeId', input.challengeId);
  if (input.type === 'break_start') put('breakKind', input.breakKind);
  // expo-camera returns un-mirrored pictures; say so explicitly.
  put('mirrored', false);
  return form;
}

type Deps = {
  http: Http;
  isWeb: boolean;
  /** Reads a local file for an upload (phone only; the web build uses blobs). */
  readFile: ReadFile;
  downloadPdf: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
  baseUrl: string;
};

export function createHrApi({ http, isWeb, readFile, downloadPdf, baseUrl }: Deps): HrApi {
  return {
    async login(identifier, password) {
      // Same staff login as the panel: email, or a company-account username.
      const r = await http.request<LoginResult & { accessToken?: string; refreshToken?: string }>('/auth/login', {
        method: 'POST',
        body: { email: identifier.trim(), password },
        noAuthRetry: true,
      });
      await http.setTokens({
        accessToken: r.accessToken ?? null,
        refreshToken: r.refreshToken ?? null,
        signedIn: true,
      });
      return r;
    },
    async loginWithGoogle(code, verifier) {
      const r = await http.request<LoginResult & { accessToken?: string; refreshToken?: string }>('/auth/google/app/exchange', {
        method: 'POST',
        body: { code, verifier },
        noAuthRetry: true,
      });
      // No Bearer pair means no session: never mark the phone signed in on a half answer.
      if (!r.accessToken || !r.refreshToken) throw new Error('Google sign-in did not finish. Please try again.');
      await http.setTokens({ accessToken: r.accessToken, refreshToken: r.refreshToken, signedIn: true });
      return r;
    },
    logout: () => http.logout(),
    me: async () => (await http.get<{ employee: Employee }>('/hr/me')).employee,
    status: async () => withClockSkew(await http.get<AttendanceStatus>('/hr/me/attendance/status'), Date.now()),
    month: (month) => http.get<MonthView>(`/hr/me/attendance?month=${encodeURIComponent(month)}`),
    attendanceDay: (date, employeeId) =>
      http.get<DayDetail>(employeeId ? `/hr/employees/${enc(employeeId)}/attendance/${enc(date)}` : `/hr/me/attendance/${enc(date)}`),
    leaveRequest: async (id) => (await http.get<{ request: LeaveRequest }>(`/hr/leave/${enc(id)}`)).request,
    onDutyRequest: async (id) => (await http.get<{ request: OnDutyRequest }>(`/hr/on-duty/${enc(id)}`)).request,
    challenge: async (purpose) =>
      // `poses`: this app knows the three-photo set-up (an older server ignores it).
      (await http.post<{ challenge: Challenge }>('/hr/me/face/challenge', { purpose, poses: purpose === 'enrol' })).challenge,
    consent: async (version, deviceId) =>
      (await http.post<{ face: FaceStatus }>('/hr/me/face/consent', { version, deviceId })).face,
    async enrol(challengeId, frames, deviceId) {
      const form = new FormData();
      form.append('challengeId', challengeId);
      form.append('deviceId', deviceId);
      form.append('mirrored', 'false');
      await appendFrames(form, frames, isWeb, readFile);
      return (await http.upload<{ face: FaceStatus }>('/hr/me/face/enrol', form)).face;
    },
    withdrawFace: async () => (await http.del<{ face: FaceStatus }>('/hr/me/face')).face,
    async punch(input) {
      const form = punchForm(input);
      await appendFrames(form, input.frames, isWeb, readFile);
      return http.upload<PunchResult>('/hr/me/punches', form);
    },
    async requestReview(clientPunchId, frame) {
      const form = new FormData();
      await appendFrames(form, [frame], isWeb, readFile);
      return http.upload<PunchResult>(`/hr/me/punches/${encodeURIComponent(clientPunchId)}/review`, form);
    },
    submitAlarmAnswer: (input) => http.post<{ reason: AlarmAnswer; replay: boolean }>('/hr/me/attendance-reasons', input),
    corrections: () => http.get<Page<Correction>>('/hr/me/corrections'),
    cancelCorrection: async (id) =>
      (await http.post<{ correction: Correction }>(`/hr/me/corrections/${enc(id)}/cancel`)).correction,
    createCorrection: (input) => http.post<{ correction: Correction; replay: boolean }>('/hr/me/corrections', input),
    leaveBalances: async (year) => (await http.get<Page<LeaveBalance>>(`/hr/me/leave/balances?year=${year}`)).items,
    myCompOff: async () => {
      const r = await http.get<Partial<CompOffSummary>>('/hr/me/comp-off');
      return {
        enabled: !!r.enabled, leaveType: r.leaveType, expiryDays: r.expiryDays ?? 60, balance: r.balance ?? 0, pending: r.pending ?? 0, available: r.available ?? 0, credits: r.credits ?? [],
      };
    },
    myLeave: (cursor) => http.get<Page<LeaveRequest>>(`/hr/me/leave${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
    applyLeave: (input) => http.post<{ request: LeaveRequest; replay: boolean }>('/hr/me/leave', input),
    leaveTeamClash: (input) => {
      const q = new URLSearchParams({ leaveType: input.leaveType, from: input.from, to: input.to });
      if (input.firstHalfOnly) q.set('firstHalfOnly', 'true');
      if (input.secondHalfOnly) q.set('secondHalfOnly', 'true');
      return http.get<TeamClashPreview>(`/hr/me/leave/team-clash?${q.toString()}`);
    },
    cancelLeave: async (id) => {
      await http.post(`/hr/me/leave/${encodeURIComponent(id)}/cancel`);
    },
    async attachLeaveCertificate(id, file) {
      const form = new FormData();
      if (isWeb) {
        form.append('file', await (await fetch(file.uri)).blob(), file.name);
      } else {
        form.append('file', filePart(file.uri, file.name, file.mimeType, readFile));
      }
      return (await http.upload<{ request: LeaveRequest }>(`/hr/me/leave/${encodeURIComponent(id)}/certificate`, form)).request;
    },
    earlyLeaveOptions: async (date) => (await http.get<{ options: EarlyLeaveOptions }>(`/hr/me/early-leave/options?date=${enc(date)}`)).options,
    earlyLeaveRequest: async (id) => (await http.get<{ request: EarlyLeaveRequest }>(`/hr/early-leave/${enc(id)}`)).request,
    myEarlyLeave: (cursor) => listPage<EarlyLeaveRequest>(http, '/hr/me/early-leave?limit=20', cursor),
    applyEarlyLeave: (input) => http.post<{ request: EarlyLeaveRequest; replay: boolean }>('/hr/me/early-leave', input),
    cancelEarlyLeave: async (id) => {
      await http.post(`/hr/me/early-leave/${enc(id)}/cancel`);
    },
    earlyLeaveInbox: (cursor) => listPage<EarlyLeaveRequest>(http, '/hr/early-leave/inbox?limit=50', cursor),
    decideEarlyLeave: async (id, decision, note, rev) =>
      (await http.post<{ request: EarlyLeaveRequest }>(`/hr/early-leave/${enc(id)}/decide`, { decision, note, rev })).request,
    myOnDuty: async (cursor) => {
      const r = await http.get<Page<OnDutyRequest>>(`/hr/me/on-duty?limit=20${cursor ? `&cursor=${enc(cursor)}` : ''}`);
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
    },
    applyOnDuty: (input) => http.post<{ request: OnDutyRequest; replay: boolean }>('/hr/me/on-duty', input),
    cancelOnDuty: async (id) => {
      await http.post(`/hr/me/on-duty/${enc(id)}/cancel`);
    },
    payslips: async (cursor) =>
      toPayslipPage(await http.get<Page<RawPayslip>>(`/hr/me/payslips?limit=24${cursor ? `&cursor=${enc(cursor)}` : ''}`)),
    payslip: async (id) => toPayslip((await http.get<{ payslip: RawPayslip }>(`/hr/me/payslips/${enc(id)}`)).payslip),
    async payslipPdf(id) {
      return downloadPdf(`${baseUrl}/hr/me/payslips/${enc(id)}/pdf`, await http.authHeader(), `payslip-${id}.pdf`);
    },
    salaryStatementYears: async () => (await http.get<{ years?: string[] }>('/hr/me/salary-statement')).years ?? [],
    async salaryStatementPdf(fy) {
      return downloadPdf(`${baseUrl}/hr/me/salary-statement/${enc(fy)}/pdf`, await http.authHeader(), statementFileName(fy));
    },
    mySalary: async () => {
      const r = await http.get<Page<SalaryStructure>>('/hr/me/salary?limit=5');
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
    },

    capabilities: () => http.get<AppCapabilities>('/hr/me/app'),
    documents: (employeeId, cursor) => listPage<EmployeeDocument>(http, `/hr/employees/${enc(employeeId)}/documents?limit=25`, cursor),
    documentUrl: (docId) => http.get<{ url: string; fileName: string; mimeType: string }>(`/hr/documents/${enc(docId)}/url`),
    holidays: async (year) => (await http.get<Page<Holiday>>(`/hr/holidays?year=${year}&limit=50`)).items,
    registerPush: async (input) => {
      await http.put('/hr/me/push-token', input);
    },
    unregisterPush: async (deviceId) => {
      await http.del('/hr/me/push-token', { deviceId });
    },
    notifications: (cursor) =>
      http.get<NotificationPage>(`/hr/me/notifications?limit=20${cursor ? `&cursor=${enc(cursor)}` : ''}`),
    unreadCount: async () => (await http.get<{ unread: number }>('/hr/me/notifications/unread-count')).unread,
    markNotificationsRead: async (ids) =>
      (await http.post<{ unread: number }>('/hr/me/notifications/read', ids ? { ids } : {})).unread,
    announcements: (cursor) =>
      http.get<AnnouncementPage>(`/hr/me/announcements?limit=20${cursor ? `&cursor=${enc(cursor)}` : ''}`),
    announcementsUnread: async () => (await http.get<{ unread: number }>('/hr/me/announcements/unread-count')).unread,
    announcement: async (id) => (await http.get<{ announcement: Announcement }>(`/hr/me/announcements/${enc(id)}`)).announcement,
    markAnnouncementSeen: async (id) => (await http.post<{ unread: number }>(`/hr/me/announcements/${enc(id)}/seen`, {})).unread,
    announcementFileUrl: (id) =>
      http.get<{ url: string; fileName: string; mimeType: string }>(`/hr/me/announcements/${enc(id)}/attachment`),

    leaveInbox: (cursor) => listPage<LeaveRequest>(http, '/hr/leave/inbox?limit=50', cursor),
    onDutyInbox: (cursor) => listPage<OnDutyRequest>(http, '/hr/on-duty/inbox?limit=50', cursor),
    decideOnDuty: async (id, decision, note, rev) =>
      (await http.post<{ request: OnDutyRequest }>(`/hr/on-duty/${enc(id)}/decide`, { decision, note, rev })).request,
    decideLeave: async (id, decision, note, rev) =>
      (await http.post<{ request: LeaveRequest }>(`/hr/leave/${enc(id)}/decide`, { decision, note, rev })).request,
    pendingCorrections: (cursor) => listPage<Correction>(http, '/hr/corrections?status=pending&limit=50', cursor),
    decideCorrection: async (id, decision, note, rev) => {
      // The corrections route speaks 'approve' | 'reject'.
      await http.post(`/hr/corrections/${enc(id)}/decide`, { decision: decision === 'approved' ? 'approve' : 'reject', note, rev });
    },
    employeeName: async (employeeId) => {
      const { employee } = await http.get<{ employee: { name: string; employeeCode: string } }>(`/hr/employees/${enc(employeeId)}`);
      return { name: employee.name, employeeCode: employee.employeeCode };
    },
    reviewPunches: (cursor) => listPage<ReviewPunch>(http, '/hr/punches/review?limit=50', cursor),
    reviewPhoto: (punchId) => http.get<{ url: string }>(`/hr/punches/${enc(punchId)}/photo`),
    decidePunch: async (punchId, decision, note) => {
      // This route speaks 'accept' | 'reject'; the server answers 409 if already decided.
      await http.post(`/hr/punches/${enc(punchId)}/decide`, { decision: decision === 'approved' ? 'accept' : 'reject', note });
    },

    teamCalendar: (from, to) => http.get<TeamCalendar>(`/hr/team/calendar?from=${enc(from)}&to=${enc(to)}`),
    todaySummary: (team) => http.get<TodaySummary>(`/hr/team/today${team ? `?team=${enc(team)}` : ''}`),
    todayPeople: async (group, cursor, team) => {
      const r = await http.get<Page<TodayPerson>>(
        `/hr/team/today/people?group=${enc(group)}&limit=50${team ? `&team=${enc(team)}` : ''}${cursor ? `&cursor=${enc(cursor)}` : ''}`,
      );
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
    },

    staffList: async (filter, cursor) => {
      const r = await http.get<Page<StaffRow>>(`/hr/employees?${staffListQuery(filter, cursor)}`);
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
    },
    staffMember: async (id) => (await http.get<{ employee: Employee }>(`/hr/employees/${enc(id)}`)).employee,
    staffMonth: (id, month) => http.get<MonthView>(`/hr/employees/${enc(id)}/attendance?month=${enc(month)}`),
    staffFace: async (id) => (await http.get<{ face: FaceStatus }>(`/hr/employees/${enc(id)}/face`)).face,
    staffLeaveBalances: async (id, year) =>
      (await http.get<Page<LeaveBalance>>(`/hr/employees/${enc(id)}/leave/balances?year=${year}`)).items ?? [],
    staffLeave: async (id, cursor) => {
      const r = await http.get<Page<LeaveRequest>>(`/hr/employees/${enc(id)}/leave?limit=20${cursor ? `&cursor=${enc(cursor)}` : ''}`);
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null };
    },
    staffSalary: (id, cursor) => listPage<SalaryStructure>(http, `/hr/employees/${enc(id)}/salary?limit=20`, cursor),
    staffPayslips: async (id, cursor) =>
      toStaffPayslipPage(await http.get<Page<RawPayslip>>(`/hr/employees/${enc(id)}/payslips?limit=12${cursor ? `&cursor=${enc(cursor)}` : ''}`)),
    async staffPayslipPdf(id, payslipId) {
      return downloadPdf(
        `${baseUrl}/hr/employees/${enc(id)}/payslips/${enc(payslipId)}/pdf`,
        await http.authHeader(),
        `payslip-${id}-${payslipId}.pdf`,
      );
    },
  };
}
