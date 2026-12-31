/**
 * Demo data for previews (EXPO_PUBLIC_TEAM_MOCK=1). Sample people and numbers
 * only — never real employees. Lives in memory, nothing is sent anywhere, and
 * the app shows a "DEMO DATA" ribbon whenever this is in use.
 */
import type { HrApi } from './hr';
import { ApiError } from './http';
import { addDays, istDate } from '../lib/dates';
import { needsCertificate } from '../lib/certificate';
import type {
  AlarmAnswer,
  Announcement,
  AppNotification,
  AttendanceDay,
  AttendanceStatus,
  Correction,
  DayDetail,
  LeaveBalance,
  LeaveRequest,
  EarlyLeaveRequest,
  OnDutyRequest,
  MonthView,
  Payslip,
  Punch,
  PunchType,
  ReviewPunch,
} from './types';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const notices: Announcement[] = [
  { id: 'n1', title: 'Office closed on 25 December', body: 'Merry Christmas! The office and warehouse are closed on 25 December. Deliveries resume on the 26th.', pinned: true, publishedAt: ago(60 * 26), editedAt: null, attachment: null, seen: false },
  { id: 'n2', title: 'New leave policy', body: 'The 2027 leave policy is attached. Casual leave stays at 8 days.', pinned: false, publishedAt: ago(60 * 5), editedAt: null, attachment: { fileName: 'leave-policy.pdf', mimeType: 'application/pdf', sizeBytes: 120000 }, seen: false },
  { id: 'n3', title: 'Team lunch on Friday', body: 'Lunch is on us this Friday at 1 pm.', pinned: false, publishedAt: ago(60 * 24 * 4), editedAt: null, attachment: null, seen: true },
];

const bell: AppNotification[] = [
  { id: 'n1', type: 'leave_decided', title: 'Leave approved', body: 'Your Casual leave for 12 Dec is approved.', path: '/leave', createdAt: ago(12), read: false },
  { id: 'n2', type: 'payslip_ready', title: 'Payslip ready', body: 'Your payslip for November 2026 is ready.', path: '/payslips', createdAt: ago(190), read: false },
  { id: 'n3', type: 'on_duty_decided', title: 'Work from home approved', body: 'Your home day on 2 Dec is approved.', path: '/leave', createdAt: ago(60 * 26), read: true },
  { id: 'n4', type: 'missed_punch', title: 'You did not clock out', body: 'You did not clock out on 1 Dec. Ask HR to fix the day if the time is wrong.', path: '/history', createdAt: ago(60 * 50), read: true },
  { id: 'n5', type: 'clock_in_reminder', title: 'Time to clock in', body: 'Your shift starts at 10:00. Clock in with a quick look at the camera.', path: '/', createdAt: ago(60 * 74), read: true },
  { id: 'n6', type: 'task_assigned', title: 'New task for you', body: 'Call back Mr. Sample about his seat covers.', path: '/tasks', createdAt: ago(60 * 24 * 4), read: true },
  { id: 'n7', type: 'leave_decided', title: 'Leave not approved', body: 'Your Earned leave for 20 Nov – 22 Nov was not approved. Open the app to see why.', path: '/leave', createdAt: ago(60 * 24 * 12), read: true },
];
const unread = () => bell.filter((n) => !n.read).length;
const today = () => new Date().toISOString().slice(0, 10);

const types = [
  { id: 'cl', code: 'CL', name: 'Casual leave', paid: true, allowHalfDay: true, minNoticeDays: 1, allowNegative: false, active: true },
  { id: 'sl', code: 'SL', name: 'Sick leave', paid: true, allowHalfDay: true, minNoticeDays: 0, allowNegative: false, active: true, documentAfterDays: 2 },
  { id: 'el', code: 'EL', name: 'Earned leave', paid: true, allowHalfDay: false, minNoticeDays: 7, allowNegative: false, active: true },
];

function day(date: string, status: string, inAt: string | null, outAt: string | null, worked: number, late = 0): AttendanceDay {
  return {
    date,
    status,
    firstIn: inAt ? `${date}T${inAt}:00+05:30` : null,
    lastOut: outAt ? `${date}T${outAt}:00+05:30` : null,
    workedMinutes: worked,
    breakMinutes: 0,
    lateMinutes: late,
    isLate: late > 0,
    autoClosed: false,
    needsReview: !!inAt && !outAt && status !== 'in_progress',
  };
}

const demoSlip: Payslip = {
  id: 'ps1', number: 'PS-2026-10-0007', month: '2026-10', kind: 'monthly',
  grossPaise: 3000000, deductionsPaise: 250000, netPaise: 2750000, releasedAt: '2026-11-05T09:00:00Z',
  earnings: [
    { label: 'Basic', amountPaise: 1500000 },
    { label: 'HRA', amountPaise: 750000 },
    { label: 'Other allowance', amountPaise: 750000 },
  ],
  deductions: [
    { label: 'PF', amountPaise: 180000, note: '12% of basic' },
    { label: 'Professional tax', amountPaise: 20000 },
    { label: 'Late/early marks', amountPaise: 50000, note: 'Late/early marks: 3 → ½ day LOP' },
  ],
  attendance: { daysInMonth: 31, paidDays: 30.5, lopDays: 0.5, marks: 3, lateCount: 2, earlyCount: 1 },
};

export function createMockApi(): HrApi {
  const punches: Punch[] = [];
  const alarmAnswers: AlarmAnswer[] = [];
  const seen = new Map<string, Punch>();
  let enrolled = false;
  let consent = false;
  const leave: LeaveRequest[] = [
    {
      id: 'l1', leaveType: 'cl', leaveTypeCode: 'CL', leaveTypeName: 'Casual leave', from: '2026-12-02', to: '2026-12-02',
      firstHalfOnly: false, secondHalfOnly: false, halfDays: 2, reason: 'Family function', status: 'approved', createdAt: '2026-11-18T10:00:00Z',
    },
    {
      id: 'l2', leaveType: 'sl', leaveTypeCode: 'SL', leaveTypeName: 'Sick leave', from: '2026-11-17', to: '2026-11-17',
      firstHalfOnly: false, secondHalfOnly: false, halfDays: 2, reason: 'Fever', status: 'approved', createdAt: '2026-11-17T08:00:00Z',
    },
  ];

  // Approvals demo: sample people only.
  const onDuty: OnDutyRequest[] = [
    {
      id: 'od1', number: 'OD-0003', from: '2026-12-04', to: '2026-12-04', session: 'full', dayCount: 1, place: 'Customer site, Kakkanad',
      reason: 'Ceramic coating installation', status: 'approved', createdAt: '2026-12-03T10:00:00.000Z',
    },
  ];
  const early: EarlyLeaveRequest[] = [];
  const earlyInbox: EarlyLeaveRequest[] = [
    {
      id: 'ei1', rev: 0, employee: 'e2', employeeName: 'Ravi Sample', employeeCode: 'AB-0011', date: istDate(), leaveAt: '15:30', minutesEarly: 90,
      reason: "Doctor's appointment", status: 'pending_head', createdAt: new Date().toISOString(),
    },
  ];
  const liveEarly = () => early.filter((r) => r.status === 'approved' || r.status.startsWith('pending'));
  const odInbox: OnDutyRequest[] = [
    {
      id: 'oi2', kind: 'work_from_home', rev: 0, employee: 'e2', employeeName: 'Ravi Sample', employeeCode: 'AB-0011', from: '2026-12-11', to: '2026-12-11',
      session: 'full', dayCount: 1, place: '', reason: 'Quotations and customer calls', status: 'pending_hr', createdAt: '2026-12-09T10:00:00.000Z',
    },
    {
      id: 'oi1', rev: 0, employee: 'e2', employeeName: 'Ravi Sample', employeeCode: 'AB-0011', from: '2026-12-10', to: '2026-12-10',
      session: 'second_half', dayCount: 0.5, place: 'Supplier, Aluva', reason: 'Collect the dashcam stock', status: 'pending_hr', createdAt: '2026-12-09T09:00:00.000Z',
    },
  ];
  const inbox: LeaveRequest[] = [
    {
      id: 'i1', rev: 0, employee: 'e2', employeeName: 'Ravi Sample', employeeCode: 'AB-0011', leaveType: 'cl', leaveTypeCode: 'CL',
      leaveTypeName: 'Casual leave', from: '2026-12-08', to: '2026-12-09', firstHalfOnly: false, secondHalfOnly: false, halfDays: 4,
      reason: 'Sister wedding', status: 'pending_hr', createdAt: '2026-11-25T09:00:00Z', paid: false,
    },
    {
      id: 'i2', rev: 0, employee: 'e3', employeeName: 'Meera Sample', employeeCode: 'AB-0012', leaveType: 'sl', leaveTypeCode: 'SL',
      leaveTypeName: 'Sick leave', from: '2026-12-14', to: '2026-12-17', firstHalfOnly: false, secondHalfOnly: false, halfDays: 8,
      reason: 'Fever', status: 'pending_hr', createdAt: '2026-12-14T04:00:00Z', documentRequired: true,
      certificate: { documentId: 'doc-i2', fileName: 'certificate.pdf', mimeType: 'application/pdf', at: '2026-12-15T04:00:00Z' },
    },
  ];
  const fixes: Correction[] = [
    { id: 'f1', employee: 'e3', rev: 0, date: '2026-11-24', punchType: 'out', at: '2026-11-24T19:05:00+05:30', reason: 'Phone battery died', status: 'pending' },
  ];
  const mine: Correction[] = [
    { id: 'm1', date: '2026-11-27', punchType: 'in', at: '2026-11-27T09:40:00+05:30', reason: 'Face check would not load', status: 'pending', createdAt: '2026-11-27T10:00:00Z' },
    { id: 'm2', date: '2026-11-20', punchType: 'out', at: '2026-11-20T19:10:00+05:30', reason: 'Forgot to clock out', status: 'approved', createdAt: '2026-11-21T09:00:00Z' },
  ];
  const held: (ReviewPunch & { done?: boolean })[] = [
    {
      id: 'p1', employee: 'e5', type: 'in', at: '2026-11-30T09:12:00+05:30', date: '2026-11-30', offline: false,
      geo: { verdict: 'inside', distanceM: 40 }, face: { verdict: 'mismatch', score: 0.41 }, reasons: ['face'],
    },
  ];

  const state = () => {
    const last = punches[punches.length - 1]?.type;
    return last === 'in' || last === 'break_end' ? 'in' : last === 'break_start' ? 'break' : last === 'out' ? 'out' : 'none';
  };
  const allowed: Record<string, PunchType[]> = { none: ['in'], out: ['in'], in: ['break_start', 'out'], break: ['break_end', 'out'] };

  const m: HrApi = {
    async login(identifier) {
      await wait();
      return { user: { id: 'u1', name: 'Arjun Demo', email: identifier, role: 'staff', username: null } };
    },
    async loginWithGoogle() {
      await wait();
      return { user: { id: 'u1', name: 'Arjun Demo', email: 'arjun@demo.test', role: 'staff', username: null } };
    },
    logout: async () => {},
    async me() {
      await wait();
      return {
        id: 'e1', employeeCode: 'AB-0007', status: 'active', name: 'Arjun Demo', designation: 'Service advisor', team: 'service', joinDate: '2024-04-01',
        workEmail: 'arjun.demo@example.com', phone: '90000 00007', employmentType: 'full_time',
        emergencyContact: { name: 'Demo Contact', relation: 'Brother', phone: '90000 00008' },
        panLast4: '1234', uan: '', bank: { holderName: 'Arjun Demo', accountLast4: '4821', ifsc: 'DEMO0000001', hasUpi: true },
      };
    },
    async status(): Promise<AttendanceStatus> {
      await wait();
      const first = punches.find((p) => p.type === 'in');
      const last = punches[punches.length - 1];
      return {
        date: today(),
        face: {
          status: enrolled ? 'enrolled' : 'none', consentVersion: consent ? '2026-11-v1' : null, consentCurrent: consent,
          currentConsentVersion: '2026-11-v1', enrolledAt: enrolled ? new Date().toISOString() : null,
        },
        manualAttendance: false,
        anywhereAllowed: false,
        shift: { id: 's1', name: 'Showroom', start: '10:00', end: '19:00', weeklyOff: [0], graceMinutes: 10 },
        sites: [{ id: 'w1', name: 'Main showroom', lat: 9.9816, lng: 76.2999, radiusM: 150 }],
        gpsMaxAccuracyM: 100,
        today: {
          state: state() as AttendanceStatus['today']['state'],
          allowedTypes: allowed[state()],
          punches,
          day: first
            ? { ...day(today(), last?.type === 'out' ? 'present' : 'in_progress', null, null, 0), firstIn: first.at, lastOut: last?.type === 'out' ? last.at : null }
            : null,
        },
        alarms: {
          enabled: { clockIn: true, clockOut: true, leftArea: true, breakOver: true },
          graceMinutes: 10,
          repeatMinutes: 5,
          repeatTimes: 3,
          breaks: {
            perDay: 2,
            minutes: 30,
            used: punches.filter((p) => p.type === 'break_start').length,
            startedAt: last?.type === 'break_start' ? last.at : null,
          },
          quietDays: {},
          answers: [...alarmAnswers],
        },
      };
    },
    async submitAlarmAnswer(input) {
      await wait();
      const prior = alarmAnswers.find((a) => a.clientId === input.clientId);
      if (prior?.choice) return { reason: prior, replay: true };
      const row: AlarmAnswer = {
        id: `r${alarmAnswers.length + 1}`, clientId: input.clientId, date: today(), kind: input.kind, choice: input.choice, reason: input.reason ?? '',
        eventAt: input.eventAt ?? new Date().toISOString(), answeredAt: input.choice ? new Date().toISOString() : null,
        expectedAt: input.expectedAt ?? null, overtimeMinutes: input.overtimeMinutes ?? null,
      };
      if (prior) Object.assign(prior, row);
      else alarmAnswers.push(row);
      return { reason: row, replay: false };
    },
    async month(month): Promise<MonthView> {
      await wait();
      const days = [
        day(`${month}-20`, 'present', '09:56', '19:04', 548),
        day(`${month}-19`, 'present', '10:22', '19:01', 519, 22),
        day(`${month}-18`, 'present', '09:50', '21:10', 670),
        { ...day(`${month}-14`, 'present', '09:55', '18:30', 515), isEarly: true, earlyMinutes: 30 },
        day(`${month}-17`, 'leave', null, null, 0),
        day(`${month}-16`, 'present', '09:58', null, 0),
        day(`${month}-15`, 'weekly_off', null, null, 0),
      ];
      return {
        month,
        days,
        summary: { daysInMonth: 30, presentDays: 18, halfDays: 0, absentDays: 0, leaveDays: 1, holidayDays: 0, weeklyOffDays: 3, lateMarks: 2, unresolvedDays: 1,
          lateCount: 2, earlyCount: 1, marks: 3, marksLopDays: 0.5,
          rules: { graceMinutes: 10, earlyGraceMinutes: 10, marksPerHalfDayLop: 3, punctualityBonusPaise: 50000 },
        },
      };
    },
    async challenge(purpose) {
      await wait(150);
      const actions = ['turn_left', 'turn_right', 'move_closer'] as const;
      return {
        challengeId: `demo-${Math.random().toString(36).slice(2)}`,
        action: actions[Math.floor(Math.random() * actions.length)],
        purpose,
        mode: purpose === 'enrol' ? 'poses' : 'look',
        expiresAt: new Date(Date.now() + (purpose === 'offline' ? 24 * 3600e3 : 120e3)).toISOString(),
      };
    },
    async consent() {
      await wait();
      consent = true;
      return { status: 'none', consentVersion: '2026-11-v1', consentCurrent: true, currentConsentVersion: '2026-11-v1', enrolledAt: null };
    },
    async withdrawFace() {
      enrolled = false;
      consent = false;
      return { status: 'withdrawn', consentVersion: null, consentCurrent: false, currentConsentVersion: '2026-11-v1', enrolledAt: null };
    },
    async enrol() {
      await wait(900);
      enrolled = true;
      return { status: 'enrolled', consentVersion: '2026-11-v1', consentCurrent: true, currentConsentVersion: '2026-11-v1', enrolledAt: new Date().toISOString() };
    },
    async punch(input) {
      await wait(900);
      const prior = seen.get(input.clientPunchId);
      if (prior) return { punch: prior, day: null, replay: true };
      if (!allowed[state()].includes(input.type)) {
        throw new ApiError('You are already clocked in.', 422, 'sequence', { allowedTypes: allowed[state()] });
      }
      const p: Punch = {
        id: `p${punches.length + 1}`, clientPunchId: input.clientPunchId, type: input.type, at: input.at ?? new Date().toISOString(),
        date: today(), source: 'app', offline: input.offline, status: 'accepted', site: 'w1',
        geo: { verdict: 'inside', distanceM: 40, accuracyM: input.accuracyM }, face: { verdict: 'match', score: 0.82, livenessPassed: true }, reviewNote: '',
        breakKind: input.breakKind ?? null,
      };
      punches.push(p);
      seen.set(p.clientPunchId, p);
      return { punch: p, day: null, replay: false };
    },
    async requestReview() {
      throw new ApiError('Not in the demo.', 400);
    },
    async attendanceDay(date): Promise<DayDetail> {
      await wait();
      const d = (await m.month(date.slice(0, 7))).days.find((x) => x.date === date) ?? day(date, 'absent', null, null, 0);
      const p = (id: string, type: PunchType, at: string | null, kind = 'site') =>
        at ? [{ id, type, at, status: 'accepted', offline: false, breakKind: null, place: { kind, name: kind === 'site' ? 'Kochi workshop' : '' } }] : [];
      return {
        date, day: d, note: d.status === 'absent' ? 'before_first_punch' : null,
        shift: { name: 'Standard', start: '10:00', end: '19:00', graceMinutes: 10, breakAllowanceMinutes: 60 },
        punches: [
          ...p('dp1', 'in', d.firstIn),
          ...p('dp2', 'break_start', d.firstIn && `${date}T13:05:00+05:30`),
          ...p('dp3', 'break_end', d.firstIn && `${date}T13:40:00+05:30`),
          ...p('dp4', 'out', d.lastOut),
        ],
        corrections: mine.filter((c) => c.date === date).map((c) => ({ id: c.id, punchType: c.punchType, at: c.at, status: c.status, createdAt: c.createdAt ?? c.at, decidedAt: null, reason: c.reason, decisionNote: '' })),
        leave: leave.filter((l) => l.from <= date && l.to >= date).map((l) => ({ id: l.id, number: l.number ?? '', name: l.leaveTypeName ?? 'Leave', from: l.from, to: l.to, status: l.status, needsManagement: false, reason: l.reason, decisions: l.decisions ?? [] })),
        away: [], alarms: [],
      };
    },
    leaveRequest: async (id) => {
      const r = [...leave, ...inbox].find((x) => x.id === id);
      if (!r) throw new ApiError('Request not found', 404);
      return r;
    },
    onDutyRequest: async (id) => {
      const r = [...onDuty, ...odInbox].find((x) => x.id === id);
      if (!r) throw new ApiError('Request not found', 404);
      return r;
    },
    corrections: async () => ({ items: [...mine], nextCursor: null }),
    async cancelCorrection(id) {
      await wait();
      const c = mine.find((x) => x.id === id);
      if (!c) throw new ApiError('Not found', 404);
      if (c.status !== 'pending') throw new ApiError('This correction was already decided', 409);
      c.status = 'cancelled';
      return { ...c };
    },
    async createCorrection(input) {
      await wait();
      return { correction: { id: 'c1', date: input.date, punchType: input.punchType, at: input.at, reason: input.reason, status: 'pending' }, replay: false };
    },
    async myCompOff() {
      await wait();
      return {
        enabled: true,
        expiryDays: 60,
        balance: 2,
        pending: 0,
        available: 2,
        credits: [{ workDate: addDays(istDate(), -6), expiresOn: addDays(istDate(), 54), earned: 2, used: 0, lapsed: 0, left: 2, expired: false }],
      };
    },
    async leaveBalances(year): Promise<LeaveBalance[]> {
      await wait();
      const pending = leave.filter((l) => l.status.startsWith('pending'));
      return types.map((t, i) => {
        const granted = [16, 12, 24][i];
        const used = [7, 0, 0][i];
        const p = pending.filter((l) => l.leaveType === t.id).reduce((s, l) => s + l.halfDays, 0);
        return { leaveType: t, year, granted, used, pending: p, balance: granted - used, available: granted - used - p };
      });
    },
    myLeave: async () => ({ items: [...leave].reverse(), nextCursor: null }),
    async applyLeave(input) {
      await wait(500);
      const existing = leave.find((l) => l.id === input.clientRequestId);
      if (existing) return { request: existing, replay: true };
      const t = types.find((x) => x.id === input.leaveType)!;
      const days = Math.round((Date.parse(input.to) - Date.parse(input.from)) / 864e5) + 1;
      const halfDays = days * 2 - (input.firstHalfOnly ? 1 : 0) - (input.secondHalfOnly ? 1 : 0);
      const r: LeaveRequest = {
        id: input.clientRequestId, leaveType: t.id, leaveTypeCode: t.code, leaveTypeName: t.name, from: input.from, to: input.to,
        firstHalfOnly: !!input.firstHalfOnly, secondHalfOnly: !!input.secondHalfOnly,
        halfDays,
        reason: input.reason, status: 'pending_hr', createdAt: new Date().toISOString(),
        documentRequired: needsCertificate(t, halfDays), certificate: null,
      };
      leave.push(r);
      return { request: r, replay: false };
    },
    async leaveTeamClash(input) {
      await wait(150);
      // Demo: "Ravi" from Procurement is off on the 5th of any month.
      const hit: string[] = [];
      for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
        if (d.endsWith('-05')) hit.push(d);
      }
      return { team: 'procurement', teamName: 'Procurement', needsManagement: hit.length > 0, clashes: hit.length ? [{ name: 'Ravi', dates: hit, status: 'approved' }] : [] };
    },
    async cancelLeave(id) {
      const r = leave.find((l) => l.id === id);
      if (r) r.status = 'cancelled';
    },
    async attachLeaveCertificate(id, file) {
      await wait(600);
      const r = leave.find((l) => l.id === id);
      if (!r) throw new ApiError('Leave request not found', 404);
      if (!r.status.startsWith('pending')) throw new ApiError('A certificate can only be added while the request is waiting', 409);
      r.certificate = { documentId: `doc-${id}`, fileName: file.name, mimeType: file.mimeType, at: new Date().toISOString() };
      return r;
    },
    async payslips() {
      await wait();
      const { earnings, deductions, attendance, releasedAt, ...row } = demoSlip;
      void earnings; void deductions; void attendance; void releasedAt;
      return { items: [row], nextCursor: null };
    },
    async payslip(id) {
      await wait();
      if (id !== demoSlip.id) throw new ApiError('Not found', 404);
      return demoSlip;
    },
    async payslipPdf() {
      throw new ApiError('PDFs are not in the demo.', 400);
    },
    async salaryStatementYears() {
      await wait();
      return ['2026-27', '2025-26'];
    },
    async salaryStatementPdf() {
      throw new ApiError('PDFs are not in the demo.', 400);
    },
    async mySalary() {
      await wait();
      return {
        items: [
          {
            id: 's1', effectiveFrom: '2026-04', grossMonthlyPaise: 3_200_000, pfApplicable: true, esiApplicable: false,
            components: [
              { code: 'basic', label: 'Basic', kind: 'earning', monthlyPaise: 1_600_000, prorate: true },
              { code: 'hra', label: 'House rent allowance', kind: 'earning', monthlyPaise: 800_000, prorate: true },
              { code: 'special', label: 'Special allowance', kind: 'earning', monthlyPaise: 800_000, prorate: true },
            ],
          },
        ],
        nextCursor: null,
      };
    },

    capabilities: async () => ({ canApprove: { leave: true, fixDay: true }, canSeeToday: true, isHr: true, isHead: false, isAdmin: true }),
    documents: async () => {
      await wait();
      return {
        items: [
          { id: 'd1', kind: 'offer_letter', fileName: 'offer-letter.pdf', mimeType: 'application/pdf', sizeBytes: 182000, note: '', createdAt: '2024-03-20T10:00:00Z' },
          { id: 'd2', kind: 'aadhaar', fileName: 'aadhaar.jpg', mimeType: 'image/jpeg', sizeBytes: 420000, note: 'Front side', createdAt: '2024-04-01T10:00:00Z' },
        ],
        nextCursor: null,
      };
    },
    documentUrl: async () => {
      throw new ApiError('Files are not in the demo.', 400);
    },
    holidays: async (year) => [
      { id: 'h1', date: `${year}-01-26`, year, name: 'Republic Day', optional: false },
      { id: 'h2', date: `${year}-08-15`, year, name: 'Independence Day', optional: false },
      { id: 'h3', date: `${year}-10-02`, year, name: 'Gandhi Jayanti', optional: false },
      { id: 'h4', date: `${year}-11-08`, year, name: 'Diwali', optional: false },
      { id: 'h5', date: `${year}-12-25`, year, name: 'Christmas', optional: true },
    ],
    registerPush: async () => {},
    unregisterPush: async () => {},
    notifications: async (cursor) => {
      await wait();
      // Two short pages so the demo shows "load more" too.
      const page = cursor === 'p2' ? bell.slice(6) : bell.slice(0, 6);
      return { items: page.map((n) => ({ ...n })), nextCursor: cursor === 'p2' || bell.length <= 6 ? null : 'p2', unread: unread() };
    },
    unreadCount: async () => unread(),
    markNotificationsRead: async (ids) => {
      await wait(120);
      for (const n of bell) if (!ids || ids.includes(n.id)) n.read = true;
      return unread();
    },
    announcements: async () => {
      await wait();
      return { items: notices.map((a) => ({ ...a })), nextCursor: null, unread: notices.filter((a) => !a.seen).length };
    },
    announcementsUnread: async () => notices.filter((a) => !a.seen).length,
    announcement: async (id) => {
      const a = notices.find((x) => x.id === id);
      if (!a) throw new ApiError('Announcement not found', 404);
      return { ...a };
    },
    markAnnouncementSeen: async (id) => {
      await wait(120);
      const a = notices.find((x) => x.id === id);
      if (a) a.seen = true;
      return notices.filter((x) => !x.seen).length;
    },
    announcementFileUrl: async () => {
      throw new ApiError('Files are not in the demo.', 400);
    },

    earlyLeaveOptions: async (date) => {
      await wait(150);
      const same = liveEarly().find((r) => r.date === date);
      const used = liveEarly().length;
      return {
        date, start: '09:00', end: '17:00', maxMinutes: 120, graceMinutes: 10, perMonth: 2, used, ok: !same && used < 2,
        why: same ? 'You already asked for that day' : used >= 2 ? 'You have used your 2 early leavings for this month. Apply for half-day leave instead.' : '',
        request: same ? { id: same.id, number: same.number ?? '', leaveAt: same.leaveAt, status: same.status } : null,
      };
    },
    earlyLeaveRequest: async (id) => {
      const r = [...early, ...earlyInbox].find((x) => x.id === id);
      if (!r) throw new ApiError('Request not found', 404);
      return r;
    },
    myEarlyLeave: async () => ({ items: [...early].reverse(), nextCursor: null }),
    async applyEarlyLeave(input) {
      await wait(400);
      const existing = early.find((r) => r.id === input.clientRequestId);
      if (existing) return { request: existing, replay: true };
      const [h, m] = input.leaveAt.split(':').map(Number);
      const r: EarlyLeaveRequest = {
        id: input.clientRequestId, number: `EL-000${early.length + 1}`, rev: 0, date: input.date, leaveAt: input.leaveAt, minutesEarly: 17 * 60 - h * 60 - m,
        reason: input.reason, status: 'pending_head', createdAt: new Date().toISOString(),
      };
      early.push(r);
      return { request: r, replay: false };
    },
    async cancelEarlyLeave(id) {
      await wait();
      const r = early.find((x) => x.id === id);
      if (r) r.status = 'cancelled';
    },
    earlyLeaveInbox: async () => {
      await wait();
      return { items: earlyInbox.filter((r) => r.status.startsWith('pending')), nextCursor: null };
    },
    async decideEarlyLeave(id, decision) {
      await wait();
      const r = earlyInbox.find((x) => x.id === id);
      if (!r) throw new ApiError('Not found', 404);
      r.status = decision;
      return r;
    },
    myOnDuty: async () => ({ items: [...onDuty].reverse(), nextCursor: null }),
    async applyOnDuty(input) {
      await wait(400);
      const existing = onDuty.find((o) => o.id === input.clientRequestId);
      if (existing) return { request: existing, replay: true };
      const days = Math.round((Date.parse(input.to) - Date.parse(input.from)) / 864e5) + 1;
      const r: OnDutyRequest = {
        id: input.clientRequestId, kind: input.kind, from: input.from, to: input.to, session: input.session, place: input.place ?? '', reason: input.reason,
        dayCount: input.session === 'full' ? days : 0.5, status: 'pending_head', rev: 0, createdAt: new Date().toISOString(),
      };
      onDuty.push(r);
      return { request: r, replay: false };
    },
    async cancelOnDuty(id) {
      await wait();
      const r = onDuty.find((o) => o.id === id);
      if (r) r.status = 'cancelled';
    },
    onDutyInbox: async () => {
      await wait();
      return { items: odInbox.filter((r) => r.status.startsWith('pending')), nextCursor: null };
    },
    async decideOnDuty(id, decision) {
      await wait();
      const r = odInbox.find((x) => x.id === id);
      if (!r) throw new ApiError('Not found', 404);
      r.status = decision;
      return r;
    },
    leaveInbox: async () => {
      await wait();
      return {
        items: inbox.filter((r) => r.status === 'pending_hr' || r.status === 'pending_head'),
        nextCursor: null,
      };
    },
    async decideLeave(id, decision) {
      await wait();
      const r = inbox.find((x) => x.id === id);
      if (!r) throw new ApiError('Not found', 404);
      r.status = decision;
      return r;
    },
    pendingCorrections: async () => ({ items: fixes.filter((f) => f.status === 'pending'), nextCursor: null }),
    async decideCorrection(id, decision) {
      await wait();
      const f = fixes.find((x) => x.id === id);
      if (f) f.status = decision;
    },
    employeeName: async () => ({ name: 'Meera Sample', employeeCode: 'AB-0012' }),
    reviewPunches: async () => ({ items: held.filter((h) => !h.done), nextCursor: null }),
    reviewPhoto: async () => {
      throw new ApiError('Photos are not in the demo.', 404);
    },
    async decidePunch(id) {
      await wait();
      const h = held.find((x) => x.id === id);
      if (!h || h.done) throw new ApiError('This punch was already decided', 409);
      h.done = true;
    },
    async teamCalendar(from, to) {
      await wait();
      const pick = (n: number) => addDays(from, n);
      const leave = [
        { employeeId: 'e2', name: 'Ravi Sample', team: 'sales', date: pick(2), half: false, leaveType: 'Casual leave', me: false },
        { employeeId: 'e2', name: 'Ravi Sample', team: 'sales', date: pick(3), half: false, leaveType: 'Casual leave', me: false },
        { employeeId: 'e3', name: 'Neha Sample', team: 'sales', date: pick(3), half: true, leaveType: 'Sick leave', me: false },
        { employeeId: 'e1', name: 'Meera Sample', team: 'sales', date: pick(5), half: false, leaveType: 'Earned leave', me: true },
      ].filter((l) => l.date <= to);
      return { from, to, scope: 'employee', teamSize: 6, truncated: false, holidays: [], leave };
    },
    async todaySummary() {
      await wait();
      return {
        date: istDate(),
        total: 9,
        truncated: false,
        counts: { present: 4, late: 1, on_leave: 1, not_in: 2, clocked_out: 1, off: 1 },
      };
    },
    async todayPeople(group) {
      await wait();
      const base = { employeeCode: 'AB-0001', team: 'sales', designation: 'Sales', off: null, shift: { start: '10:00', end: '19:00' } };
      const people = [
        { ...base, id: 'p1', name: 'Ravi Sample', status: 'present' as const, late: true, lateMinutes: 22, firstIn: new Date().toISOString() },
        { ...base, id: 'p2', name: 'Neha Sample', status: 'not_in' as const, late: false, lateMinutes: 0, firstIn: null },
      ];
      return { items: people.filter((p) => (group === 'late' ? p.late : p.status === group)), nextCursor: null };
    },

    // HR "All staff": sample people; each person page reuses the demo self data.
    async staffList(filter, cursor) {
      await wait();
      void cursor;
      const all = [
        { id: 'e1', employeeCode: 'AB-0010', status: 'active', name: 'Arjun Demo', designation: 'Sales executive', team: 'sales', joinDate: '2024-03-25', phone: '' },
        { id: 'e2', employeeCode: 'AB-0011', status: 'active', name: 'Ravi Sample', designation: 'Buyer', team: 'procurement', joinDate: '2024-06-01', phone: '' },
        { id: 'e3', employeeCode: 'AB-0012', status: 'notice', name: 'Meera Sample', designation: 'Accountant', team: 'accounts', joinDate: '2023-11-10', phone: '' },
      ];
      const q = (filter.q ?? '').trim().toLowerCase();
      return {
        items: all.filter((e) => (!filter.team || e.team === filter.team) && (!q || e.name.toLowerCase().includes(q) || e.employeeCode.toLowerCase().startsWith(q))),
        nextCursor: null,
      };
    },
    staffMember: async () => m.me(),
    staffMonth: async (_id, month) => m.month(month),
    staffFace: async () => ({ status: 'enrolled', consentVersion: 'v1', consentCurrent: true, currentConsentVersion: 'v1', enrolledAt: '2026-11-01T05:00:00Z' }),
    staffLeaveBalances: async (_id, year) => m.leaveBalances(year),
    staffLeave: async () => m.myLeave(),
    staffSalary: async () => m.mySalary(),
    staffPayslips: async () => {
      const p = await m.payslips();
      return { items: p.items.map((r) => ({ ...r, released: true })), nextCursor: null };
    },
    staffPayslipPdf: async () => {
      throw new ApiError('PDFs are not in the demo.', 400);
    },
  };
  return m;
}
