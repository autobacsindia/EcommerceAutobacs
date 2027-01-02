/** Demo answers for HR's actions (EXPO_PUBLIC_TEAM_MOCK=1): made-up people, kept in memory, nothing is sent. */
import { addDays, istDate } from '../lib/dates';
import type { HrApi } from './hr';
import { ApiError } from './http';
import type { StaffAdminApi } from './staffAdmin';
import type { Employee, EmployeeDevice, EmployeeDocument, EmployeeInput, HolidayRecord, HrAnnouncement, LeaveType, OnDutyRequest, SalaryStructure, StaffLogin } from './types';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

const TYPES: LeaveType[] = [
  { id: 'cl', code: 'CL', name: 'Casual leave', paid: true, allowHalfDay: true, minNoticeDays: 1, allowNegative: false, active: true },
  { id: 'el', code: 'EL', name: 'Earned leave', paid: true, allowHalfDay: false, minNoticeDays: 7, allowNegative: false, active: true },
];

export function createMockStaffAdmin(api: HrApi): StaffAdminApi {
  const logins: StaffLogin[] = [
    { id: 'u1', name: 'Arjun Demo', email: 'arjun@demo.test', username: '', role: 'staff', team: 'sales', active: true, linkedTo: { id: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010' } },
    { id: 'u9', name: 'Neha Sample', email: '', username: 'neha.demo', role: 'staff', team: 'hr', active: true, linkedTo: null },
  ];
  const linked = new Map<string, string | null>([['e1', 'u1']]);
  const phones: EmployeeDevice[] = [
    { deviceId: 'd1', platform: 'android', model: 'Demo phone', active: true, pendingApproval: false, boundAt: '2026-11-02T05:00:00Z', approvedBy: null, revokedAt: null },
    { deviceId: 'd2', platform: 'android', model: 'Demo phone 2', active: false, pendingApproval: true, boundAt: '2026-12-10T05:00:00Z', approvedBy: null, revokedAt: null },
  ];
  const changed = new Map<string, Partial<Employee>>();
  const away: OnDutyRequest[] = [];
  const docs: EmployeeDocument[] = [];
  let holidays: HolidayRecord[] | null = null;
  let notices: HrAnnouncement[] = [
    { id: 'n1', title: 'Office closed on 25 December', body: 'The office and warehouse are closed on 25 December.', pinned: true, status: 'published', publishedAt: now(), editedAt: null, attachment: null, audience: { mode: 'all', teams: [], employees: [], people: [] }, seenCount: 3 },
  ];
  const person = async (id: string): Promise<Employee> => ({ ...(await api.staffMember(id)), id, rev: 1, ...changed.get(id) });
  const change = async (id: string, input: Partial<Employee>) => {
    changed.set(id, { ...changed.get(id), ...input });
    return person(id);
  };
  // As the server answers: the numbers themselves never come back.
  const profile = ({ pan, aadhaar, bank, ...input }: EmployeeInput, was?: Employee): Partial<Employee> => ({
    ...input,
    ...(pan === undefined ? null : { panLast4: pan.slice(-4) }),
    ...(aadhaar === undefined ? null : { aadhaarLast4: aadhaar.slice(-4) }),
    ...(bank ? { bank: {
      holderName: bank.holderName ?? was?.bank?.holderName ?? '', ifsc: bank.ifsc ?? was?.bank?.ifsc ?? '',
      accountLast4: bank.accountNumber?.slice(-4) ?? was?.bank?.accountLast4 ?? '', hasUpi: bank.upi === undefined ? !!was?.bank?.hasUpi : !!bank.upi,
    } } : null),
  });
  // Salaries and profiles HR changes here show on the person's page too.
  const added = new Map<string, SalaryStructure[]>();
  const { staffSalary, staffMember } = api;
  api.staffSalary = async (id, cursor) => { const p = await staffSalary(id, cursor); return { ...p, items: [...(added.get(id) ?? []), ...p.items] }; };
  api.staffMember = async (id) => ({ ...(await staffMember(id)), id, rev: 1, ...changed.get(id) });
  const notice = (id: string) => {
    const n = notices.find((x) => x.id === id);
    if (!n) throw new ApiError('Announcement not found', 404);
    return n;
  };

  return {
    async login(id) { await wait(); return logins.find((l) => l.id === linked.get(id)) ?? null; },
    async searchLogins(q) { await wait(); return logins.filter((l) => l.name.toLowerCase().includes(q.trim().toLowerCase())); },
    async setLogin(id, _rev, user) { await wait(); linked.set(id, user); return { employee: await change(id, { user }), login: logins.find((l) => l.id === user) ?? null }; },
    async devices() { await wait(); return phones.map((d) => ({ ...d })); },
    async approveDevice(_id, deviceId) {
      await wait();
      for (const d of phones) Object.assign(d, { active: d.deviceId === deviceId, pendingApproval: false });
    },
    async allowFaceAgain() { await wait(); return { status: 'reenrol_allowed', consentVersion: 'v1', consentCurrent: true, currentConsentVersion: 'v1', enrolledAt: null }; },
    async setOnboarding(id, key, done) {
      const e = await person(id);
      return change(id, { onboarding: (e.onboarding ?? []).map((i) => (i.key === key ? { ...i, done, doneAt: done ? now() : null } : i)) });
    },

    async addPunch() { await wait(); },
    async leaveTypes() { await wait(); return TYPES; },
    async applyLeave(id, input) {
      await wait();
      const type = TYPES.find((t) => t.id === input.leaveType);
      return { ...input, id: input.clientRequestId, employee: id, leaveTypeName: type?.name, halfDays: 2, status: 'pending_hr', createdAt: now() };
    },
    async adjustLeave() { await wait(); },
    async cancelLeave() { await wait(); },
    async away(id) { await wait(); return { items: away.filter((r) => r.employee === id), nextCursor: null }; },
    async earlyLeave() { await wait(); return api.earlyLeaveInbox(); },
    async cancelEarlyLeave() { await wait(); },
    async addHomeDays(id, input) {
      await wait();
      const r: OnDutyRequest = { ...input, id: input.clientRequestId, employee: id, dayCount: 1, place: '', status: 'approved', createdAt: now() };
      if (!away.some((x) => x.id === r.id)) away.unshift(r);
      return r;
    },
    async cancelAway(id) { await wait(); const r = away.find((x) => x.id === id); if (r) r.status = 'cancelled'; },

    async shifts() { await wait(); return [{ id: 's1', name: 'Showroom', start: '10:00', end: '19:00', active: true }]; },
    async sites() { await wait(); return [{ id: 'w1', name: 'Main showroom', active: true }, { id: 'w2', name: 'Warehouse', active: true }]; },
    async createEmployee(input) { await wait(); return change(`new-${Date.now()}`, { ...profile(input), employeeCode: 'AB-0099' }); },
    async updateEmployee(id, _rev, input) { await wait(); return change(id, profile(input, await person(id))); },
    async addSalary(id, input) {
      await wait();
      const row: SalaryStructure = { ...input, id: `sal-${Date.now()}`, grossMonthlyPaise: input.components.filter((c) => c.kind === 'earning').reduce((s, c) => s + c.monthlyPaise, 0) };
      added.set(id, [row, ...(added.get(id) ?? [])]);
      return row;
    },
    async uploadDocument(_id, kind, note, file) {
      await wait();
      const d: EmployeeDocument = { id: `up-${docs.length + 1}`, kind, note, fileName: file.name, mimeType: file.mimeType, sizeBytes: file.size ?? 0, createdAt: now() };
      docs.push(d);
      return d;
    },

    async holidays(year) {
      await wait();
      holidays ??= [...(await api.holidays(year)).map((h) => ({ ...h, kind: 'holiday' as const, sites: [], updatedAt: 'x' })),
        { id: 'hw1', date: addDays(istDate(), 3), year, name: 'Office painting', optional: false, kind: 'work_from_home', sites: [], updatedAt: 'x' }];
      return holidays.filter((h) => h.year === year);
    },
    async todayBoard() {
      await wait();
      const base = { date: istDate(), status: 'in_progress', lastOut: null, workedMinutes: 0, breakMinutes: 0, autoClosed: false, needsReview: false };
      return {
        date: istDate(), nextCursor: null,
        items: [
          { id: 'e1', employee: { id: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010', team: 'sales', designation: 'Sales executive' }, day: { ...base, firstIn: now(), lateMinutes: 22, isLate: true }, state: 'in' },
          { id: 'e2', employee: { id: 'e2', name: 'Ravi Sample', employeeCode: 'AB-0011', team: 'procurement', designation: 'Buyer' }, day: null, state: 'not_in' },
        ],
      };
    },
    async alarmAnswers(date) {
      await wait();
      return { nextCursor: null, items: [{ id: 'a1', clientId: 'a1', date, kind: 'clock_in', choice: 'late', reason: 'Traffic', eventAt: now(), answeredAt: now(), expectedAt: now(), overtimeMinutes: null, headNotified: true, employee: { id: 'e2', name: 'Ravi Sample', employeeCode: 'AB-0011', team: 'procurement' } }] };
    },
    async history(id) {
      await wait();
      const joe = { id: 'e2', name: 'Ravi Sample', code: 'AB-0011' };
      const items = [
        { id: 'h1', at: now(), text: 'Leave approved', actorName: 'Asha Admin', actorRole: 'Admin', employee: joe, reason: '', changes: ['Status: pending hr → approved'] },
        { id: 'h2', at: now(), text: 'HR settings changed', actorName: 'Hema Sample', actorRole: 'HR', employee: null, reason: '', changes: ['Payday: 5 → 7'] },
        { id: 'h3', at: now(), text: 'Automatic clock-out replaced', actorName: 'system', actorRole: 'Automatic', employee: joe, reason: '', changes: [] },
      ];
      return { items: id ? items.filter((r) => r.employee) : items, nextCursor: null };
    },
    async compOffBalances() { await wait(); return { enabled: true, items: [{ employeeId: 'e2', name: 'Ravi Sample', employeeCode: 'AB-0011', team: 'procurement', balance: 3 }] }; },

    async announcements(status) { await wait(); return { items: notices.filter((n) => n.status === status), nextCursor: null }; },
    async createAnnouncement(input) {
      await wait();
      const n: HrAnnouncement = {
        id: `n-${Date.now()}`, title: input.title, body: input.body, pinned: input.pinned, status: 'published', publishedAt: now(), editedAt: null,
        attachment: input.file ? { fileName: input.file.name, mimeType: input.file.mimeType, sizeBytes: input.file.size ?? 0 } : null,
        audience: { mode: input.audience.mode, teams: input.audience.teams ?? [], employees: input.audience.employees ?? [], people: [] }, seenCount: 0,
      };
      notices = [n, ...notices];
      return n;
    },
    async updateAnnouncement(id, input) { await wait(); return Object.assign(notice(id), { title: input.title, body: input.body, pinned: input.pinned, editedAt: now() }); },
    async archiveAnnouncement(id, archived) { await wait(); return Object.assign(notice(id), { status: archived ? 'archived' : 'published' }); },
    async seenReport() {
      await wait();
      return { audienceCount: 4, seenCount: 3, notSeenTotal: 1, notSeen: [{ id: 'e2', name: 'Ravi Sample', team: 'procurement', employeeCode: 'AB-0011' }], seen: [] };
    },
    async announcementFile() { throw new ApiError('Files are not in the demo.', 400); },
  };
}
