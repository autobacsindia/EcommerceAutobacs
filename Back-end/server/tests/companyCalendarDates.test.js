/** The dates a company event falls on: repeat rules, single dates cancelled or moved, reminders. */
import { addMonths, dayOfCount, daySpan, hasAnyDate, nextReminder, occurrences, ruleDays } from '../services/companyCalendar/occurrences.js';

import { ruleAfterMove } from '../services/companyCalendar/rules.js';
import { addDays } from '../services/salesCalendar/when.js';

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

describe('a rule of one\'s own', () => {
  const rule = (over, day = '2027-01-04') => ev({ day, endDay: day, repeat: 'custom', rule: { freq: 'week', every: 1, weekdays: [], by: 'date', count: null, ...over } });
  it('every 3 weeks on Tuesday and Friday, counted from the week it starts in', () => {
    const e = rule({ every: 3, weekdays: [2, 5] }, '2027-01-08'); // a Friday: that week's Tuesday is before it
    expect(ruleDays(e, '2027-01-01', '2027-02-20')).toEqual(['2027-01-08', '2027-01-26', '2027-01-29', '2027-02-16', '2027-02-19']);
    expect(ruleDays(e, '2027-01-27', '2027-02-16')).toEqual(['2027-01-29', '2027-02-16']);
  });
  it('a Sunday belongs to the week that ends with it', () => {
    expect(ruleDays(rule({ every: 2, weekdays: [0, 1] }), '2027-01-01', '2027-02-01')).toEqual(['2027-01-04', '2027-01-10', '2027-01-18', '2027-01-24', '2027-02-01']);
  });
  it('every 10 days, and every year from 29 February', () => {
    expect(ruleDays(rule({ freq: 'day', every: 10 }), '2027-01-10', '2027-02-05')).toEqual(['2027-01-14', '2027-01-24', '2027-02-03']);
    expect(ruleDays(rule({ freq: 'year' }, '2028-02-29'), '2028-01-01', '2032-12-31')).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });
  it('the second Monday; a fifth Friday only in months that have one; the last Friday in all', () => {
    expect(ruleDays(rule({ freq: 'month', by: 'nth' }, '2027-01-11'), '2027-01-01', '2027-04-30')).toEqual(['2027-01-11', '2027-02-08', '2027-03-08', '2027-04-12']);
    expect(ruleDays(rule({ freq: 'month', by: 'nth' }, '2027-01-29'), '2027-01-01', '2027-07-31')).toEqual(['2027-01-29', '2027-04-30', '2027-07-30']);
    expect(ruleDays(rule({ freq: 'month', by: 'last' }, '2027-01-29'), '2027-01-01', '2027-04-30')).toEqual(['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30']);
  });
  it('gives the same dates whatever part of the year is asked for', () => {
    const rules = [{ every: 2, weekdays: [0, 3, 6] }, { freq: 'day', every: 7 }, { freq: 'month', every: 5 }, { freq: 'month', by: 'last' }, { freq: 'year', every: 2 }];
    for (const r of rules) {
      const e = rule(r, '2027-01-27');
      const all = ruleDays(e, '2027-01-01', '2031-12-31');
      const parts = [];
      for (let d = '2027-01-01'; d <= '2031-12-31';) { const to = addDays(d, 40); parts.push(...ruleDays(e, d, to < '2031-12-31' ? to : '2031-12-31')); d = addDays(to, 1); }
      expect(parts).toEqual(all);
    }
  });
  it('a number of times becomes a last day; too many is refused', () => {
    expect(dayOfCount(rule({ weekdays: [1, 4] }), 5)).toBe('2027-01-18');
    expect(dayOfCount(rule({ freq: 'year', every: 50 }), 9)).toBe('');
  });
  it('moved to another weekday, that weekday changes in the rule', () => {
    expect(ruleAfterMove({ freq: 'week', every: 1, weekdays: [2, 5] }, '2027-01-05', '2027-01-06').weekdays).toEqual([3, 5]);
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
  it('several reminders each go in turn, then those of the next date', () => {
    const e = ev({ repeat: 'weekly', reminders: [10, 1440], reminderMin: 10 });
    const first = nextReminder(e, at('2027-01-01T00:00:00Z'));
    expect(first).toEqual({ remindAt: at('2027-01-03T04:30:00Z'), remindDay: '2027-01-04', remindMin: 1440 });
    const second = nextReminder(e, first.remindAt);
    expect(second).toEqual({ remindAt: at('2027-01-04T04:20:00Z'), remindDay: '2027-01-04', remindMin: 10 });
    expect(nextReminder(e, second.remindAt)).toMatchObject({ remindDay: '2027-01-11', remindMin: 1440 });
  });
  it('found also when the next date is years away', () => {
    expect(nextReminder(ev({ day: '2028-12-01', endDay: '2028-12-01' }), at('2027-01-01T00:00:00Z')).remindDay).toBe('2028-12-01');
    const e = ev({ repeat: 'custom', rule: { freq: 'year', every: 3, weekdays: [], by: 'date' } });
    expect(nextReminder(e, at('2027-02-01T00:00:00Z')).remindDay).toBe('2030-01-04');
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
