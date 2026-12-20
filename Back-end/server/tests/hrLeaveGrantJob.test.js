/**
 * The daily leave-grant job: it used to be a manual HR button only, so staff
 * who joined later (or monthly accruals nobody pressed) had 0 leave and every
 * apply failed with "Not enough leave". The grants themselves are idempotent
 * (tests/hrLeave.test.js); this pins WHICH periods the job grants on a day.
 */
import { jest } from '@jest/globals';

const yearlyGrant = jest.fn(async (y) => ({ year: y, inserted: 0 }));
const monthlyGrant = jest.fn(async (m) => ({ month: m, inserted: 0 }));
jest.unstable_mockModule('../services/hr/leave/balances.js', () => ({ yearlyGrant, monthlyGrant }));
const runCompOff = jest.fn(async () => ({ granted: 0 }));
jest.unstable_mockModule('../services/hr/leave/compOff.js', () => ({ runCompOff }));

const { grantsDue, runLeaveGrants } = await import('../services/hr/leave/cronJobs.js');

beforeEach(() => { yearlyGrant.mockClear(); monthlyGrant.mockClear(); runCompOff.mockClear(); });

describe('grantsDue (IST)', () => {
  it('mid-year: this year and this month only', () => {
    expect(grantsDue(new Date('2026-06-15T06:00:00Z'))).toEqual({ years: [2026], month: '2026-06' });
  });
  it('December: next year too, so January leave can be applied for', () => {
    expect(grantsDue(new Date('2026-12-16T06:00:00Z'))).toEqual({ years: [2026, 2027], month: '2026-12' });
  });
  it('uses the IST date, not UTC (00:20 IST on 1 Jan is still 31 Dec in UTC)', () => {
    expect(grantsDue(new Date('2026-12-31T18:50:00Z'))).toEqual({ years: [2027], month: '2027-01' });
  });
  it('IST 31 Dec 23:00 is still December', () => {
    expect(grantsDue(new Date('2026-12-31T17:30:00Z'))).toEqual({ years: [2026, 2027], month: '2026-12' });
  });
});

describe('runLeaveGrants', () => {
  it('calls the idempotent grants for every due period', async () => {
    runCompOff.mockResolvedValueOnce({ granted: 0 });
    const out = await runLeaveGrants(new Date('2026-12-16T06:00:00Z'));
    expect(yearlyGrant.mock.calls).toEqual([[2026], [2027]]);
    expect(monthlyGrant.mock.calls).toEqual([['2026-12']]);
    expect(out.yearly).toHaveLength(2);
    expect(runCompOff).toHaveBeenCalledTimes(1);
    expect(out.compOff).toEqual({ granted: 0 });
  });
  it('a comp-off failure is reported in the result, the grants still count as done', async () => {
    monthlyGrant.mockResolvedValueOnce({ month: '2026-06', inserted: 0 });
    runCompOff.mockRejectedValueOnce(new Error('comp-off down'));
    const out = await runLeaveGrants(new Date('2026-06-15T06:00:00Z'));
    expect(out.monthly).toEqual({ month: '2026-06', inserted: 0 });
    expect(out.compOff).toEqual({ error: 'comp-off down' });
  });
  it('a failing grant rejects (the scheduler logs it) instead of being swallowed', async () => {
    yearlyGrant.mockRejectedValueOnce(new Error('db down'));
    await expect(runLeaveGrants(new Date('2026-06-15T06:00:00Z'))).rejects.toThrow('db down');
  });
});
