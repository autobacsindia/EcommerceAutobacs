/**
 * Owner decision, 2026-12-03: office hours are 10:00–18:00 IST, Monday–Saturday.
 * Every office clock in the server must agree on that default — follow-up ladder,
 * hot soup, task alerts, customer progress notes, My delays, Meta-lead
 * deadlines, and the HR fallback shift. Pure: no DB, no env (an empty env
 * stands in for "nothing set on Railway").
 */
import { jest } from '@jest/globals';
import { DEFAULT_OFFICE, OFFICE_DAY_MIN, DEFAULT_SLA_MIN, loadFollowUpConfig } from '../config/followUp.js';
import { DEFAULT_SOUP_SLA_MIN } from '../config/hotSoup.js';
import { loadCustomerProgressConfig } from '../config/customerProgress.js';
import { loadTaskAlertConfig } from '../config/taskAlerts.js';
import { META_LEAD_OFFICE } from '../config/leadConstants.js';
import { DELAY_DEFAULTS } from '../services/myDelaysService.js';
import { FALLBACK_SHIFT } from '../services/hr/attendance/dayRules.js';
import { PAYROLL_DEFAULTS } from '../services/hr/payroll/rules.js';

const TEN = 10 * 60;
const SIX_PM = 18 * 60;
const MON_SAT = [1, 2, 3, 4, 5, 6];

describe('default office hours are 10:00–18:00 IST, Mon–Sat', () => {
  it('the follow-up config (source for every office clock)', () => {
    expect(DEFAULT_OFFICE).toEqual({ startMinute: TEN, endMinute: SIX_PM, days: MON_SAT });
    expect(OFFICE_DAY_MIN).toBe(480);
    expect(loadFollowUpConfig({}, () => {}).office).toMatchObject({ startMinute: TEN, endMinute: SIX_PM, days: MON_SAT });
  });

  it('an unusable override falls back to 10:00–18:00, not the old 09:30–18:30', () => {
    const log = jest.fn();
    const cfg = loadFollowUpConfig({ FOLLOWUP_OFFICE_START: '17:30', FOLLOWUP_OFFICE_END: '18:00' }, log);
    expect(cfg.office).toMatchObject({ startMinute: TEN, endMinute: SIX_PM });
    expect(cfg.problems.join(' ')).toMatch('10:00–18:00');
  });

  it('task alerts and customer progress read the same clock', () => {
    expect(loadTaskAlertConfig({}, () => {}).office).toMatchObject({ startMinute: TEN, endMinute: SIX_PM, days: MON_SAT });
    const cp = loadCustomerProgressConfig({});
    expect(cp.office).toMatchObject({ startMinute: TEN, endMinute: SIX_PM });
    expect(cp.reassureAfterMin % 480).toBe(0); // whole 8-hour office days
  });

  it('"one office day" SLAs are 480 minutes everywhere', () => {
    expect(DEFAULT_SLA_MIN.own_stock).toBe(480);
    expect(DEFAULT_SLA_MIN.with_supplier).toBe(3 * 480);
    expect(DEFAULT_SOUP_SLA_MIN['leave.head']).toBe(480);
    expect(DEFAULT_SOUP_SLA_MIN['quotation.customer']).toBe(2 * 480);
  });

  it('My delays uses the same office hours and office day', () => {
    expect(DELAY_DEFAULTS.office).toEqual({ startMin: TEN, endMin: SIX_PM, days: MON_SAT });
    expect(DELAY_DEFAULTS.slaMinutes.own_stock).toBe(480);
    expect(DELAY_DEFAULTS.parcelNoEtaMinutes).toBe(3 * 480);
  });

  it('Meta-lead follow-up deadlines live inside 10:00–18:00', () => {
    expect(META_LEAD_OFFICE).toEqual({ startHour: 10, endHour: 18, days: MON_SAT });
  });

  it('the HR fallback shift is 10:00–18:00 with an 8-hour full day', () => {
    expect(FALLBACK_SHIFT).toMatchObject({ start: '10:00', end: '18:00', fullDayMinutes: 480, overtimeAfterMinutes: 480 });
    expect(PAYROLL_DEFAULTS.defaultShiftMinutes).toBe(480);
  });
});
