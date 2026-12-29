/** Demo calendar for previews (EXPO_PUBLIC_TEAM_MOCK=1): made-up people, kept in memory. */
import type { CompanyEvent, CompanyItem, Feed, HrItem, You } from '../calendar/model';
import { addDays, istDate, istMonth } from '../lib/dates';
import type { CalendarApi } from './calendar';
import { ApiError } from './http';

const wait = () => new Promise((r) => setTimeout(r, 250));

export function createMockCalendar(): CalendarApi {
  const today = istDate();
  const you: You = { id: 'e1', name: 'Arjun Demo', team: 'hr', role: 'admin', canAdd: ['meeting', 'event', 'deadline', 'announcement', 'hr_event'], hr: true, sales: false };
  const event = (id: string, over: Partial<CompanyEvent>): CompanyEvent => ({
    kind: 'company', id, title: 'Event', category: 'meeting', description: '', repeat: '', repeatUntil: null, day: today, endDay: today, time: '11:00', endTime: '12:00',
    audience: { mode: 'all', teams: [], label: 'Everyone', people: [] }, reminderMin: 30, rev: 0, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: 'Meera Sample', updatedByName: '', ...over,
  });
  let events: CompanyEvent[] = [
    event('a'.repeat(24), { title: 'Weekly review', repeat: 'weekly', description: 'Bring last month’s numbers.' }),
    event('b'.repeat(24), { title: 'Year-end stock count', category: 'event', day: addDays(today, 2), endDay: addDays(today, 4), time: null, endTime: null }),
    event('c'.repeat(24), { title: 'GST papers due', category: 'deadline', day: addDays(today, 3), endDay: addDays(today, 3), time: '17:00', endTime: null, audience: { mode: 'teams', teams: ['accounts'], label: 'Accounts', people: [] } }),
    event('d'.repeat(24), { title: 'New joiners’ welcome', category: 'hr_event', day: addDays(today, 5), endDay: addDays(today, 5), time: '10:00', endTime: '10:30' }),
  ];
  const hr = (over: Partial<HrItem> & Pick<HrItem, 'category' | 'id' | 'title' | 'day'>): HrItem => ({ key: `${over.category}:${over.id}`, kind: 'hr', endDay: over.day, time: null, endTime: null, half: false, mine: false, can: { edit: true }, ...over });
  const facts = [
    hr({ category: 'holiday', id: 'h1', title: 'Company holiday', day: addDays(today, 6), sites: [], updatedAt: 'x' }),
    hr({ category: 'leave', id: 'l1', title: 'Ravi Sample: Casual leave', day: today, person: 'Ravi Sample', can: { edit: false } }),
    hr({ category: 'home', id: 'w1', title: 'Neha Sample: Working from home', day: addDays(today, 1), person: 'Neha Sample', can: { edit: false } }),
    hr({ category: 'home', id: 'hw1', title: 'Office painting', day: addDays(today, 3), everyone: true, sites: [], updatedAt: 'x' }),
    hr({ category: 'salary', id: istMonth(), title: 'Salary date', day: `${istMonth()}-07`, usual: `${istMonth()}-07` }),
  ];
  const find = (id: string) => { const e = events.find((x) => x.id === id); if (!e) throw new ApiError('This event is no longer on the calendar.', 404); return e; };
  const put = (e: CompanyEvent) => { events = [...events.filter((x) => x.id !== e.id), e]; return { outcome: 'saved' as const, event: e }; };
  const read = (b: Record<string, unknown>): Partial<CompanyEvent> => ({
    ...(b.title ? { title: String(b.title), category: b.kind as CompanyEvent['category'], description: String(b.description ?? ''), reminderMin: b.reminderMin as number | null } : {}),
    day: String(b.day), endDay: String(b.endDay ?? b.day), time: String(b.startTime || '') || null, endTime: String(b.endTime || '') || null,
  });
  return {
    async feed(from, to): Promise<Feed> {
      await wait();
      const mine: CompanyItem[] = events.filter((e) => !e.cancelled).map((e) => ({ ...e, key: e.id, mine: false, onDay: e.day, moved: false }));
      return { from, to, today, items: [...mine, ...facts].filter((i) => i.day <= to && i.endDay >= from), missing: [], capped: [], you };
    },
    async event(id) { await wait(); return find(id); },
    async history() { await wait(); return [{ rev: 0, at: new Date().toISOString(), who: 'Meera Sample', note: '', action: 'created', changes: [] }]; },
    async allHistory() { await wait(); return { changes: [{ key: 'x', kind: 'event', eventId: 'a'.repeat(24), title: 'Weekly review', at: new Date().toISOString(), who: 'Meera Sample', action: 'edited', note: '', changes: [{ field: 'startTime', from: '10:00', to: '11:00' }] }], next: null }; },
    async people() { await wait(); return { teams: [{ key: 'accounts', label: 'Accounts' }, { key: 'hr', label: 'HR' }], people: [{ id: 'e2', name: 'Ravi Sample', team: 'accounts' }, { id: 'e3', name: 'Neha Sample', team: 'hr' }] }; },
    async clashes(ask) { await wait(); const { day, endDay } = ask as { day: string; endDay: string }; return { holidays: facts.filter((f) => f.category === 'holiday' && f.day >= day && f.day <= endDay).map((f) => ({ day: f.day, name: f.title })), away: [] }; },
    async create(body) { await wait(); return put(event(String(Date.now()).padStart(24, '0'), read(body as Record<string, unknown>))); },
    async update(id, body) { await wait(); return put({ ...find(id), ...read(body as Record<string, unknown>), rev: find(id).rev + 1 }); },
    async cancel(id, { note }) { await wait(); return put({ ...find(id), cancelled: true, cancelNote: note }); },
    async setSalaryDate() { await wait(); },
    async addHoliday() { await wait(); return {}; },
    async changeHoliday() { await wait(); return {}; },
    async removeHoliday() { await wait(); },
    async salesEvent() { throw new ApiError('The sales calendar is not in the demo.', 404); },
    async salesDone() { return null; },
    async addHomeDays(input) { await wait(); return { added: input.employeeIds.map((id) => ({ id, name: id })), waiting: [], skipped: [] }; },
  };
}
