/**
 * The sales calendar's rules (src/lib/calendar.ts), its requests, and the demo API keeping
 * the server's two promises the screens rely on: a retry makes one event, and an old
 * version never overwrites a colleague's change.
 */
import { createCalendarApi } from '../src/api/calendar';
import { createMockCalendarApi } from '../src/api/calendarMock';
import type { Http } from '../src/api/http';
import {
  assignChoices, byDay, conflictOf, firstTime, formBody, formProblem, isDay, leadDueAt, monthGrid, parseHidden, savedMessage, spokenLabel, startForm, whenOf, whoOf,
  type CalendarItem, type CalendarYou, type EventDetail, type LeadPick,
} from '../src/lib/calendar';
import { addDays, istDate } from '../src/lib/dates';

jest.mock('../src/api/mock', () => ({ mockMe: () => ({ id: 'u-me', name: 'Demo', role: 'staff', staff: { team: 'sales', isHead: true } }) }));

const member: CalendarYou = { id: 'u1', name: 'Anjali', role: 'member', canAssign: false };
const head: CalendarYou = { id: 'u2', name: 'Fahad', role: 'head', canAssign: true };
const marketing: CalendarYou = { id: 'u3', name: 'Meera', role: 'marketing', canAssign: true };
const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: 'event:1', kind: 'event', id: '1', title: 'Call', category: 'follow_up', colour: null, day: '2026-12-21', time: '16:00', endTime: null,
  done: false, late: false, wholeTeam: false, people: [{ id: 'u1', name: 'Anjali' }], ...over,
});
const lead: LeadPick = { kind: 'meta', id: 'm1', name: 'Joel K', about: 'Dash camera', from: 'Meta ad', holder: null, canPlan: true };

describe('the month', () => {
  it('is whole weeks from Monday, never more than the 42 days the server allows', () => {
    expect(monthGrid('2026-12')).toHaveLength(35);
    expect([monthGrid('2026-12')[0], monthGrid('2026-12').at(-1)]).toEqual(['2026-11-30', '2027-01-03']);
    expect(monthGrid('2027-02')).toHaveLength(28);
    for (let i = 0; i < 48; i += 1) {
      const month = `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
      const days = monthGrid(month);
      expect(days.length % 7).toBe(0);
      expect(days.length).toBeLessThanOrEqual(42);
      expect(days).toContain(`${month}-01`);
      expect(days.some((d) => d > `${month}-27`)).toBe(true);
    }
  });

  it('hides a ticked-off kind, and a person only when everyone on the item is hidden', () => {
    const two = item({ key: 'b', people: [{ id: 'u1', name: 'A' }, { id: 'u2', name: 'B' }] });
    const team = item({ key: 'c', wholeTeam: true, people: [], category: 'meeting' });
    const all = [item(), two, team];
    const keys = (kinds: string[], people: string[]) => (byDay(all, new Set(kinds) as never, new Set(people)).get('2026-12-21') ?? []).map((i) => i.key);
    expect(keys([], [])).toEqual(['event:1', 'b', 'c']);
    expect(keys([], ['u1'])).toEqual(['b', 'c']);
    expect(keys([], ['u1', 'u2'])).toEqual(['c']);
    expect(keys(['follow_up'], [])).toEqual(['c']);
  });

  it('remembered ticks that are odd or old show everything', () => {
    for (const raw of [null, '', '{', '"due"', '{"a":1}']) expect(parseHidden(raw).size).toBe(0);
    expect([...parseHidden('["due","gone","task"]')]).toEqual(['due', 'task']);
  });

  it('reads plainly', () => {
    expect(whenOf(item({ endTime: '16:45' }))).toBe('4:00 pm – 4:45 pm');
    expect(whenOf(item({ time: null }))).toBe('All day');
    expect(whoOf(item({ people: [{ id: 'x', name: 'Ravi', left: true }] }))).toBe('Ravi (has left)');
    expect(whoOf(item({ people: [] }))).toBe('Nobody');
    expect(spokenLabel(item({ late: true }))).toBe('Customer follow-up, Call, 4:00 pm, Anjali, late');
  });
});

describe('the form', () => {
  // startForm defaults the start to the next hour when the day is today, so the clock is
  // pinned to the day before the form's day: these tests must not depend on when they run.
  beforeAll(() => { jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-21T06:30:00Z')); });
  afterAll(() => { jest.restoreAllMocks(); });

  const form = (you = member) => ({ ...startForm('2026-12-22', you, undefined, '10:00'), title: 'Call Arun' });
  const rules = { lead: null, moveOnly: false, canAssign: false };

  it('starts at opening time, or the next hour still to come today (India time)', () => {
    const at = (iso: string) => firstTime('2026-12-21', new Date(iso), '10:00');
    expect([at('2026-12-21T02:00:00Z'), at('2026-12-21T09:40:00Z'), at('2026-12-21T18:00:00Z')]).toEqual(['10:00', '16:00', '23:00']);
    expect(firstTime('2026-12-22', new Date('2026-12-21T09:40:00Z'), '10:00')).toBe('10:00');
    expect(firstTime('2027-01-04', new Date('2027-01-02T09:40:00Z'), '09:00')).toBe('09:00'); // from January
  });

  it('a salesperson and the head start with themselves; Marketing must pick someone', () => {
    expect(startForm('2026-12-22', member).assigneeIds).toEqual(['u1']);
    const f = form(marketing);
    expect(f.assigneeIds).toEqual([]);
    expect(formProblem(f, { ...rules, canAssign: true })).toBe('Pick who it is for.');
    expect(formProblem({ ...f, wholeTeam: true }, { ...rules, canAssign: true })).toBeNull();
  });

  it('names the first thing missing', () => {
    expect(formProblem(form(), rules)).toBeNull();
    expect(formProblem({ ...form(), title: '  ' }, rules)).toBe('Add a title.');
    expect(formProblem({ ...form(), day: '' }, rules)).toBe('Pick a date.');
    expect(formProblem({ ...form(), startTime: '' }, rules)).toMatch(/Pick a time/);
    expect(formProblem({ ...form(), endTime: '10:00' }, rules)).toBe('The end time must be after the start time.');
    expect(formProblem({ ...form(), startTime: '', allDay: true }, rules)).toBeNull();
    expect(formProblem({ ...form(), allDay: true }, { ...rules, lead })).toBe('A lead follow-up needs a time.');
  });

  it('sends only what the person may change', () => {
    expect(formBody(form(), rules)).not.toHaveProperty('assigneeIds');
    expect(formBody(form(head), { ...rules, canAssign: true })).toMatchObject({ wholeTeam: false, assigneeIds: ['u2'] });
    expect(formBody(form(head), { ...rules, canAssign: true, moveOnly: true })).toEqual({ day: '2026-12-22', startTime: '10:00', endTime: '', reminderMin: 10 });
    expect(formBody({ ...form(), title: '', endTime: '11:00' }, { ...rules, lead })).toEqual({
      day: '2026-12-22', startTime: '10:00', endTime: '', title: 'Follow up with Joel K', category: 'follow_up', lead: { kind: 'meta', id: 'm1' },
    });
    expect(formBody({ ...form(), allDay: true }, rules)).toMatchObject({ startTime: '', endTime: '' });
  });

  it('keeps someone who left on the list, marked, so the event can be handed over', () => {
    const on = { ...item(), people: [{ id: 'u9', name: 'Ravi' }] } as unknown as EventDetail;
    expect(assignChoices(head, [{ id: 'u1', name: 'Anjali' }, { id: 'u9', name: 'Ravi', left: true }, { id: 'u2', name: 'Fahad' }], on))
      .toEqual([{ id: 'u2', name: 'Me' }, { id: 'u1', name: 'Anjali' }, { id: 'u9', name: 'Ravi', left: true }]);
  });

  it('says when a lead time was moved to office hours', () => {
    expect(savedMessage({ success: true, outcome: 'saved' }, String)).toBe('Saved.');
    expect(savedMessage({ success: true, outcome: 'duplicate' }, String)).toBe('This was already saved.');
    expect(savedMessage({ success: true, outcome: 'planned', movedToOfficeHours: true, event: item({ time: '10:00' }) as never }, () => 'Mon 21 Dec')).toBe('Saved. Moved to office hours: Mon 21 Dec, 10:00 am.');
  });

  it('a lead time is India time, and odd days from a link are refused', () => {
    expect(leadDueAt({ day: '2026-12-21', time: '10:00' })).toBe('2026-12-21T04:30:00.000Z');
    expect(leadDueAt({ day: null, time: null })).toBeNull();
    expect([isDay('2026-12-21'), isDay('today'), isDay(undefined), isDay(['2026-12-21'])]).toEqual([true, false, false, false]);
  });
});

describe('requests', () => {
  it('go to the same endpoints as RV web, with the version read', async () => {
    const calls: unknown[][] = [];
    const say = (m: string) => async (...a: unknown[]) => { calls.push([m, ...a]); return { event: { id: 'e' }, customers: [] }; };
    const api = createCalendarApi({ get: say('get'), post: say('post'), patch: say('patch'), del: say('del') } as unknown as Http);
    await api.month('2026-11-30', '2027-01-03');
    await api.event('e1');
    await api.lead('meta', 'm1');
    await api.searchLeads('joel & co');
    await api.create('c1', { title: 'x' });
    await api.update('e1', 3, { title: 'y' });
    await api.setDone('e1', { rev: 4, done: true });
    await api.remove('e1', 5);
    expect(calls).toEqual([
      ['get', '/staff/calendar?from=2026-11-30&to=2027-01-03'],
      ['get', '/staff/calendar/events/e1'],
      ['get', '/staff/calendar/leads/meta/m1'],
      ['get', '/staff/calendar/customers?q=joel%20%26%20co'],
      ['post', '/staff/calendar/events', { clientId: 'c1', title: 'x' }],
      ['patch', '/staff/calendar/events/e1', { rev: 3, title: 'y' }],
      ['post', '/staff/calendar/events/e1/done', { rev: 4, done: true }],
      ['del', '/staff/calendar/events/e1?rev=5'],
    ]);
  });
});

describe('demo data keeps the server\'s promises', () => {
  it('a retry with the same form makes one event', async () => {
    const api = createMockCalendarApi();
    const body = formBody({ ...startForm(istDate(), head), title: 'Once' }, { lead: null, moveOnly: false, canAssign: true });
    expect((await api.create('c1', body)).outcome).toBe('saved');
    expect((await api.create('c1', body)).outcome).toBe('duplicate');
    const { items } = await api.month(istDate(), addDays(istDate(), 1));
    expect(items.filter((i) => i.title === 'Once')).toHaveLength(1);
  });

  it('an old version is refused with the event as it now is', async () => {
    const api = createMockCalendarApi();
    await api.update('e1', 1, { title: 'Theirs' });
    const err = await api.update('e1', 1, { title: 'Mine' }).catch((e: unknown) => e);
    expect(conflictOf(err)).toMatchObject({ title: 'Theirs', rev: 2 });
    expect(conflictOf(new Error('offline'))).toBeNull();
    expect((await api.event('e1')).title).toBe('Theirs');
  });
});
