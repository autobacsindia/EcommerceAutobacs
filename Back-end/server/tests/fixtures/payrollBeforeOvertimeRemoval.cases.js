/**
 * Made-up employees covering every salary rule. The sibling .json holds what
 * payroll gave them BEFORE overtime was removed (develop, 29 Dec 2026).
 */
const R = (rupees) => Math.round(rupees * 100);
const comp = (code, rupees, prorate = true) => ({ code, label: code.toUpperCase(), kind: 'earning', monthlyPaise: R(rupees), prorate });
const pay = (basic, hra, special, extra = {}) => ({
  components: [comp('basic', basic), comp('hra', hra), comp('special', special)],
  pfApplicable: true, pfCapAtCeiling: true, esiApplicable: true, ptState: 'Kerala',
  overtimeEligible: true, overtimeMultiplier: null, punctualityBonusEligible: true, tdsMonthlyPaise: 0, ...extra,
});
const days = (x = {}) => ({
  daysInMonth: 31, lopDays: 0, marks: 0, marksLopDays: 0, lateCount: 0, earlyCount: 0, absentUnapproved: 0, shiftMinutes: 480, presentDays: 27, leaveDays: 0, ...x,
});
const PT = { Kerala: [{ fromPaise: R(12000), ptPaise: R(120) }, { fromPaise: R(18000), ptPaise: R(180) }, { fromPaise: R(30000), ptPaise: R(208) }] };

export const CASES = [
  { name: 'full month, ₹30,000', structure: pay(15000, 6000, 9000), summary: days() },
  { name: 'under the ESI limit, ₹18,000', structure: pay(9000, 3600, 5400), summary: days() },
  { name: 'just under a professional-tax step', structure: pay(9000, 3600, 5399), summary: days(), settings: { punctualityBonusPaise: 0 } },
  { name: 'late marks cost half a day, half bonus', structure: pay(15000, 6000, 9000), summary: days({ marks: 3, lateCount: 2, earlyCount: 1, marksLopDays: 0.5 }) },
  { name: 'absent two days and six marks', structure: pay(12000, 4800, 3200), summary: days({ lopDays: 2, absentUnapproved: 2, marks: 6, lateCount: 6, marksLopDays: 1 }) },
  { name: 'half day unpaid leave', structure: pay(10000, 4000, 2000), summary: days({ lopDays: 0.5, leaveDays: 3 }) },
  { name: 'joined on the 16th', structure: pay(20000, 8000, 12000), summary: days(), employee: { joinDate: '2026-12-16' } },
  { name: 'left on the 10th', structure: pay(20000, 8000, 12000), summary: days({ lopDays: 1, absentUnapproved: 1 }), employee: { exitDate: '2026-12-10' } },
  { name: 'fixed 30-day month', structure: pay(15000, 6000, 9000), summary: days({ lopDays: 1 }), settings: { monthDayBasis: 'fixed_30' } },
  { name: 'tax, fixed allowance and a recovery', structure: pay(40000, 16000, 24000, { components: [comp('basic', 40000), comp('hra', 16000), comp('phone', 1000, false)], tdsMonthlyPaise: R(2500), esiApplicable: false }), summary: days({ lopDays: 3 }), adjustments: [{ _id: 'a1', kind: 'advance_recovery', amountPaise: R(3000), reason: 'Advance' }, { _id: 'a2', kind: 'bonus', amountPaise: R(1500), reason: 'Diwali' }] },
  { name: 'no PF, no ESI, no bonus', structure: pay(11000, 4400, 2600, { pfApplicable: false, esiApplicable: false, punctualityBonusEligible: false }), summary: days({ marks: 5, lateCount: 5, marksLopDays: 0.5 }) },
];

export const inputOf = (c, payrollRules, extraSummary = {}) => ({
  month: '2026-12', structure: c.structure, summary: { ...c.summary, ...extraSummary }, employee: c.employee || {},
  rules: payrollRules({ ptSlabs: PT, ...(c.settings || {}) }), adjustments: c.adjustments || [],
});
