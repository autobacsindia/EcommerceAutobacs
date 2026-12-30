/**
 * The new-salary form (pure — tests/salaryForm.test.ts): the website's fields and checks. HR
 * types monthly amounts; PF, ESI and PT are worked out by payroll. Nothing is added up here.
 */
import type { SalaryInput, SalaryStructure } from '../api/types';
import { istMonth } from '../lib/dates';
import { paiseToTyped, rupeesToPaise } from './money';

/** `added` = a line HR typed in now, so its short code can still be chosen. */
export type SalaryLine = { key: number; code: string; label: string; kind: 'earning' | 'deduction'; rupees: string; prorate: boolean; added?: boolean };
export type SalaryForm = {
  from: string; lines: SalaryLine[]; pfApplicable: boolean; esiApplicable: boolean; punctualityBonusEligible: boolean; tds: string; reason: string;
};

const START: Omit<SalaryLine, 'key'>[] = [
  { code: 'basic', label: 'Basic', kind: 'earning', rupees: '', prorate: true },
  { code: 'hra', label: 'House rent allowance', kind: 'earning', rupees: '', prorate: true },
  { code: 'special', label: 'Special allowance', kind: 'earning', rupees: '', prorate: true },
];

/** A raise starts from the salary in force; the first one from the usual three lines. */
export const salaryForm = (latest?: SalaryStructure): SalaryForm => ({
  from: istMonth(),
  lines: (latest?.components.map((c) => ({ ...c, rupees: paiseToTyped(c.monthlyPaise) })) ?? START)
    .map(({ code, label, kind, rupees, prorate }, key) => ({ key, code, label, kind, rupees, prorate })),
  pfApplicable: latest?.pfApplicable ?? true, esiApplicable: latest?.esiApplicable ?? true, punctualityBonusEligible: latest?.punctualityBonusEligible ?? true,
  tds: paiseToTyped(latest?.tdsMonthlyPaise ?? 0), reason: '',
});

export const newLine = (lines: SalaryLine[]): SalaryLine =>
  ({ key: Math.max(-1, ...lines.map((l) => l.key)) + 1, code: '', label: '', kind: 'earning', rupees: '', prorate: true, added: true });

/** The short code payroll knows a line by; made from its name when HR leaves it empty. */
export const lineCode = (l: Pick<SalaryLine, 'code' | 'label'>) =>
  l.code.trim().toLowerCase() || l.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 30);

export function salaryInput(f: SalaryForm, latest?: SalaryStructure): { problem: string } | { input: SalaryInput } {
  const components: SalaryInput['components'] = [];
  for (const l of f.lines) {
    const label = l.label.trim();
    if (!label) return { problem: 'Every line needs a name.' };
    const monthlyPaise = rupeesToPaise(l.rupees);
    if (monthlyPaise === null) return { problem: `${label}: enter the monthly amount in rupees (up to 2 decimals).` };
    const code = lineCode(l);
    if (!/^[a-z][a-z0-9_]{0,29}$/.test(code)) return { problem: `${label}: the short code must be small letters, for example travel.` };
    if (components.some((c) => c.code === code)) return { problem: `Two lines have the short code “${code}”. Give one of them another.` };
    components.push({ code, label, kind: l.kind, monthlyPaise, prorate: l.prorate });
  }
  const tdsMonthlyPaise = rupeesToPaise(f.tds || '0');
  if (tdsMonthlyPaise === null) return { problem: 'TDS: enter rupees, 0 if none.' };
  const reason = f.reason.trim();
  if (reason.length < 3) return { problem: 'Say why (for example “Joining salary” or “Annual raise”).' };
  return {
    input: {
      effectiveFrom: f.from, components, pfApplicable: f.pfApplicable, esiApplicable: f.esiApplicable, punctualityBonusEligible: f.punctualityBonusEligible,
      // Not on the form, as on the website: carried over from the salary in force.
      pfCapAtCeiling: latest?.pfCapAtCeiling ?? true, ptState: latest?.ptState ?? '', tdsMonthlyPaise, reason,
    },
  };
}
