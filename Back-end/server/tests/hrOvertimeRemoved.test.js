/**
 * Overtime was removed on 2026-12-29 (owner decision). Proof that salary did
 * not move: the same made-up employees, every line and total, against what
 * payroll gave them before the removal (fixtures/payrollBeforeOvertimeRemoval).
 */
import { readFileSync } from 'node:fs';
import { computePayslip } from '../services/hr/payroll/calculate.js';
import { payrollRules } from '../services/hr/payroll/rules.js';
import { CASES, inputOf } from './fixtures/payrollBeforeOvertimeRemoval.cases.js';

const before = JSON.parse(readFileSync(new URL('./fixtures/payrollBeforeOvertimeRemoval.json', import.meta.url), 'utf8'));
const plain = (x) => JSON.parse(JSON.stringify(x));

describe('salary is the same after overtime was removed', () => {
  test('every case has a "before" figure', () => {
    expect(Object.keys(before).sort()).toEqual(CASES.map((c) => c.name).sort());
  });

  test.each(CASES.map((c) => [c.name, c]))('%s', (name, c) => {
    const { overtimeMinutes, ...attendance } = before[name].attendance;
    expect(overtimeMinutes).toBe(0);
    expect(plain(computePayslip(inputOf(c, payrollRules)))).toEqual({ ...before[name], attendance });
  });

  test.each(CASES.map((c) => [c.name, c]))('leftover overtime figures add nothing: %s', (name, c) => {
    const after = computePayslip({
      ...inputOf(c, payrollRules, { otApprovedMinutes: 120, overtimeApprovedMinutes: 120 }),
      rules: payrollRules({ ...(c.settings || {}), ptSlabs: inputOf(c, payrollRules).rules.ptSlabs, overtimeMultiplier: 2 }),
    });
    expect(after.netPaise).toBe(before[name].netPaise);
    expect(after.lines.some((l) => l.code === 'overtime')).toBe(false);
  });
});
