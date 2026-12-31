import { createOfficeHoursApi } from '../src/api/officeHours';
import type { Http } from '../src/api/http';
import { hoursOn, hoursText } from '../src/lib/officeHours';

const LINES = [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }];

test('each day has the hours it had: old to 31 December 2026, new from 1 January 2027', () => {
  expect([hoursText(hoursOn(LINES, '2026-12-31')!), hoursText(hoursOn(LINES, '2027-01-01')!)]).toEqual(['10 am – 6 pm', '9 am – 5 pm']);
  expect(hoursOn([], '2027-01-02')).toBeUndefined();
});

test('the list comes from the server; an older server gives none', async () => {
  const get = jest.fn(async () => ({ officeHours: LINES }) as never);
  expect(await createOfficeHoursApi({ get } as unknown as Http).list()).toEqual(LINES);
  expect(get).toHaveBeenCalledWith('/staff/office-hours');
  expect(await createOfficeHoursApi({ get: async () => ({}) } as unknown as Http).list()).toEqual([]);
});
