/**
 * Leave set up by HR: the kinds of leave, giving it out, closing a year, and comp-off by hand.
 * The same /hr routes as "Leave types" on the website; HR and admin only on the server.
 * Quotas and balances travel as HALF-days, and every figure is worked out by the server.
 */
import type { Http } from './http';
import { ApiError } from './http';
import type { CompOffSummary, LeaveType } from './types';
import { addDays, istDate } from '../lib/dates';

export type LeaveAccrual = NonNullable<LeaveType['accrual']>;
/** A leave type with everything HR may set. `rev` = the version on screen (409 when someone changed it since). */
export type LeaveTypeSetup = LeaveType & {
  annualQuotaHalfDays: number; accrual: LeaveAccrual; carryForwardMaxHalfDays: number; documentAfterDays: number;
  sandwich: boolean; encashable: boolean; rev: number;
};
export type LeaveTypeInput = Partial<Omit<LeaveTypeSetup, 'id' | 'rev'>>;
export type GrantPeriod = { year: number } | { month: string };
export type YearEndRow = { employee: string; name: string; employeeCode: string; leaveType: string; leaveTypeCode: string; leaveTypeName: string; balanceBefore: number; carry: number; lapse: number };
export type YearEndPreview = {
  year: number; nextYear: number; rows: YearEndRow[]; truncated: boolean;
  totals: { employees: number; carriedHalfDays: number; lapsedHalfDays: number; alreadyClosed: number };
};
export type YearEndResult = { year: number; carriedHalfDays: number; lapsedHalfDays: number; rowsClosed: number };
/** 1 | 2 half-days adds, -1 | -2 takes back. The same clientRequestId again is the same change. */
export type CompOffChange = { workDate: string; halfDays: 1 | 2 | -1 | -2; reason: string; clientRequestId: string };
export type CompOffChanged = { entry: { workDate: string; deltaHalfDays: number }; summary: CompOffSummary };
export type CompOffRun = { skipped?: unknown; granted?: number; reversed?: number; lapsed?: number };

export interface LeaveSetupApi {
  /** Switched-off types too. */
  types(): Promise<LeaveTypeSetup[]>;
  createType(input: LeaveTypeInput): Promise<LeaveTypeSetup>;
  updateType(id: string, rev: number, input: LeaveTypeInput): Promise<LeaveTypeSetup>;
  /** Adds the standard types that are not there yet. */
  addStandard(): Promise<void>;
  /** Safe to repeat: anyone who already has it is skipped. */
  grant(period: GrantPeriod): Promise<{ inserted: number }>;
  /** Works it out and changes nothing. */
  yearEndPreview(year: number): Promise<YearEndPreview>;
  closeYear(year: number): Promise<YearEndResult>;
  compOff(employeeId: string): Promise<CompOffSummary>;
  changeCompOff(employeeId: string, input: CompOffChange): Promise<CompOffChanged>;
  /** Tonight's comp-off check, now. */
  runCompOff(): Promise<CompOffRun>;
}

export function createLeaveSetupApi(http: Http): LeaveSetupApi {
  const enc = encodeURIComponent;
  return {
    types: async () => (await http.get<{ items?: LeaveTypeSetup[] }>('/hr/leave-types')).items ?? [],
    createType: async (input) => (await http.post<{ leaveType: LeaveTypeSetup }>('/hr/leave-types', input)).leaveType,
    updateType: async (id, rev, input) => (await http.patch<{ leaveType: LeaveTypeSetup }>(`/hr/leave-types/${enc(id)}`, { ...input, rev, reason: '' })).leaveType,
    addStandard: async () => { await http.post('/hr/leave-types/seed-defaults', {}); },
    grant: (period) => http.post<{ inserted: number }>('/hr/leave/grants', period),
    yearEndPreview: (year) => http.get<YearEndPreview>(`/hr/leave/year-end/preview?year=${year}`),
    closeYear: (year) => http.post<YearEndResult>('/hr/leave/year-end', { year }),
    compOff: (id) => http.get<CompOffSummary>(`/hr/employees/${enc(id)}/comp-off`),
    changeCompOff: (id, input) => http.post<CompOffChanged>(`/hr/employees/${enc(id)}/comp-off`, input),
    runCompOff: () => http.post<CompOffRun>('/hr/comp-off/run', {}),
  };
}

/** Demo: made-up types and people, kept in memory. */
export function createMockLeaveSetup(): LeaveSetupApi {
  const wait = () => new Promise((r) => setTimeout(r, 300));
  const base = { paid: true, allowHalfDay: true, minNoticeDays: 0, allowNegative: false, active: true, documentAfterDays: 0, carryForwardMaxHalfDays: 0, sandwich: false, encashable: false, rev: 0 };
  const types: LeaveTypeSetup[] = [
    { ...base, id: 'cl', code: 'CL', name: 'Casual leave', annualQuotaHalfDays: 16, accrual: 'yearly_upfront', minNoticeDays: 1 },
    { ...base, id: 'el', code: 'EL', name: 'Earned leave', annualQuotaHalfDays: 24, accrual: 'monthly', carryForwardMaxHalfDays: 60, allowHalfDay: false, encashable: true, minNoticeDays: 7, sandwich: true },
    { ...base, id: 'lop', code: 'LOP', name: 'Leave without pay', paid: false, annualQuotaHalfDays: 0, accrual: 'yearly_upfront', allowNegative: true },
    { ...base, id: 'comp', code: 'COMP', name: 'Comp-off', annualQuotaHalfDays: 0, accrual: 'comp_off' },
  ];
  const given = new Set<string>();
  let closed = false;
  const worked = addDays(istDate(), -5);
  let compOff: CompOffSummary = {
    enabled: true, expiryDays: 60, balance: 3, pending: 0, available: 3,
    credits: [{ workDate: worked, expiresOn: addDays(worked, 60), earned: 2, used: 0, lapsed: 0, left: 2, expired: false }],
  };
  return {
    async types() { await wait(); return types.map((t) => ({ ...t })); },
    async createType(input) {
      await wait();
      if (types.some((t) => t.code === input.code)) throw new ApiError(`A leave type with code ${input.code} already exists`, 409);
      const t = { ...base, ...input, id: String(input.code) } as LeaveTypeSetup;
      types.push(t);
      return t;
    },
    async updateType(id, rev, input) {
      await wait();
      const t = types.find((x) => x.id === id);
      if (!t || t.rev !== rev) throw new ApiError('This leave type was changed by someone else. Reload and try again.', 409);
      return { ...Object.assign(t, input, { rev: rev + 1 }) };
    },
    async addStandard() { await wait(); },
    async grant(period) { await wait(); const key = JSON.stringify(period); const first = !given.has(key); given.add(key); return { inserted: first ? 6 : 0 }; },
    async yearEndPreview(year) {
      await wait();
      const row = { leaveType: 'el', leaveTypeCode: 'EL', leaveTypeName: 'Earned leave' };
      const rows = closed ? [] : [
        { ...row, employee: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010', balanceBefore: 70, carry: 60, lapse: 10 },
        { ...row, employee: 'e2', name: 'Ravi Sample with a very long name', employeeCode: 'AB-0011', balanceBefore: 7, carry: 7, lapse: 0 },
      ];
      return { year, nextYear: year + 1, rows, truncated: false, totals: { employees: rows.length, carriedHalfDays: closed ? 0 : 67, lapsedHalfDays: closed ? 0 : 10, alreadyClosed: closed ? 2 : 0 } };
    },
    async closeYear(year) { await wait(); const first = !closed; closed = true; return { year, carriedHalfDays: first ? 67 : 0, lapsedHalfDays: first ? 10 : 0, rowsClosed: first ? 2 : 0 }; },
    async compOff() { await wait(); return compOff; },
    async changeCompOff(_id, input) {
      await wait();
      if (input.halfDays < 0 && input.workDate !== worked) throw new ApiError('There is no comp-off for that day to take back', 409);
      const left = compOff.balance + input.halfDays;
      compOff = { ...compOff, balance: left, available: left };
      return { entry: { workDate: input.workDate, deltaHalfDays: input.halfDays }, summary: compOff };
    },
    async runCompOff() { await wait(); return { granted: 2, reversed: 0, lapsed: 1 }; },
  };
}
