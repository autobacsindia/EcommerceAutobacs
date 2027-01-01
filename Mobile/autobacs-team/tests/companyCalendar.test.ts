/** Company calendar on the phone: days, words, what the form sends, and the exact routes. */
import { conflictOf, createCalendarApi } from '../src/api/calendar';
import { ApiError, type Http } from '../src/api/http';
import {
  aboutRow, answersFor, changeLine, clashAsk, dateOf, detailText, dotsOf, firstTime, formBody, formOf, formProblem, groupByDay, holidayItem, isWaiting, kindsOf, layersFor, lookOf, modesOf, newForm, parsePrefs, picksAnyone, remindersText, shownItems, step, viewDays, whenText, withCalendar, withKind,
  type CompanyEvent, type CompanyItem, type HrItem, type SharedCalendar, type You,
} from '../src/calendar/model';
import { repeatChoices, repeatForDay, repeatKeyOf, repeatSent, repeatText, type Rule } from '../src/calendar/repeat';
import { asksOutcome, outcomeProblem } from '../src/calendar/sales';
import { notificationLook } from '../src/notifications/inbox';
import { pushTarget } from '../src/push/routes';
import { DEFAULT_SETTINGS, popupAllowed } from '../src/settings/model';

const ID = 'a1'.repeat(12);
const you = (over: Partial<You> = {}): You => ({ id: 'u', name: 'U', team: 'accounts', role: 'admin', canAdd: ['meeting', 'hr_event'], sales: false, ...over });
const company = (over: Partial<CompanyItem> = {}): CompanyItem => ({
  key: 'k', kind: 'company', id: ID, title: 'Review', category: 'meeting', repeat: '', rev: 0, mine: false, audience: { mode: 'all', teams: [], label: 'Everyone' },
  can: { edit: false }, onDay: '2026-12-28', day: '2026-12-28', endDay: '2026-12-28', time: '11:00', endTime: '12:00', moved: false, ...over,
});
const holiday = (over: Partial<HrItem> = {}): HrItem => ({ key: 'h', kind: 'hr', category: 'holiday', id: 'h', title: 'New Year', day: '2026-12-28', endDay: '2026-12-28', time: null, endTime: null, half: false, mine: false, can: { edit: false }, ...over });

describe('days', () => {
  test('a month is whole weeks, Monday first, never more than the server allows', () => {
    for (const m of ['2026-02', '2026-12', '2027-01', '2027-02', '2027-08', '2028-02']) {
      const days = viewDays('month', `${m}-15`);
      expect(days.length % 7).toBe(0);
      expect(days.length).toBeLessThanOrEqual(42);
      expect(new Date(`${days[0]}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(days).toContain(`${m}-01`);
      expect(days).toContain(`${m}-28`);
    }
    expect(viewDays('week', '2026-12-27')).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
  });
  test('stepping: another month opens on its first day, this month on today', () => {
    expect(step('month', '2026-12-31', 1, '2026-12-26')).toBe('2027-01-01');
    expect(step('month', '2027-01-01', -1, '2026-12-26')).toBe('2026-12-26');
    expect(step('week', '2026-12-28', 1, '')).toBe('2027-01-04');
    expect(step('day', '2026-12-31', 1, '')).toBe('2027-01-01');
  });
  test('an event over several days is on each; whole-day things come first; one dot per type', () => {
    const long = company({ key: 'l', category: 'event', day: '2026-12-27', endDay: '2026-12-29', time: null, endTime: null });
    const by = groupByDay([company(), company({ key: 'k2', time: '09:00' }), long, holiday()], ['2026-12-27', '2026-12-28', '2026-12-29']);
    expect(by.get('2026-12-28')!.map((i) => i.key)).toEqual(['l', 'h', 'k2', 'k']);
    expect(by.get('2026-12-29')!.map((i) => i.key)).toEqual(['l']);
    expect(dotsOf(by.get('2026-12-28')!)).toHaveLength(3);
  });
});

test('words', () => {
  expect(whenText(company())).toBe('Mon 28 Dec, 11:00 am to 12:00 pm');
  expect(whenText(company({ endDay: '2026-12-30', endTime: '17:00' }))).toBe('Mon 28 Dec 11:00 am to Wed 30 Dec 5:00 pm');
  expect(detailText(company({ mine: true }))).toBe('11:00 am to 12:00 pm · You are on it');
  expect(detailText(holiday({ optional: true }))).toBe('Holiday · Optional');
  expect(changeLine({ field: 'startTime', from: '11:00', to: '' })).toBe('Start: 11:00 am → all day');
  expect(changeLine({ field: 'date', from: '2026-12-28', to: null })).toBe('Date: Mon 28 Dec → cancelled');
  expect(changeLine({ field: 'salaryDate', from: 'The usual date', to: '2027-01-06' })).toBe('Salary date: The usual date → Wed 6 Jan');
  expect(aboutRow({ key: 'k', kind: 'leave', title: 'Joe', day: '2026-12-28', endDay: '2026-12-29', at: '', who: '', note: '', action: 'approved', changes: [] })).toBe('Leave or on-duty, Mon 28 Dec to Tue 29 Dec');
  expect(layersFor(you())).not.toContain('sales');
  expect(layersFor(you({ sales: true }))).toContain('sales');
});

describe('the form', () => {
  test('a head starts on their own team and cannot widen it; HR reaches everyone only for an HR event', () => {
    expect(newForm(you({ role: 'head', canAdd: ['meeting'] }), '2026-12-28', '10:00')).toMatchObject({ mode: 'teams', teams: ['accounts'] });
    const hr = you({ role: 'hr', team: 'hr' });
    const f = { ...newForm(hr, '2026-12-28', '10:00'), kind: 'hr_event' as const, mode: 'all' as const, teams: [] };
    expect(withKind(f, 'meeting', hr)).toMatchObject({ kind: 'meeting', mode: 'teams', teams: ['hr'] });
    expect(withKind(f, 'meeting', you())).toMatchObject({ mode: 'all' });
  });
  test('an employee invites people by name, never a team; older servers offer nothing new', () => {
    const joe = you({ role: 'employee', canAdd: ['personal'], invite: ['meeting', 'event'] });
    expect(kindsOf(joe)).toEqual(['personal', 'meeting', 'event']);
    expect(kindsOf(you({ role: 'employee', canAdd: ['personal'] }))).toEqual(['personal']);
    const meeting = withKind({ ...newForm(joe, '2026-12-28', '10:00'), title: 'Invoice talk' }, 'meeting', joe);
    expect(meeting).toMatchObject({ mode: 'people', people: ['u'] });
    expect(modesOf(joe, 'meeting')).toEqual(['people']);
    expect(formBody({ ...meeting, people: ['u', 'pia'] })).toMatchObject({ kind: 'meeting', audience: { mode: 'people', teams: [], people: ['pia', 'u'] } });
  });
  test('a head picks anyone for a meeting, and only their own people for a deadline', () => {
    const head = you({ role: 'head', canAdd: ['meeting', 'deadline'], invite: ['meeting', 'event'] });
    expect([picksAnyone(head, 'meeting'), picksAnyone(head, 'deadline')]).toEqual([true, false]);
    const f = { ...newForm(head, '2026-12-28', '10:00'), mode: 'people' as const, people: ['joe', 'pia'] };
    expect(withKind(f, 'event', head, ['joe']).people).toEqual(['joe', 'pia']);
    expect(withKind(f, 'deadline', head, ['joe']).people).toEqual(['joe']);
  });
  test('problems are named before sending', () => {
    const f = { ...newForm(you(), '2026-12-28', '10:00'), title: 'X' };
    expect(formProblem(f)).toBe('');
    expect(formProblem({ ...f, title: ' ' })).toMatch(/title/);
    expect(formProblem({ ...f, title: '' }, true)).toBe('');
    expect(formProblem({ ...f, endTime: '09:00' })).toMatch(/after the start/);
    expect(formProblem({ ...f, several: true, endDay: '2026-12-29' })).toMatch(/end time for the last day/);
    expect(formProblem({ ...f, mode: 'people' })).toMatch(/one person/);
  });
  test('sends the whole event, or only one date', () => {
    const f = { ...newForm(you(), '2026-12-28', '10:00'), title: ' X ', several: true, endDay: '2026-12-29', allDay: true };
    expect(formBody(f)).toMatchObject({ title: 'X', day: '2026-12-28', endDay: '2026-12-29', startTime: '', endTime: '', audience: { mode: 'all', teams: [], people: [] } });
    expect(formBody({ ...f, repeat: 'weekly' })).toMatchObject({ endDay: '2026-12-28', repeat: 'weekly' });
    expect(formBody({ ...f, allDay: false }, '2026-12-21')).toEqual({ onDay: '2026-12-21', day: '2026-12-28', startTime: '10:00', endTime: '' });
    expect(clashAsk({ ...f, mode: 'people' })).toBeNull();
  });
  test('opening and saving unchanged sends the same event back', () => {
    const e: CompanyEvent = {
      kind: 'company', id: ID, title: 'T', category: 'event', description: 'D', repeat: 'weekly', repeatUntil: null, day: '2026-12-28', endDay: '2026-12-28', time: '11:00', endTime: null,
      audience: { mode: 'people', teams: [], label: '1 person', people: [{ id: 'p', name: 'P' }] }, reminderMin: null, rev: 3, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: '', updatedByName: '',
    };
    expect(formBody(formOf(e))).toEqual({ kind: 'event', title: 'T', description: 'D', location: '', reminderMin: null, day: '2026-12-28', endDay: '2026-12-28', startTime: '11:00', endTime: '', repeat: 'weekly', repeatUntil: '', audience: { mode: 'people', teams: [], people: ['p'] } });
  });
  test('one date of a series: as it is, moved, or cancelled', () => {
    const e = { repeat: 'weekly', time: '11:00', endTime: null, exceptions: [
      { day: '2026-12-21', cancelled: false, toDay: '2026-12-22', time: '15:00', endTime: null }, { day: '2026-12-28', cancelled: true, toDay: null, time: null, endTime: null },
    ] } as unknown as CompanyEvent;
    expect(dateOf(e, '2026-12-14')).toMatchObject({ day: '2026-12-14', time: '11:00' });
    expect(dateOf(e, '2026-12-21')).toMatchObject({ day: '2026-12-22', time: '15:00' });
    expect(dateOf(e, '2026-12-28')).toBeNull();
    expect(dateOf({ ...e, repeat: '' }, '2026-12-14')).toBeNull();
  });
  test('first time offered', () => {
    expect(firstTime('2026-12-26', '2026-12-26', 14)).toBe('15:00');
    expect(firstTime('2026-12-26', '2026-12-26', 23)).toBe('10:00');
    expect(firstTime('2026-12-28', '2026-12-26', 14)).toBe('10:00');
    // The office opens at 9 from 1 January 2027.
    expect(firstTime('2027-01-04', '2026-12-31', 14, '09:00')).toBe('09:00');
    expect([7, 8, 9, 14].map((h) => firstTime('2027-01-04', '2027-01-04', h, '09:00'))).toEqual(['09:00', '09:00', '10:00', '15:00']);
  });
});

test('talks to the same routes as the website', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => { calls.push([m, path, body]); return {}; };
  const a = createCalendarApi({ get: rec('GET'), post: rec('POST'), put: rec('PUT'), patch: rec('PATCH'), del: rec('DELETE') } as unknown as Http);
  await a.feed('2026-12-01', '2026-12-31');
  await a.cancel(ID, { rev: 1, onDay: '2026-12-28', note: '' });
  await a.setSalaryDate('2027-01', null, '2027-01-08');
  await a.changeHoliday('h', 'then', { date: 'd', name: 'n', kind: 'work_from_home', optional: false, sites: [] });
  await a.addHomeDays({ batchId: 'b', employeeIds: ['e'], from: 'd', to: 'd', reason: 'r' });
  await a.reply(ID, { answer: 'no', onDay: '2026-12-28', note: 'n' });
  await a.search('stock count');
  await a.freeTimes({ kind: 'meeting' });
  await a.salesEvent(ID);
  await a.salesDone(ID, { rev: 2, done: true, outcome: 'other', note: 'n' });
  expect(calls).toEqual([
    ['GET', '/staff/company-calendar?from=2026-12-01&to=2026-12-31&v=2', undefined],
    ['POST', `/staff/company-calendar/events/${ID}/cancel`, { rev: 1, onDay: '2026-12-28', note: '' }],
    ['PUT', '/staff/company-calendar/salary/2027-01', { date: null, was: '2027-01-08' }],
    ['PATCH', '/hr/holidays/h', { date: 'd', name: 'n', kind: 'work_from_home', optional: false, sites: [], updatedAt: 'then' }],
    ['POST', '/hr/on-duty/home-days', { batchId: 'b', employeeIds: ['e'], from: 'd', to: 'd', reason: 'r' }],
    ['POST', `/staff/company-calendar/events/${ID}/reply?v=2`, { answer: 'no', onDay: '2026-12-28', note: 'n' }],
    ['GET', '/staff/company-calendar/search?q=stock%20count&v=2', undefined],
    ['POST', '/staff/company-calendar/availability', { kind: 'meeting' }],
    ['GET', `/staff/calendar/events/${ID}`, undefined],
    ['POST', `/staff/calendar/events/${ID}/done`, { rev: 2, done: true, outcome: 'other', note: 'n' }],
  ]);
});
test('someone saved first: the 409 carries the event as it now is', () => {
  expect(conflictOf(new ApiError('x', 409, undefined, { outcome: 'changed', event: { id: ID } }))).toEqual({ id: ID });
  expect(conflictOf(new ApiError('x', 409))).toBeNull();
});
test('a notice opens its event, nothing else; it can be muted', () => {
  expect(pushTarget({ path: `/calendar/${ID}` })).toBe(`/calendar/${ID}`);
  expect(pushTarget({ path: '/calendar' })).toBe('/calendar');
  expect(pushTarget({ path: '/calendar/edit' })).toBeNull();
  expect(notificationLook('calendar').icon).toBe('calendar-outline');
  expect(popupAllowed({ ...DEFAULT_SETTINGS, popups: { ...DEFAULT_SETTINGS.popups, calendar: false } }, { path: `/calendar/${ID}` })).toBe(false);
});

test('a home day for the whole company is HR’s record, opened with its version', () => {
  const day = holidayItem({ id: 'h1', date: '2026-12-31', name: 'First Onam', optional: false, kind: 'work_from_home', sites: ['s'], updatedAt: 'then' });
  expect(day).toMatchObject({ category: 'home', everyone: true, id: 'h1', updatedAt: 'then', sites: ['s'], can: { edit: true } });
  expect(detailText(day)).toBe('Work from home · Everyone');
  expect(holidayItem({ id: 'h2', date: '2026-12-31', name: 'X', optional: true, sites: [] })).toMatchObject({ category: 'holiday', optional: true });
});
test('the calendar opens as it was left; a broken or old file falls back', () => {
  expect(parsePrefs({ view: 'week', hidden: ['leave', 'gone'] })).toEqual({ view: 'week', hidden: ['leave'] });
  for (const bad of [null, 'x', { view: 'year', hidden: 'leave' }]) expect(parsePrefs(bad)).toEqual({ view: 'month', hidden: [] });
});
test('a follow-up is done only with what came of it', () => {
  expect(asksOutcome('follow_up')).toBe(true);
  expect(asksOutcome('meeting')).toBe(false);
  expect(outcomeProblem('', '')).toMatch(/Choose/);
  expect(outcomeProblem('other', ' ')).toMatch(/Write/);
  expect(outcomeProblem('responded', '')).toBe('');
});

describe('personal events, shared calendars and answers', () => {
  const training: SharedCalendar = { id: 'c1', name: 'Training', colour: 'teal', kinds: ['meeting', 'event'], label: 'Everyone', can: { add: true, run: false } };
  const full = (over: Partial<CompanyEvent> = {}): CompanyEvent => ({
    kind: 'company', id: ID, title: 'T', category: 'meeting', description: '', repeat: '', repeatUntil: null, day: '2026-12-28', endDay: '2026-12-28', time: '11:00', endTime: '12:00',
    audience: { mode: 'people', teams: [], label: '', people: [] }, reminderMin: 10, rev: 1, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: '', updatedByName: '', ...over,
  });
  test('a type or colour this version does not know never breaks the screen', () => {
    const odd = company({ category: 'party' as never, colour: 'gold' as never });
    expect(lookOf(odd).label).toBe('Company events');
    expect(dotsOf([odd])).toHaveLength(1);
  });
  test('a shared calendar has its own tick and colour; an event’s own colour wins', () => {
    const feed = { calendars: [training], items: [company({ key: 'a', calendar: 'c1' }), company({ key: 'b', calendar: 'c1', colour: 'red' }), company({ key: 'c' })] };
    expect(shownItems(feed, []).map((i) => lookOf(i).main)).toEqual(['#0b6b7a', '#b91c1c', '#6340bd']);
    expect(shownItems(feed, ['cal:c1']).map((i) => i.key)).toEqual(['c']);
    expect(shownItems(feed, ['meeting']).map((i) => i.key)).toEqual(['a', 'b']);
    expect(shownItems(undefined, [])).toEqual([]);
    expect(parsePrefs({ view: 'schedule', hidden: ['cal:c1', 'gone', 3] })).toEqual({ view: 'schedule', hidden: ['cal:c1'] });
  });
  test('a personal event names nobody; one in a shared calendar leaves that to the calendar', () => {
    const joe = you({ role: 'employee', canAdd: ['personal'] });
    const f = { ...newForm(joe, '2026-12-28', '10:00'), title: 'Dentist' };
    expect(f.kind).toBe('personal');
    expect(formProblem(f)).toBe('');
    expect(formBody(f)).not.toHaveProperty('audience');
    expect(clashAsk(f)).toBeNull();
    const shared = withCalendar(f, 'c1', [training], joe);
    expect(shared.kind).toBe('event');
    expect(formBody(shared)).toMatchObject({ kind: 'event', calendar: 'c1' });
    expect(formBody(shared)).not.toHaveProperty('audience');
    expect(formBody(shared, undefined, true)).not.toHaveProperty('calendar');
    expect(withCalendar(shared, '', [training], joe).kind).toBe('personal');
  });
  test('the answer for one date beats the one for all; a moved date is asked again', () => {
    const e = full({ repeat: 'weekly', replies: [{ id: 'j', name: 'Joe', answer: 'yes', onDay: null }, { id: 'j', name: 'Joe', answer: 'no', onDay: '2027-01-04' }],
      exceptions: [{ day: '2027-01-11', cancelled: false, toDay: '2027-01-12', time: '11:00', endTime: '12:00' }] });
    expect(answersFor(e, '2026-12-28').map((r) => r.answer)).toEqual(['yes']);
    expect(answersFor(e, '2027-01-04').map((r) => r.answer)).toEqual(['no']);
    expect(answersFor(e, '2027-01-11')).toEqual([]);
    expect(isWaiting(company({ asked: true, mine: true }))).toBe(true);
    expect(isWaiting(company({ asked: true, mine: true, reply: 'maybe' }))).toBe(false);
    expect(detailText(company({ mine: true, reply: 'no', location: 'Room 1' }))).toBe('11:00 am to 12:00 pm · Room 1 · You are not coming');
  });
  test('repeats: words, choices, and a rule made on the website stays as it is', () => {
    const own: Rule = { freq: 'week', every: 2, weekdays: [1, 4], by: 'date', count: 6 };
    const e = full({ repeat: 'custom', rule: own });
    expect(repeatText(e)).toBe('Every 2 weeks on Monday and Thursday, 6 times');
    expect(formOf(e).repeat).toBe('custom');
    expect(formBody(formOf(e))).toMatchObject({ repeat: 'custom' });
    expect(formBody(formOf(e))).not.toHaveProperty('rule');
    expect(repeatChoices('2026-12-28', e).at(-1)).toEqual({ value: 'custom', label: 'As it is now: Every 2 weeks on Monday and Thursday, 6 times' });
    expect(repeatChoices('2026-12-28').map((c) => c.value)).toEqual(['', 'daily', 'workdays', 'weekly', 'fortnightly', 'monthly', 'nth', 'last', 'yearly']);
    expect(repeatKeyOf({ repeat: 'custom', rule: { freq: 'month', every: 1, weekdays: [], by: 'last', count: null } }, '2026-12-28')).toBe('last');
    expect(repeatSent('yearly')).toMatchObject({ repeat: 'custom', rule: { freq: 'year', every: 1 } });
    expect(repeatForDay('last', '2027-01-04')).toBe('monthly');
    expect(repeatForDay('weekly', '2027-01-04')).toBe('weekly');
    expect(repeatChoices('')).toHaveLength(1);
  });
  test('"this and later dates" opens on that date with the times of the series', () => {
    const e = full({ repeat: 'weekly', exceptions: [{ day: '2027-01-04', cancelled: false, toDay: '2027-01-05', time: '15:00', endTime: null }] });
    const only = { ...dateOf(e, '2027-01-04')!, onDay: '2027-01-04' };
    expect(formOf(e, only)).toMatchObject({ day: '2027-01-05', startTime: '15:00' });
    expect(formOf(e, only, true)).toMatchObject({ day: '2027-01-04', endDay: '2027-01-04', startTime: '11:00', repeat: 'weekly' });
  });
  test('the coming view is four weeks from the day; several reminders are all named', () => {
    expect(viewDays('schedule', '2026-12-31')).toHaveLength(28);
    expect(step('schedule', '2026-12-31', 1, '')).toBe('2027-01-28');
    expect(remindersText({ reminderMin: 10, reminders: [10, 1440] })).toBe('10 minutes before, 1 day before');
    expect(remindersText({ reminderMin: null })).toBe('No reminder');
  });
});
