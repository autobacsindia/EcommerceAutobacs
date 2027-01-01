import { lastOfficeClose } from '../utils/officeHours.js';

const ist = (s) => new Date(`${s}:00+05:30`);
const OFFICE = { days: [1, 2, 3, 4, 5, 6], startHour: 9, endHour: 17 };
const CLOSED = new Set(['2027-01-01']); // Friday

it.each([
  ['during the day: yesterday', '2026-12-31T12:00', '2026-12-30T17:00'],
  ['before opening: yesterday', '2026-12-31T08:00', '2026-12-30T17:00'],
  ['after closing: today', '2026-12-31T17:00', '2026-12-31T17:00'],
  ['on a holiday', '2027-01-01T20:00', '2026-12-31T17:00'],
  ['the morning after a holiday', '2027-01-02T09:00', '2026-12-31T17:00'],
  ['Monday: Saturday', '2027-01-04T09:00', '2027-01-02T17:00'],
])('%s', (_label, now, close) => {
  expect(lastOfficeClose(ist(now), OFFICE, CLOSED)).toEqual(ist(close));
});
