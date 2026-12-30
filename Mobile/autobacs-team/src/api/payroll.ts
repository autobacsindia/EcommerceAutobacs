/**
 * The month's payroll: the same /hr routes as "Payroll" on the website. HR prepares, checks and
 * locks; approve, re-open and payments are admin only ON THE SERVER. Every figure is the
 * server's. Every step carries the version on screen, so a changed month is refused.
 */
import { istMonth } from '../lib/dates';
import { ApiError, type Http } from './http';
import type { StaffPayslipRow } from './types';

export type PayrollRow = StaffPayslipRow & { employee: string; name: string; employeeCode: string; warnings: string[] };
export type PayrollRun = {
  id: string; month: string; status: 'draft' | 'locked' | 'approved'; rev: number; employeeCount: number;
  totals: { grossPaise: number; deductionsPaise: number; netPaise: number };
  /** Payslips whose deductions are above earnings: the server refuses to lock while there are any. */
  blockedCount: number;
  skipped: { employee: string; name: string; reason: string }[];
  /** What the figures were worked out from. Approving sends it back, so a changed month is refused. */
  fingerprint: string;
  payoutsCount: number;
  payslips: PayrollRow[];
};
export type RunLine = { code: string; label: string; kind: 'earning' | 'deduction' | 'employer'; amountPaise: number; calc: string };
export type RunPayslip = { number: string; netPaise: number; lines: RunLine[] };
export type ExtraKind = 'bonus' | 'arrears' | 'other_earning' | 'leave_encashment' | 'advance_recovery' | 'other_deduction';
export type ExtraLine = { id: string; employee: string; kind: ExtraKind; amountPaise: number; earning: boolean; reason: string; system: boolean; cancelled: boolean };
export type ExtraLineInput = { employeeId: string; kind: ExtraKind; amountPaise: number; reason: string; clientRequestId: string };

export interface PayrollApi {
  /** null = this month is not prepared yet. */
  run(month: string): Promise<PayrollRun | null>;
  payslip(employeeId: string, payslipId: string): Promise<RunPayslip>;
  prepare(month: string): Promise<PayrollRun>;
  recompute(month: string, rev: number): Promise<PayrollRun>;
  lock(month: string, rev: number): Promise<PayrollRun>;
  unlock(month: string, rev: number, reason: string): Promise<PayrollRun>;
  extraLines(month: string): Promise<ExtraLine[]>;
  /** The same clientRequestId again is the same line, never a second one. */
  addExtraLine(month: string, input: ExtraLineInput): Promise<ExtraLine>;
  removeExtraLine(id: string): Promise<ExtraLine>;
  // admin only
  approve(month: string, rev: number, fingerprint: string): Promise<PayrollRun>;
  reopen(month: string, rev: number, reason: string): Promise<PayrollRun>;
  /** Raises the salary payments that are still missing; never one twice. */
  raisePayments(month: string): Promise<void>;
}

const enc = encodeURIComponent;

export function createPayrollApi(http: Pick<Http, 'get' | 'post'>): PayrollApi {
  const at = (month: string) => `/hr/payroll/${enc(month)}`;
  const step = async (path: string, body: object = {}) => (await http.post<{ run: PayrollRun }>(path, body)).run;
  return {
    async run(month) {
      try {
        return (await http.get<{ run: PayrollRun }>(at(month))).run;
      } catch (err) {
        // Only the server's own "not prepared" is an empty month; any other 404 is a fault to show.
        if (err instanceof ApiError && err.status === 404 && /no payroll for this month/i.test(err.message)) return null;
        throw err;
      }
    },
    payslip: async (employeeId, id) => (await http.get<{ payslip: RunPayslip }>(`/hr/employees/${enc(employeeId)}/payslips/${enc(id)}`)).payslip,
    prepare: (month) => step(`${at(month)}/prepare`),
    recompute: (month, rev) => step(`${at(month)}/recompute`, { rev }),
    lock: (month, rev) => step(`${at(month)}/lock`, { rev }),
    unlock: (month, rev, reason) => step(`${at(month)}/unlock`, { rev, reason }),
    extraLines: async (month) => (await http.get<{ items?: ExtraLine[] }>(`${at(month)}/adjustments`)).items ?? [],
    addExtraLine: async (month, input) => (await http.post<{ adjustment: ExtraLine }>(`${at(month)}/adjustments`, input)).adjustment,
    removeExtraLine: async (id) => (await http.post<{ adjustment: ExtraLine }>(`/hr/adjustments/${enc(id)}/cancel`, { reason: 'Removed in the RV Team app' })).adjustment,
    approve: (month, rev, fingerprint) => step(`${at(month)}/approve`, { rev, fingerprint }),
    reopen: (month, rev, reason) => step(`${at(month)}/reopen`, { rev, reason }),
    raisePayments: async (month) => { await http.post(`${at(month)}/payouts`, {}); },
  };
}

/** Demo: two made-up people. This stands in for the server, so here (and only here) figures are worked out. */
export function createMockPayroll(): PayrollApi {
  const PEOPLE = [{ employee: 'e1', name: 'Arjun Demo', employeeCode: 'AB-0010', basic: 3_200_000 }, { employee: 'e2', name: 'Ravi Sample', employeeCode: 'AB-0011', basic: 1_850_050 }];
  const runs = new Map<string, PayrollRun>();
  const extras = new Map<string, (ExtraLine & { key: string })[]>();
  const wait = () => new Promise((r) => setTimeout(r, 300));
  const linesOf = (month: string, employee: string): RunLine[] => [
    { code: 'basic', label: 'Basic', kind: 'earning', amountPaise: PEOPLE.find((p) => p.employee === employee)!.basic, calc: '31 of 31 days' },
    { code: 'marks', label: 'Late/early marks', kind: 'deduction', amountPaise: 51_613, calc: '4 marks → ½ day LOP' },
    { code: 'pf_employer', label: 'PF, company share', kind: 'employer', amountPaise: 180_000, calc: '12% of ₹15,000' },
    ...(extras.get(month) ?? []).filter((a) => a.employee === employee && !a.cancelled)
      .map((a): RunLine => ({ code: `adj_${a.id}`, label: a.reason, kind: a.earning ? 'earning' : 'deduction', amountPaise: a.amountPaise, calc: '' })),
  ];
  const worked = (month: string, rev: number): PayrollRun => {
    const sum = (ls: RunLine[], kind: string) => ls.filter((l) => l.kind === kind).reduce((s, l) => s + l.amountPaise, 0);
    const payslips = PEOPLE.map((p, i): PayrollRow => {
      const ls = linesOf(month, p.employee);
      const [grossPaise, deductionsPaise] = [sum(ls, 'earning'), sum(ls, 'deduction')];
      const over = deductionsPaise > grossPaise;
      return {
        id: `${month}-${p.employee}`, number: `PS-${month}-${p.employeeCode}`, month, kind: 'monthly', employee: p.employee, name: p.name, employeeCode: p.employeeCode, released: false,
        grossPaise, deductionsPaise, netPaise: over ? 0 : grossPaise - deductionsPaise, warnings: [...(over ? ['deductions_exceed_earnings'] : []), ...(i ? ['attendance_needs_review'] : [])],
      };
    });
    const total = (k: 'grossPaise' | 'deductionsPaise' | 'netPaise') => payslips.reduce((s, p) => s + p[k], 0);
    return {
      id: `run-${month}`, month, status: 'draft', rev, employeeCount: payslips.length, blockedCount: payslips.filter((p) => p.warnings.includes('deductions_exceed_earnings')).length,
      totals: { grossPaise: total('grossPaise'), deductionsPaise: total('deductionsPaise'), netPaise: total('netPaise') },
      skipped: [{ employee: 'e3', name: 'Meera Sample', reason: 'No salary set for this month' }], fingerprint: `f${rev}`, payoutsCount: 0, payslips,
    };
  };
  const step = async (month: string, rev: number, from: PayrollRun['status'], to: (run: PayrollRun) => Partial<PayrollRun>) => {
    await wait();
    const run = runs.get(month);
    if (!run) throw new ApiError('No payroll for this month yet. Prepare it first.', 404);
    if (run.rev !== rev) throw new ApiError('Someone changed this payroll since you opened it. Reload and try again.', 409);
    if (run.status !== from) throw new ApiError(`This payroll is ${run.status}.`, 409);
    const next = { ...run, ...to(run), rev: rev + 1 };
    runs.set(month, next);
    return next;
  };
  return {
    async run(month) { await wait(); return runs.get(month) ?? null; },
    async payslip(employee, id) {
      await wait();
      const month = id.slice(0, 7);
      const row = runs.get(month)?.payslips.find((p) => p.id === id);
      if (!row) throw new ApiError('Payslip not found', 404);
      return { number: row.number, netPaise: row.netPaise, lines: linesOf(month, employee) };
    },
    async prepare(month) {
      await wait();
      if (month >= istMonth()) throw new ApiError('This month has not ended yet. Payroll runs after the month is over.', 400);
      if (!runs.has(month)) runs.set(month, worked(month, 1));
      return runs.get(month)!;
    },
    recompute: (month, rev) => step(month, rev, 'draft', () => worked(month, rev)),
    lock: (month, rev) => step(month, rev, 'draft', () => ({ status: 'locked' })),
    unlock: (month, rev) => step(month, rev, 'locked', () => ({ status: 'draft' })),
    async extraLines(month) { await wait(); return (extras.get(month) ?? []).map((a) => ({ ...a })); },
    async addExtraLine(month, input) {
      await wait();
      const list = extras.get(month) ?? [];
      const seen = list.find((a) => a.key === input.clientRequestId);
      if (seen) return seen;
      const line = { id: `a${list.length + 1}`, key: input.clientRequestId, employee: input.employeeId, kind: input.kind, amountPaise: input.amountPaise, earning: !/recovery|deduction/.test(input.kind), reason: input.reason, system: false, cancelled: false };
      extras.set(month, [...list, line]);
      return line;
    },
    async removeExtraLine(id) {
      await wait();
      const line = [...extras.values()].flat().find((a) => a.id === id);
      if (!line) throw new ApiError('Adjustment not found', 404);
      line.cancelled = true;
      return line;
    },
    approve: (month, rev) => step(month, rev, 'locked', (r) => ({ status: 'approved', payoutsCount: r.employeeCount, payslips: r.payslips.map((p) => ({ ...p, released: true })) })),
    reopen: (month, rev) => step(month, rev, 'approved', () => ({ status: 'draft' })),
    async raisePayments() { await wait(); },
  };
}
