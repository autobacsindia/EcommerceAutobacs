import type { CompOffSummary } from '../src/api/types';
import { compOffHeadline, creditLine, isCompOffType, nextExpiry } from '../src/lib/compOff';

const credit = (over = {}) => ({ workDate: '2026-12-13', expiresOn: '2027-02-11', earned: 2, used: 0, lapsed: 0, left: 2, expired: false, ...over });
const summary = (over: Partial<CompOffSummary> = {}): CompOffSummary => ({
  enabled: true, expiryDays: 60, balance: 2, pending: 0, available: 2, credits: [credit()], ...over,
});

describe('comp-off wording', () => {
  test('a live credit shows what is left and its use-by date', () => {
    expect(creditLine(credit(), '2026-12-20')).toEqual({
      key: '2026-12-13', title: 'Worked Sun 13 Dec', sub: 'Use by Thu 11 Feb', chip: '1 left', tone: 'ok',
    });
  });
  test('a credit expiring within a week is a warning', () => {
    expect(creditLine(credit(), '2027-02-05').tone).toBe('warn');
  });
  test('used, expired and taken-back credits are grey', () => {
    expect(creditLine(credit({ used: 2, left: 0 }), '2026-12-20')).toMatchObject({ chip: 'Used', tone: 'grey' });
    expect(creditLine(credit({ expired: true, lapsed: 1, used: 1, left: 0 }), '2027-03-01')).toMatchObject({ chip: '0.5 expired', tone: 'grey' });
    expect(creditLine(credit({ earned: 0, left: 0 }), '2026-12-20')).toMatchObject({ chip: 'Taken back' });
  });
  test('headline: hidden when off or empty; pending is named', () => {
    expect(compOffHeadline(undefined)).toBeNull();
    expect(compOffHeadline(summary({ enabled: false }))).toBeNull();
    expect(compOffHeadline(summary({ credits: [], balance: 0, available: 0 }))).toBeNull();
    expect(compOffHeadline(summary())).toBe('1 comp-off day to use');
    expect(compOffHeadline(summary({ pending: 1, available: 1 }))).toBe('0.5 comp-off days to use (0.5 waiting for approval)');
  });
  test('the soonest use-by date of a credit with something left', () => {
    expect(nextExpiry(summary({ credits: [credit({ workDate: '2026-12-20', expiresOn: '2027-02-18' }), credit(), credit({ workDate: '2026-12-06', expiresOn: '2027-02-04', left: 0 })] }))).toBe('2027-02-11');
    expect(nextExpiry(summary({ credits: [] }))).toBeNull();
  });
  test('comp-off type: by accrual, or by code on an older server', () => {
    expect(isCompOffType({ accrual: 'comp_off', code: 'X' })).toBe(true);
    expect(isCompOffType({ accrual: undefined, code: 'COMP' })).toBe(true);
    expect(isCompOffType({ accrual: 'monthly', code: 'COMP' })).toBe(false);
  });
});
