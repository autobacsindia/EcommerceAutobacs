/**
 * What HR and admin may do for other people: the same /hr routes, fields and limits as the
 * HR panel on the website. The server checks who is asking on every call (HR or admin only,
 * except the attendance board and alarm answers, which a team head may read for their team).
 */
import { filePart, listPage, type ReadFile } from './hr';
import type { Http } from './http';
import type { PickedFile } from '../lib/certificate';
import type {
  CompOffBalanceRow, Employee, EmployeeDevice, EmployeeDocument, EmployeeInput, FaceStatus, HolidayRecord, HrAnnouncement, HrHistoryRow, HrShift, HrSite,
  LeaveRequest, LeaveType, EarlyLeaveRequest, OnDutyRequest, OnDutySession, Page, PunchType, SalaryInput, SalaryStructure, SeenReport, StaffLogin, AlarmAnswerRow, TodayRow,
} from './types';

const enc = encodeURIComponent;

export type ManualPunchInput = { clientPunchId: string; type: PunchType; date: string; at: string; note: string };
export type StaffLeaveInput = { clientRequestId: string; leaveType: string; from: string; to: string; firstHalfOnly: boolean; secondHalfOnly: boolean; reason: string };
export type LeaveAdjustInput = { leaveType: string; year: number; deltaHalfDays: number; reason: string; clientRequestId: string };
export type HomeInput = { clientRequestId: string; kind: 'work_from_home'; from: string; to: string; session: OnDutySession; reason: string };
export type AudienceInput = { mode: 'all' | 'teams' | 'people'; teams?: string[]; employees?: string[] };
export type AnnouncementInput = { title: string; body: string; pinned: boolean; audience: AudienceInput; file: PickedFile | null; removeAttachment?: boolean };

export interface StaffAdminApi {
  // login, phones, face, joining checklist
  login(employeeId: string): Promise<StaffLogin | null>;
  searchLogins(q: string): Promise<StaffLogin[]>;
  /** user null = unlink. `rev` is the profile version on screen (409 when someone changed it since). */
  setLogin(employeeId: string, rev: number, user: string | null): Promise<{ employee: Employee; login: StaffLogin | null }>;
  devices(employeeId: string): Promise<EmployeeDevice[]>;
  approveDevice(employeeId: string, deviceId: string): Promise<void>;
  allowFaceAgain(employeeId: string): Promise<FaceStatus>;
  setOnboarding(employeeId: string, key: string, done: boolean): Promise<Employee>;

  // attendance, leave and home days for someone
  addPunch(employeeId: string, input: ManualPunchInput): Promise<void>;
  leaveTypes(): Promise<LeaveType[]>;
  applyLeave(employeeId: string, input: StaffLeaveInput): Promise<LeaveRequest>;
  adjustLeave(employeeId: string, input: LeaveAdjustInput): Promise<void>;
  cancelLeave(requestId: string, reason: string): Promise<void>;
  away(employeeId: string, cursor?: string | null): Promise<Page<OnDutyRequest>>;
  addHomeDays(employeeId: string, input: HomeInput): Promise<OnDutyRequest>;
  cancelAway(requestId: string, reason: string): Promise<void>;
  earlyLeave(employeeId: string, cursor?: string | null): Promise<Page<EarlyLeaveRequest>>;
  cancelEarlyLeave(requestId: string, reason: string): Promise<void>;

  // the profile
  shifts(): Promise<HrShift[]>;
  sites(): Promise<HrSite[]>;
  createEmployee(input: EmployeeInput): Promise<Employee>;
  updateEmployee(employeeId: string, rev: number, input: EmployeeInput): Promise<Employee>;
  /** The same month with the same figures again answers with the saved one; other figures are refused. */
  addSalary(employeeId: string, input: SalaryInput): Promise<SalaryStructure>;
  uploadDocument(employeeId: string, kind: string, note: string, file: PickedFile): Promise<EmployeeDocument>;

  // everyone
  /** The year's holidays WITH the company-wide home days. */
  holidays(year: number): Promise<HolidayRecord[]>;
  todayBoard(team: string, cursor?: string | null): Promise<Page<TodayRow> & { date: string }>;
  alarmAnswers(date: string, team: string, cursor?: string | null): Promise<Page<AlarmAnswerRow>>;
  /** Who changed what in HR, newest first: everyone's (null) or one person's. */
  history(employeeId: string | null, cursor?: string | null): Promise<Page<HrHistoryRow>>;
  compOffBalances(): Promise<{ enabled: boolean; items: CompOffBalanceRow[] }>;

  // announcements
  announcements(status: 'published' | 'archived', cursor?: string | null): Promise<Page<HrAnnouncement>>;
  createAnnouncement(input: AnnouncementInput): Promise<HrAnnouncement>;
  updateAnnouncement(id: string, input: AnnouncementInput): Promise<HrAnnouncement>;
  archiveAnnouncement(id: string, archived: boolean): Promise<HrAnnouncement>;
  seenReport(id: string): Promise<SeenReport>;
  announcementFile(id: string): Promise<{ url: string }>;
}

type Deps = { http: Http; isWeb: boolean; readFile: ReadFile };

/** Puts one picked file on a form, the way each platform accepts it (see hr.ts filePart). */
async function putFile(form: FormData, file: PickedFile, { isWeb, readFile }: Omit<Deps, 'http'>): Promise<void> {
  if (isWeb) form.append('file', await (await fetch(file.uri)).blob(), file.name);
  else form.append('file', filePart(file.uri, file.name, file.mimeType, readFile));
}

export function createStaffAdminApi({ http, isWeb, readFile }: Deps): StaffAdminApi {
  const person = (id: string) => `/hr/employees/${enc(id)}`;
  const announcementForm = async (input: AnnouncementInput) => {
    const form = new FormData();
    form.append('title', input.title);
    form.append('body', input.body);
    form.append('pinned', String(input.pinned));
    form.append('audience', JSON.stringify(input.audience));
    if (input.file) await putFile(form, input.file, { isWeb, readFile });
    else if (input.removeAttachment) form.append('removeAttachment', 'true');
    return form;
  };

  return {
    login: async (id) => (await http.get<{ login: StaffLogin | null }>(`${person(id)}/login`)).login ?? null,
    searchLogins: async (q) => (await http.get<{ items: StaffLogin[] }>(`/hr/logins?q=${enc(q.trim().slice(0, 80))}`)).items ?? [],
    setLogin: (id, rev, user) => http.put(`${person(id)}/login`, { user, rev }),
    devices: async (id) => (await http.get<{ items: EmployeeDevice[] }>(`${person(id)}/devices`)).items ?? [],
    approveDevice: async (id, deviceId) => { await http.post(`${person(id)}/devices/${enc(deviceId)}/approve`, {}); },
    allowFaceAgain: async (id) => (await http.post<{ face: FaceStatus }>(`${person(id)}/face/allow-reenrol`, {})).face,
    setOnboarding: async (id, key, done) => (await http.put<{ employee: Employee }>(`${person(id)}/onboarding/${enc(key)}`, { done })).employee,

    addPunch: async (id, input) => { await http.post(`${person(id)}/punches`, input); },
    leaveTypes: async () => ((await http.get<{ items: LeaveType[] }>('/hr/leave-types')).items ?? []).filter((t) => t.active),
    applyLeave: async (id, input) => (await http.post<{ request: LeaveRequest }>(`${person(id)}/leave`, input)).request,
    adjustLeave: async (id, input) => { await http.post(`${person(id)}/leave/adjust`, input); },
    cancelLeave: async (requestId, reason) => { await http.post(`/hr/leave/${enc(requestId)}/cancel`, { reason }); },
    earlyLeave: (id, cursor) => listPage<EarlyLeaveRequest>(http, `${person(id)}/early-leave?limit=20`, cursor),
    cancelEarlyLeave: async (requestId, reason) => { await http.post(`/hr/early-leave/${enc(requestId)}/cancel`, { reason }); },
    away: (id, cursor) => listPage<OnDutyRequest>(http, `${person(id)}/on-duty?limit=20`, cursor),
    addHomeDays: async (id, input) => (await http.post<{ request: OnDutyRequest }>(`${person(id)}/on-duty`, input)).request,
    cancelAway: async (requestId, reason) => { await http.post(`/hr/on-duty/${enc(requestId)}/cancel`, { reason }); },

    shifts: async () => (await http.get<{ items: HrShift[] }>('/hr/shifts?active=all&limit=50')).items ?? [],
    sites: async () => (await http.get<{ items: HrSite[] }>('/hr/sites?active=all&limit=50')).items ?? [],
    createEmployee: async (input) => (await http.post<{ employee: Employee }>('/hr/employees', input)).employee,
    updateEmployee: async (id, rev, input) => (await http.patch<{ employee: Employee }>(person(id), { ...input, rev, reason: '' })).employee,
    addSalary: async (id, input) => (await http.post<{ structure: SalaryStructure }>(`${person(id)}/salary`, input)).structure,
    async uploadDocument(id, kind, note, file) {
      const form = new FormData();
      form.append('kind', kind);
      form.append('note', note);
      await putFile(form, file, { isWeb, readFile });
      return (await http.upload<{ document: EmployeeDocument }>(`${person(id)}/documents`, form)).document;
    },

    holidays: async (year) => (await http.get<{ items: HolidayRecord[] }>(`/hr/holidays?year=${year}&home=true`)).items ?? [],
    async todayBoard(team, cursor) {
      const path = `/hr/attendance/today?limit=25${team ? `&team=${enc(team)}` : ''}${cursor ? `&cursor=${enc(cursor)}` : ''}`;
      const r = await http.get<{ date: string; items?: Omit<TodayRow, 'id'>[]; nextCursor?: string | null }>(path);
      return { date: r.date, items: (r.items ?? []).map((x) => ({ ...x, id: x.employee.id })), nextCursor: r.nextCursor ?? null };
    },
    alarmAnswers: (date, team, cursor) => listPage<AlarmAnswerRow>(http, `/hr/attendance-reasons?date=${enc(date)}&limit=25${team ? `&team=${enc(team)}` : ''}`, cursor),
    history: (id, cursor) => listPage<HrHistoryRow>(http, `/hr/history?limit=25${id ? `&employee=${enc(id)}` : ''}`, cursor),
    compOffBalances: async () => {
      const r = await http.get<{ enabled?: boolean; items?: CompOffBalanceRow[] }>('/hr/comp-off/balances');
      return { enabled: !!r.enabled, items: r.items ?? [] };
    },

    announcements: (status, cursor) => listPage<HrAnnouncement>(http, `/hr/announcements?status=${status}&limit=25`, cursor),
    createAnnouncement: async (input) => (await http.upload<{ announcement: HrAnnouncement }>('/hr/announcements', await announcementForm(input))).announcement,
    updateAnnouncement: async (id, input) =>
      (await http.request<{ announcement: HrAnnouncement }>(`/hr/announcements/${enc(id)}`, { method: 'PATCH', form: await announcementForm(input) })).announcement,
    archiveAnnouncement: async (id, archived) =>
      (await http.post<{ announcement: HrAnnouncement }>(`/hr/announcements/${enc(id)}/${archived ? 'archive' : 'restore'}`)).announcement,
    seenReport: (id) => http.get<SeenReport>(`/hr/announcements/${enc(id)}/seen`),
    announcementFile: (id) => http.get<{ url: string }>(`/hr/announcements/${enc(id)}/attachment`),
  };
}

