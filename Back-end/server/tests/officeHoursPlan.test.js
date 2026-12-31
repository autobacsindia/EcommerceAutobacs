/** HR plans a change of the office hours by its first day; days that have started never change. */
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const { plannedOfficeHours, refreshOfficeHours } = await import('../services/hr/officeHours.js');
const { officeHoursLines, officeHoursOn, setOfficeHours } = await import('../config/officeHours.js');
const { updateHrSettings, getHrSettings } = await import('../services/hr/settings.js');
const { shiftWindow } = await import('../services/hr/attendance/time.js');
const { FALLBACK_SHIFT } = await import('../services/hr/attendance/dayRules.js');
const { default: HrSettings } = await import('../models/hr/HrSettings.js');
const { default: HrAuditLog } = await import('../models/hr/HrAuditLog.js');
const { default: mongoose } = await import('mongoose');

const NOW = new Date('2027-03-10T12:00:00+05:30');
const L = (from, start = '08:00', end = '16:00') => ({ from, start, end });
afterEach(async () => { setOfficeHours(); await HrSettings.deleteMany({}); });

describe('what may be planned', () => {
  it('tomorrow at the earliest, sorted by day', () => {
    expect(plannedOfficeHours([L('2027-09-01'), L('2027-03-11')], [], NOW).map((l) => l.from)).toEqual(['2027-03-11', '2027-09-01']);
    for (const from of ['2027-03-10', '2026-12-01']) expect(() => plannedOfficeHours([L(from)], [], NOW)).toThrow(/tomorrow at the earliest/);
  });
  it('hours that have started stay as they are, and may be sent back unchanged', () => {
    const started = L('2027-02-01');
    expect(plannedOfficeHours([started, L('2027-04-01')], [started], NOW)).toHaveLength(2);
    expect(() => plannedOfficeHours([], [started], NOW)).toThrow(/already started/);
    expect(() => plannedOfficeHours([{ ...started, start: '07:00' }], [started], NOW)).toThrow();
  });
  it('refuses a wrong day, a wrong time, too short a day and the same day twice', () => {
    const bad = [[L('2027-02-30')], [L('')], [L('2027-04-01', '9:00')], [L('2027-04-01', '09:00', '25:00')], [L('2027-04-01', '17:00', '09:00')],
      [L('2027-04-01', '09:00', '12:59')], [L('2027-04-01'), L('2027-04-01', '09:00', '17:00')], 'x', [null]];
    for (const input of bad) expect(() => plannedOfficeHours(input, [], NOW)).toThrow();
  });
});

describe('saving', () => {
  const actor = { _id: new mongoose.Types.ObjectId(), name: 'HR', role: 'admin' };
  it('attendance follows the new hours from that day only, with a line in the audit log', async () => {
    const day = '2099-06-01';
    await updateHrSettings(actor, { officeHours: [L(day)] }, { rev: 0 });
    const start = (d) => shiftWindow(d, FALLBACK_SHIFT).start.toISOString();
    expect(start(day)).toBe('2099-06-01T02:30:00.000Z'); // 8 AM in India
    expect(start('2099-05-31')).toBe('2099-05-31T03:30:00.000Z'); // 9 AM, as before
    expect(officeHoursOn('2026-12-31').start).toBe('10:00');
    expect((await getHrSettings()).officeHours).toEqual([L(day)]);
    expect((await HrAuditLog.findOne({ action: 'settings.updated' }).lean()).changes[0].field).toBe('officeHours');
    // Another server picks it up on its next refresh; removing it brings the old hours back.
    setOfficeHours();
    await refreshOfficeHours();
    expect(officeHoursLines().at(-1)).toEqual(L(day));
    await updateHrSettings(actor, { officeHours: [] }, { rev: 1 });
    expect(officeHoursLines()).toHaveLength(2);
  });
  it('a change made meanwhile by someone else is not overwritten', async () => {
    await updateHrSettings(actor, { officeHours: [L('2099-06-01')] }, { rev: 0 });
    await expect(updateHrSettings(actor, { officeHours: [] }, { rev: 0 })).rejects.toThrow(/someone else/);
  });
});
