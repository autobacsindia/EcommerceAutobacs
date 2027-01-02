/**
 * TanStack Query keys for the HR panel. Kept here rather than in
 * hooks/queries/keys.ts because this session owns only lib/hr/** (ADR §3); the
 * shape follows that factory (prefix → list → params) so invalidating a prefix
 * refreshes every variant. Move it into keys.ts when the HR work lands.
 */
import { normalizeParams } from '@/hooks/queries/keys';

type Params = Record<string, string | undefined>;

export const hrKeys = {
  all: ['hr'] as const,
  employees: () => [...hrKeys.all, 'employees'] as const,
  employeeList: (p: Params) => [...hrKeys.employees(), 'list', normalizeParams(p)] as const,
  employee: (id: string) => [...hrKeys.employees(), 'detail', id] as const,
  employeeLogin: (id: string) => [...hrKeys.employees(), 'login', id] as const,
  /** The Logins screen: everyone who can, or could, sign in. */
  staffLogins: (state: string) => [...hrKeys.all, 'logins', 'all', state] as const,
  logins: (q: string) => [...hrKeys.all, 'logins', q] as const,
  alerts: (id: string) => [...hrKeys.employees(), 'alerts', id] as const,
  day: (id: string, date: string) => [...hrKeys.employees(), 'day', id, date] as const,
  exit: (id: string) => [...hrKeys.employees(), 'exit', id] as const,
  devices: (id: string) => [...hrKeys.employees(), 'devices', id] as const,
  balances: (id: string, year: number) => [...hrKeys.employees(), 'balances', id, year] as const,
  compOff: (id: string) => [...hrKeys.employees(), 'compOff', id] as const,
  compOffBalances: () => [...hrKeys.leave(), 'compOffBalances'] as const,
  /** One employee's leave history (useInfiniteQuery). Under employees(), so balance changes refresh it too. */
  employeeLeave: (id: string) => [...hrKeys.employees(), 'leave', id] as const,
  /** One employee's work-from-home and on-duty requests (useInfiniteQuery). */
  employeeEarlyLeave: (id: string) => [...hrKeys.employees(), 'earlyLeave', id] as const,
  employeeAway: (id: string) => [...hrKeys.employees(), 'away', id] as const,
  today: (p: Params) => [...hrKeys.all, 'today', normalizeParams(p)] as const,
  teamToday: (p: Params) => [...hrKeys.all, 'teamToday', normalizeParams(p)] as const,
  teamTodayPeople: (p: Params) => [...hrKeys.all, 'teamTodayPeople', normalizeParams(p)] as const,
  leaveTypes: () => [...hrKeys.all, 'leaveTypes'] as const,
  yearEndPreview: (year: number) => [...hrKeys.all, 'year-end', year] as const,
  leave: () => [...hrKeys.all, 'leave'] as const,
  /** The paged inbox (useInfiniteQuery: { pages }). */
  leaveInbox: () => [...hrKeys.leave(), 'inbox'] as const,
  /** The sidebar badge (useQuery: one page). A separate key: a query and an
   *  infinite query must never share one, their cached shapes differ. */
  leaveBadge: () => [...hrKeys.leave(), 'badge'] as const,
  onDutyBadge: () => [...hrKeys.leave(), 'onDutyBadge'] as const,
  /** On-duty requests waiting for HR (paged, useInfiniteQuery). */
  earlyLeaveBadge: () => [...hrKeys.leave(), 'earlyLeaveBadge'] as const,
  earlyLeaveInbox: () => [...hrKeys.leave(), 'earlyLeaveInbox'] as const,
  onDutyInbox: () => [...hrKeys.leave(), 'onDutyInbox'] as const,
  payroll: () => [...hrKeys.all, 'payroll'] as const,
  payrollMonth: (month: string) => [...hrKeys.payroll(), month] as const,
  adjustments: (month: string) => [...hrKeys.payroll(), month, 'adjustments'] as const,
  payslip: (id: string) => [...hrKeys.payroll(), 'payslip', id] as const,
  documents: (employeeId: string) => [...hrKeys.employees(), 'documents', employeeId] as const,
  employeePayslips: (employeeId: string) => [...hrKeys.payroll(), 'employee', employeeId] as const,
  salary: (employeeId: string) => [...hrKeys.employees(), 'salary', employeeId] as const,
  announcements: () => [...hrKeys.all, 'announcements'] as const,
  announcementList: (status: string) => [...hrKeys.announcements(), 'list', status] as const,
  announcementSeen: (id: string) => [...hrKeys.announcements(), 'seen', id] as const,
  /** "Fix a day" requests waiting for HR (useInfiniteQuery). */
  fixes: () => [...hrKeys.all, 'fixes'] as const,
  /** Clock-ins/outs held for HR (face mismatch, late offline sync, location jump). */
  heldPunches: () => [...hrKeys.all, 'held-punches'] as const,
  heldPhoto: (id: string) => [...hrKeys.all, 'held-punches', 'photo', id] as const,
  /** Paged list of employees for the report (useInfiniteQuery). */
  reportPeople: (month: string) => [...hrKeys.all, 'report', month, 'people'] as const,
  employeeMonths: (id: string) => [...hrKeys.employees(), 'month', id] as const,
  employeeMonth: (id: string, month: string) => [...hrKeys.employeeMonths(id), month] as const,
  face: (id: string) => [...hrKeys.employees(), 'face', id] as const,
  reasons: (date: string, team?: string) => [...hrKeys.all, 'reasons', date, team || ''] as const,
  sites: () => [...hrKeys.all, 'sites'] as const,
  holidays: (year: number) => [...hrKeys.all, 'holidays', year] as const,
  shifts: () => [...hrKeys.all, 'shifts'] as const,
  /** HR history (useInfiniteQuery): everyone's, or one employee's. */
  history: (employeeId?: string) => [...hrKeys.all, 'history', employeeId || 'all'] as const,
  settings: () => [...hrKeys.all, 'settings'] as const,
};
