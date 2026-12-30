/** Payroll's words and checks (pure — tests/payroll.test.ts), the same as the website's. No figure is worked out here. */
import type { ExtraKind, ExtraLineInput, PayrollRun, RunLine } from '../api/payroll';
import { rupeesToPaise } from './money';

export const STEPS: { key: PayrollRun['status']; title: string; note: string }[] = [
  { key: 'draft', title: '1. Draft', note: 'HR checks it. Recalculate after attendance changes' },
  { key: 'locked', title: '2. Locked', note: 'Frozen and waiting for admin’s approval' },
  { key: 'approved', title: '3. Approved', note: 'Payslips released, salary payments raised' },
];
export const stepAt = (status?: PayrollRun['status']) => STEPS.findIndex((s) => s.key === status);

export const EXTRA_LABEL: Record<ExtraKind, string> = {
  bonus: 'Bonus', arrears: 'Arrears (pay owed from earlier)', other_earning: 'Other addition', leave_encashment: 'Leave encashment',
  advance_recovery: 'Salary advance recovery', other_deduction: 'Other deduction',
};
const ADDS: ExtraKind[] = ['bonus', 'arrears', 'other_earning', 'leave_encashment'];
export const EXTRA_OPTIONS = (Object.keys(EXTRA_LABEL) as ExtraKind[]).map((value) => ({ value, label: `${ADDS.includes(value) ? '+' : '−'} ${EXTRA_LABEL[value]}` }));

const WARNINGS: Record<string, string> = {
  attendance_needs_review: 'Some days still need HR’s look', deductions_exceed_earnings: 'Deductions are above earnings', no_basic_for_pf: 'No “basic” line, so PF is not worked out',
};
export const warningText = (code: string) => WARNINGS[code] ?? code.replace(/_/g, ' ');

export type ExtraForm = { employeeId: string; kind: ExtraKind; amount: string; reason: string };
export function extraInput(f: ExtraForm): { problem: string } | { input: Omit<ExtraLineInput, 'clientRequestId'> } {
  if (!f.employeeId) return { problem: 'Pick the employee.' };
  const amountPaise = rupeesToPaise(f.amount);
  if (!amountPaise) return { problem: 'Enter the amount in rupees, for example 5000 or 2500.50.' };
  const reason = f.reason.trim();
  if (reason.length < 3) return { problem: 'Say what this is for (the employee sees it on the payslip).' };
  return { input: { employeeId: f.employeeId, kind: f.kind, amountPaise, reason } };
}

const KIND_TITLE: Record<RunLine['kind'], string> = { earning: 'Earnings', deduction: 'Deductions', employer: 'Paid by the company (not in take-home)' };
export const lineGroups = (lines: RunLine[]) =>
  (['earning', 'deduction', 'employer'] as const).map((kind) => ({ kind, title: KIND_TITLE[kind], lines: lines.filter((l) => l.kind === kind) })).filter((g) => g.lines.length);
