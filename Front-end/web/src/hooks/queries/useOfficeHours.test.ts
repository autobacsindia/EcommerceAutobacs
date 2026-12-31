import { clock, hoursOn, hoursText } from './useOfficeHours';

const LINES = [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }];

test('each day shows the hours it had: old to 31 December 2026, new from 1 January 2027', () => {
  expect([hoursText(LINES, '2026-12-31'), hoursText(LINES, '2027-01-01')]).toEqual(['10 am – 6 pm', '9 am – 5 pm']);
  expect(hoursOn(LINES, '2026-06-01')?.start).toBe('10:00');
});

test('says nothing until the server has answered, and writes clock times plainly', () => {
  expect(hoursText([], '2027-01-02')).toBe('');
  expect(['00:15', '09:30', '12:00', '17:30'].map(clock)).toEqual(['12:15 am', '9:30 am', '12 pm', '5:30 pm']);
});
