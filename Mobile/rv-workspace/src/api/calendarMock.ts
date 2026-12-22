/**
 * Demo calendar (EXPO_PUBLIC_WS_MOCK=1), in memory: made-up people, nothing is sent
 * anywhere. It keeps the server's rules the screens lean on: one event per clientId, and
 * a save from an old version is refused with the event as it now is.
 */
import type { CalendarItem, CalendarPerson, CalendarYou, EventDetail, EventWrite, LeadDetail } from '../lib/calendar';
import { addDays, istDate } from '../lib/dates';
import { FOLLOW_UP_OPTIONS } from '../lib/leads';
import type { CalendarApi } from './calendar';
import { ApiError } from './http';
import { mockMe } from './mock';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const PEOPLE: CalendarPerson[] = [{ id: 'u-me', name: 'Demo Staff' }, { id: 'u-anjali', name: 'Anjali Nair' }, { id: 'u-rahul', name: 'Rahul Menon' }];

function you(): CalendarYou {
  const me = mockMe();
  const role = me.role === 'admin' ? 'admin' : me.staff?.team === 'marketing' ? 'marketing' : me.staff?.isHead ? 'head' : 'member';
  return { id: me.id, name: me.name, role, canAssign: role !== 'member' };
}

const event = (id: string, day: string, over: Partial<EventDetail>): EventDetail => ({
  key: `event:${id}`, kind: 'event', id, title: '', category: 'other', colour: null, day, time: null, endTime: null, done: false, late: false, wholeTeam: false,
  people: [PEOPLE[0]], rev: 1, can: { edit: true, work: true }, description: '', detailsHidden: false, customer: null, outcome: null, reminderMin: 10,
  doneAt: null, doneByName: '', createdByName: 'Demo Staff', history: [{ at: new Date().toISOString(), who: 'Demo Staff', action: 'created' }], ...over,
});

export function createMockCalendarApi(): CalendarApi {
  const t = istDate();
  const events: EventDetail[] = [
    event('e1', t, { title: 'Weekly sales review', category: 'meeting', time: '16:00', endTime: '16:45', wholeTeam: true, people: [], description: 'Bring this week’s numbers.' }),
    event('e2', addDays(t, 1), { title: 'Visit fitting centre, Kochi', time: '10:00', people: [PEOPLE[1]] }),
    event('e3', addDays(t, 2), { title: 'Call Star Motors about bulk mats', category: 'follow_up', time: '12:00', customer: { name: 'Star Motors', phone: '+919800000401' } }),
    event('e4', addDays(t, 4), { title: 'Team holiday', wholeTeam: true, people: [], reminderMin: null }),
  ];
  const leads: LeadDetail[] = [
    { key: 'meta:m1', kind: 'meta', id: 'm1', title: 'Arun Das · Body kit', category: 'follow_up', day: t, time: '18:30', late: false, customer: { name: 'Arun Das', phone: '+919800000402' }, about: 'Body kit', from: 'Meta ad · Thar', holder: { id: 'u-me', name: 'Demo Staff', mine: true }, lateReasonNeeded: false, history: [], can: { work: true } },
    { key: 'lead:w1', kind: 'lead', id: 'w1', title: 'Nisha R', category: 'lead', day: addDays(t, 3), time: '11:30', late: false, customer: { name: 'Nisha R', phone: '+919800000403' }, about: '', from: 'Website enquiry', holder: { id: 'u-anjali', name: 'Anjali Nair', mine: false }, lateReasonNeeded: false, history: [], can: { work: true } },
  ];
  const due: CalendarItem = {
    key: 'due:o1', kind: 'due', id: 'o1', title: 'Balance due: City Garage', category: 'due', colour: null, day: t, time: null, endTime: null, done: false, late: false,
    wholeTeam: false, people: [PEOPLE[1]], order: { number: '#AB-24117', amount: 18400 },
  };
  const seen = new Map<string, string>();
  const find = (id: string) => {
    const e = events.find((x) => x.id === id);
    if (!e) throw new ApiError('This event is not on your calendar.', 404);
    return e;
  };
  const write = (id: string, rev: number, change: (e: EventDetail) => EventDetail): EventWrite => {
    const now = find(id);
    if (now.rev !== rev) throw new ApiError('Someone else changed this just now.', 409, undefined, { outcome: 'changed', event: now });
    const next = { ...change(now), rev: rev + 1 };
    events[events.indexOf(now)] = next;
    return { success: true, outcome: 'saved', event: next };
  };
  type Body = { day?: string; startTime?: string; endTime?: string; assigneeIds?: string[]; wholeTeam?: boolean; colour?: string; customer?: { name: string; phone: string }; lead?: { kind: string; id: string } };
  const apply = (e: EventDetail, raw: Record<string, unknown>): EventDetail => {
    const { startTime, endTime, assigneeIds, colour, customer, ...rest } = raw as Body;
    return {
      ...e, ...(rest as Partial<EventDetail>),
      ...(startTime === undefined ? {} : { time: startTime || null, endTime: endTime || null }),
      ...(colour === undefined ? {} : { colour: (colour || null) as EventDetail['colour'] }),
      ...(customer === undefined ? {} : { customer: customer.name || customer.phone ? customer : null }),
      ...(assigneeIds === undefined ? {} : { people: PEOPLE.filter((p) => assigneeIds.includes(p.id)) }),
    };
  };
  return {
    async month(from, to) {
      await wait();
      const me = you();
      const all: CalendarItem[] = [...events, ...leads.filter((l) => l.day).map((l) => ({
        key: l.key, kind: l.kind, id: l.id, title: l.title, category: l.category, colour: null, day: l.day!, time: l.time, endTime: null, done: false, late: l.late,
        wholeTeam: false, people: l.holder?.id ? [{ id: l.holder.id, name: l.holder.name }] : [],
      })), due];
      const mine = (i: CalendarItem) => (me.role === 'marketing' ? i.kind === 'event' && (i.category === 'meeting' || i.category === 'other') : me.canAssign || i.wholeTeam || i.people.some((p) => p.id === me.id));
      return {
        from, to, today: istDate(), missing: [], capped: [], you: me, people: me.canAssign ? PEOPLE : [],
        items: all.filter((i) => i.day >= from && i.day <= to && mine(i)).sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '')),
      };
    },
    async event(id) { await wait(); return find(id); },
    async lead(_kind, id) { await wait(); const l = leads.find((x) => x.id === id); if (!l) throw new ApiError('Lead not found.', 404); return l; },
    async searchLeads(q) {
      await wait();
      return leads.filter((l) => l.customer.name.toLowerCase().includes(q.toLowerCase()))
        .map((l) => ({ kind: l.kind, id: l.id, name: l.customer.name, about: l.about, from: l.from, holder: l.holder, canPlan: true }));
    },
    async create(clientId, body) {
      await wait();
      const before = seen.get(clientId);
      if (before) return { success: true, outcome: 'duplicate', event: find(before) };
      const { lead, day, startTime } = body as Body;
      if (lead) {
        const at = leads.findIndex((l) => l.id === lead.id);
        leads[at] = { ...leads[at], day: day ?? null, time: startTime ?? null };
        return { success: true, outcome: 'planned', event: leads[at] };
      }
      const e = apply(event(`e${events.length + 1}`, day ?? t, {}), body);
      events.push(e);
      seen.set(clientId, e.id);
      return { success: true, outcome: 'saved', event: e };
    },
    async update(id, rev, body) { await wait(); return write(id, rev, (e) => apply(e, body)); },
    async setDone(id, { rev, done, outcome, note }) {
      await wait();
      const o = FOLLOW_UP_OPTIONS.find((x) => x.value === outcome);
      return write(id, rev, (e) => ({ ...e, done, doneAt: done ? new Date().toISOString() : null, doneByName: done ? 'Demo Staff' : '', outcome: done && o ? { status: o.value, label: o.label, note: note ?? '' } : null }));
    },
    async remove(id, rev) { await wait(); write(id, rev, (e) => e); events.splice(events.findIndex((e) => e.id === id), 1); return { success: true, outcome: 'deleted' }; },
  };
}
