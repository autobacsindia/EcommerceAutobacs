/** The dates a company event falls on: repeat rules, single dates cancelled or moved, reminders. */
import { addMonths, daySpan, hasAnyDate, nextReminder, occurrences, ruleDays } from '../services/companyCalendar/occurrences.js';

const ev = (over = {}) => ({ day: '2027-01-04', endDay: '2027-01-04', startTime: '10:00', endTime: '11:00', repeat: '', repeatUntil: '', exceptions: [], reminderMin: 30, status: 'live', ...over });
const days = (e, a, b) => occurrences(e, a, b).map((o) => o.day);

describe('repeat rules', () => {
  it('weekly and fortnightly keep the weekday, from the first day to the last', () => {
    expect(ruleDays(ev({ repeat: 'weekly', repeatUntil: '2027-01-18' }), '2026-12-28', '2027-02-07')).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
    expect(ruleDays(ev({ repeat: 'fortnightly' }), '2027-01-05', '2027-02-05')).toEqual(['2027-01-18', '2027-02-01']);
    expect(ruleDays(ev({ repeat: 'weekly' }), '2026-12-01', '2027-01-03')).toEqual([]);
  });
  it('working days skip Sundays', () => {
    expect(ruleDays(ev({ repeat: 'workdays' }), '2027-01-08', '2027-01-12')).toEqual(['2027-01-08', '2027-01-09', '2027-01-11', '2027-01-12']);
  });
  it('monthly on the 31st uses the last day of a short month and comes back to the 31st', () => {
    const e = ev({ day: '2027-01-31', endDay: '2027-01-31', repeat: 'monthly' });
    expect(ruleDays(e, '2027-02-01', '2027-05-31')).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    expect(addMonths('2027-12-31', 2)).toBe('2028-02-29');
  });
  it('starts right from any week far into the series', () => {
    expect(ruleDays(ev({ repeat: 'weekly' }), '2028-01-01', '2028-01-09')).toEqual(['2028-01-03']);
  });
});

describe('several days and changed dates', () => {
  it('an event over several days shows in every range it touches', () => {
    const e = ev({ endDay: '2027-01-08' });
    expect(days(e, '2027-01-07', '2027-01-20')).toEqual(['2027-01-04']);
    expect(days(e, '2027-01-09', '2027-01-20')).toEqual([]);
  });
  it('a cancelled date goes; a moved one shows only on its new day, also from another month', () => {
    const e = ev({
      repeat: 'weekly',
      repeatUntil: '2027-01-25',
      exceptions: [
        { day: '2027-01-11', cancelled: true, toDay: '', startTime: '', endTime: '' },
        { day: '2027-01-25', cancelled: false, toDay: '2027-02-02', startTime: '15:00', endTime: '' },
      ],
    });
    expect(days(e, '2027-01-01', '2027-01-31')).toEqual(['2027-01-04', '2027-01-18']);
    expect(occurrences(e, '2027-02-01', '2027-02-28')).toEqual([{ onDay: '2027-01-25', day: '2027-02-02', endDay: '2027-02-02', startTime: '15:00', endTime: '', moved: true }]);
    expect(daySpan(e)).toEqual({ firstDay: '2027-01-04', lastDay: '2027-02-02' });
  });
  it('knows when no date is left', () => {
    const e = ev({ repeat: 'weekly', repeatUntil: '2027-01-04', exceptions: [{ day: '2027-01-04', cancelled: true, toDay: '' }] });
    expect(hasAnyDate(e)).toBe(false);
  });
});

describe('the next reminder', () => {
  const at = (s) => new Date(s);
  it('is before the start, in India time, and moves on to the next date', () => {
    const e = ev({ repeat: 'weekly' });
    expect(nextReminder(e, at('2027-01-01T00:00:00Z')).remindAt).toEqual(at('2027-01-04T04:00:00Z'));
    expect(nextReminder(e, at('2027-01-04T04:00:00Z')).remindAt).toEqual(at('2027-01-11T04:00:00Z'));
  });
  it('none for a past event, no reminder chosen, or a cancelled event', () => {
    expect(nextReminder(ev(), at('2027-01-04T04:30:00Z')).remindAt).toBeNull();
    expect(nextReminder(ev({ reminderMin: null }), at('2027-01-01T00:00:00Z')).remindAt).toBeNull();
    expect(nextReminder(ev({ status: 'cancelled' }), at('2027-01-01T00:00:00Z')).remindAt).toBeNull();
  });
  it('is found for a series that starts more than a year ahead', () => {
    expect(nextReminder(ev({ day: '2028-06-05', endDay: '2028-06-05', repeat: 'weekly' }), at('2027-01-01T00:00:00Z')).remindAt).toEqual(at('2028-06-05T04:00:00Z'));
  });
});
