/**
 * Office hours are the company's (config/officeHours.js), Monday–Saturday.
 * Every office clock in the server must agree on them — follow-up ladder,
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

import { officeHoursOn } from '../config/officeHours.js';
import { shiftOn } from '../services/hr/attendance/time.js';

const MON_SAT = [1, 2, 3, 4, 5, 6];

describe('every office clock follows the company hours of the day, Mon–Sat', () => {
  it('10:00–18:00 up to 31 Dec 2026, 09:00–17:00 from 1 Jan 2027', () => {
    for (const day of ['2026-01-05', '2026-12-03', '2026-12-31']) expect(officeHoursOn(day)).toMatchObject({ start: '10:00', end: '18:00', startMinute: 600, endMinute: 1080 });
    for (const day of ['2027-01-01', '2027-01-02', '2028-06-01']) expect(officeHoursOn(day)).toMatchObject({ start: '09:00', end: '17:00', startMinute: 540, endMinute: 1020 });
  });

  it('no clock carries hours of its own', () => {
    const clocks = [
      DEFAULT_OFFICE, loadFollowUpConfig({}, () => {}).office, loadTaskAlertConfig({}, () => {}).office,
      loadCustomerProgressConfig({}).office, DELAY_DEFAULTS.office, META_LEAD_OFFICE,
    ];
    for (const c of clocks) {
      expect(c.days).toEqual(MON_SAT);
      for (const k of ['startMinute', 'endMinute', 'startMin', 'endMin', 'startHour', 'endHour']) expect(c[k]).toBeUndefined();
    }
  });

  it('an unusable override falls back to the company hours; a usable one is kept', () => {
    const cfg = loadFollowUpConfig({ FOLLOWUP_OFFICE_START: '17:30', FOLLOWUP_OFFICE_END: '18:00' }, jest.fn());
    expect(cfg.office.startMinute).toBeUndefined();
    expect(cfg.problems.join(' ')).toMatch('company hours');
    expect(loadFollowUpConfig({ FOLLOWUP_OFFICE_START: '08:00', FOLLOWUP_OFFICE_END: '16:00' }, jest.fn()).office).toMatchObject({ startMinute: 480, endMinute: 960 });
  });

  it('"one office day" SLAs are 480 minutes everywhere', () => {
    expect(OFFICE_DAY_MIN).toBe(480);
    expect(loadCustomerProgressConfig({}).reassureAfterMin % 480).toBe(0);
    expect(DEFAULT_SLA_MIN.own_stock).toBe(480);
    expect(DEFAULT_SLA_MIN.with_supplier).toBe(3 * 480);
    expect(DEFAULT_SOUP_SLA_MIN['leave.head']).toBe(480);
    expect(DEFAULT_SOUP_SLA_MIN['quotation.customer']).toBe(2 * 480);
    expect(DELAY_DEFAULTS.slaMinutes.own_stock).toBe(480);
    expect(DELAY_DEFAULTS.parcelNoEtaMinutes).toBe(3 * 480);
  });

  it('the HR shift is the company hours of that day, an 8-hour full day', () => {
    expect(shiftOn('2026-12-31', FALLBACK_SHIFT)).toMatchObject({ start: '10:00', end: '18:00', fullDayMinutes: 480, graceMinutes: 10 });
    expect(shiftOn('2027-01-01', FALLBACK_SHIFT)).toMatchObject({ start: '09:00', end: '17:00', fullDayMinutes: 480, graceMinutes: 10 });
    expect(PAYROLL_DEFAULTS.defaultShiftMinutes).toBe(480);
    // A shift HR made keeps its own times on every day.
    expect(shiftOn('2027-01-02', { start: '11:00', end: '19:00' })).toEqual({ start: '11:00', end: '19:00' });
  });
});
