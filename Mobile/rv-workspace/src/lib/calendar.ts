/**
 * The sales calendar's shapes and rules (RV web: components/staff/calendar). Pure, so
 * tests/calendar.test.ts covers them. The server decides who sees and changes what
 * (services/salesCalendar/access.js); nothing here widens it.
 */
import type { FollowUpStatus } from '../api/types';
import { addDays, istDate, istInstant } from './dates';
import { formatTime12 } from './pickers';

export type EventCategory = 'follow_up' | 'due' | 'lead' | 'meeting' | 'other';
export type CalendarCategory = EventCategory | 'task';
export type Colour = 'green' | 'orange' | 'blue' | 'purple' | 'teal' | 'grey';
export type CalendarPerson = { id: string; name: string; left?: boolean };

export type CalendarItem = {
  key: string;
  kind: 'event' | 'lead' | 'meta' | 'due' | 'task';
  id: string;
  title: string;
  category: CalendarCategory;
  colour: Colour | null;
  day: string;
  time: string | null;
  endTime: string | null;
  done: boolean;
  late: boolean;
  wholeTeam: boolean;
  people: CalendarPerson[];
  order?: { number: string; amount: number | null };
};
export type CalendarYou = { id: string; name: string; role: 'admin' | 'head' | 'member' | 'marketing'; canAssign: boolean };
export type CalendarMonth = {
  from: string; to: string; today: string;
  items: CalendarItem[];
  /** Sources that could not be read just now / that had more rows than fit. */
  missing: string[]; capped: string[];
  you: CalendarYou;
  people: CalendarPerson[];
};
export type CalendarHistory = { at: string; who: string | null; action?: string; label?: string; note?: string; notes?: string };
export type EventDetail = CalendarItem & {
  kind: 'event'; category: EventCategory; rev: number; can: { edit: boolean; work: boolean };
  description: string; detailsHidden: boolean;
  customer: { name: string; phone: string } | null;
  outcome: { status: FollowUpStatus; label: string; note: string } | null;
  reminderMin: number | null;
  doneAt: string | null; doneByName: string; createdByName: string;
  history: CalendarHistory[];
};
export type LeadKind = 'lead' | 'meta';
type Holder = { id: string | null; name: string; mine: boolean } | null;
export type LeadDetail = {
  key: string; kind: LeadKind; id: string; title: string; category: 'lead' | 'follow_up';
  day: string | null; time: string | null; late: boolean;
  customer: { name: string; phone: string }; about: string; from: string;
  holder: Holder; lateReasonNeeded: boolean; history: CalendarHistory[]; can: { work: boolean };
};
export type LeadPick = { kind: LeadKind; id: string; name: string; about: string; from: string; holder: Holder; canPlan: boolean };
export type EventWrite = {
  success: boolean; message?: string; event?: EventDetail | LeadDetail; movedToOfficeHours?: boolean;
  outcome: 'saved' | 'duplicate' | 'planned' | 'unchanged' | 'changed' | 'deleted';
};

// ── how each kind looks ──────────────────────────────────────────────────────

export const CATEGORIES: Record<CalendarCategory, { label: string; one: string; colour: Colour }> = {
  follow_up: { label: 'Customer follow-ups', one: 'Customer follow-up', colour: 'green' },
  due: { label: 'Pending dues', one: 'Pending due', colour: 'orange' },
  lead: { label: 'New leads', one: 'New lead', colour: 'blue' },
  meeting: { label: 'Meetings', one: 'Meeting', colour: 'purple' },
  task: { label: 'My tasks', one: 'My task', colour: 'teal' },
  other: { label: 'Other activities', one: 'Other activity', colour: 'grey' },
};
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as CalendarCategory[];
export const EVENT_CATEGORIES = CATEGORY_KEYS.filter((c): c is EventCategory => c !== 'task');
export const COLOUR_NAMES: Record<Colour, string> = { green: 'Green', orange: 'Orange', blue: 'Blue', purple: 'Purple', teal: 'Teal', grey: 'Grey' };
export const COLOUR_KEYS = Object.keys(COLOUR_NAMES) as Colour[];
export const colourKeyOf = (i: { category: CalendarCategory; colour?: Colour | null }): Colour => i.colour ?? CATEGORIES[i.category].colour;

export const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: 'No reminder' },
  { value: 0, label: 'At the time' },
  { value: 10, label: '10 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 1440, label: '1 day before' },
];
export const reminderLabel = (min: number | null) => REMINDERS.find((r) => r.value === min)?.label ?? 'No reminder';

const SOURCE_NAMES: Record<string, string> = {
  events: 'meetings and activities', meta: 'Meta leads', leads: 'website leads', dues: 'pending dues', tasks: 'your tasks',
};
export const namesOf = (sources: string[]) => sources.map((s) => SOURCE_NAMES[s] ?? s).join(', ');

export const whenOf = (i: { time: string | null; endTime?: string | null }) =>
  (i.time ? `${formatTime12(i.time)}${i.endTime ? ` – ${formatTime12(i.endTime)}` : ''}` : 'All day');
export const whoOf = (i: Pick<CalendarItem, 'wholeTeam' | 'people'>) =>
  (i.wholeTeam ? 'Whole sales team' : i.people.map((p) => (p.left ? `${p.name} (has left)` : p.name)).join(', ') || 'Nobody');
/** What a screen reader hears for one item. */
export const spokenLabel = (i: CalendarItem) =>
  [CATEGORIES[i.category].one, i.title, whenOf(i), whoOf(i), i.done ? 'done' : i.late ? 'late' : ''].filter(Boolean).join(', ');

// ── the month ────────────────────────────────────────────────────────────────

/** The days on screen for 'YYYY-MM': whole weeks, Monday first (28 to 42 days). */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const back = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let d = addDays(first, -back); days.length < 42; d = addDays(d, 1)) {
    days.push(d);
    if (d >= last && days.length % 7 === 0) break;
  }
  return days;
}

/** What the ticks leave, by day. Whole-team events stay whoever is hidden. */
export function byDay(items: CalendarItem[], hidden: ReadonlySet<CalendarCategory>, hiddenPeople: ReadonlySet<string>): Map<string, CalendarItem[]> {
  const out = new Map<string, CalendarItem[]>();
  for (const i of items) {
    if (hidden.has(i.category)) continue;
    if (!i.wholeTeam && i.people.length && i.people.every((p) => hiddenPeople.has(p.id))) continue;
    const list = out.get(i.day);
    if (list) list.push(i); else out.set(i.day, [i]);
  }
  return out;
}

/** The remembered ticks; anything odd just means "show all". */
export function parseHidden(raw: string | null | undefined): Set<CalendarCategory> {
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(v) ? CATEGORY_KEYS.filter((k) => v.includes(k)) : []);
  } catch { return new Set(); }
}

// ── the form ─────────────────────────────────────────────────────────────────

export const TITLE_MAX = 120;
export const DETAILS_MAX = 2000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v);

export type EventForm = {
  title: string; category: EventCategory; colour: Colour | null;
  day: string; allDay: boolean; startTime: string; endTime: string;
  wholeTeam: boolean; assigneeIds: string[];
  customerName: string; customerPhone: string;
  reminderMin: number | null; description: string;
};

/** Opening time (`open`), or the next full hour when the day is today and that has gone. */
export function firstTime(day: string, now: Date | number = Date.now(), open = '09:00'): string {
  if (day !== istDate(now)) return open;
  const hour = new Date(new Date(now).getTime() + 330 * 60_000).getUTCHours() + 1;
  return hour <= Number(open.slice(0, 2)) ? open : `${String(Math.min(hour, 23)).padStart(2, '0')}:00`;
}

export function startForm(day: string, you: CalendarYou, existing?: EventDetail, open?: string): EventForm {
  return {
    title: existing?.title ?? '',
    category: existing?.category ?? 'follow_up',
    colour: existing?.colour ?? null,
    day: existing?.day ?? day,
    allDay: existing ? !existing.time : false,
    startTime: existing?.time ?? firstTime(day, Date.now(), open),
    endTime: existing?.endTime ?? '',
    wholeTeam: existing?.wholeTeam ?? false,
    // An admin or Marketing is adding it for someone else, so nobody is picked for them.
    assigneeIds: existing ? existing.people.map((p) => p.id) : you.role === 'head' || you.role === 'member' ? [you.id] : [],
    customerName: existing?.customer?.name ?? '',
    customerPhone: existing?.customer?.phone ?? '',
    reminderMin: existing ? existing.reminderMin : 10,
    description: existing?.description ?? '',
  };
}

type FormRules = { lead: LeadPick | null; moveOnly: boolean; canAssign: boolean };

/** The first thing still missing, in plain words, or null when it can be sent. The server checks it all again. */
export function formProblem(f: EventForm, { lead, moveOnly, canAssign }: FormRules): string | null {
  if (!isDay(f.day)) return 'Pick a date.';
  if (lead && f.allDay) return 'A lead follow-up needs a time.';
  if (!f.allDay && !TIME.test(f.startTime)) return 'Pick a time, or turn on All day.';
  if (!lead && !moveOnly && !f.title.trim()) return 'Add a title.';
  if (!lead && !moveOnly && canAssign && !f.wholeTeam && !f.assigneeIds.length) return 'Pick who it is for.';
  if (!lead && !f.allDay && f.endTime && !TIME.test(f.endTime)) return 'Pick the end time again.';
  if (!lead && !f.allDay && f.endTime && f.endTime <= f.startTime) return 'The end time must be after the start time.';
  return null;
}

/** What is sent. A move sends only the date, time and reminder; a lead only its next follow-up. */
export function formBody(f: EventForm, { lead, moveOnly, canAssign }: FormRules): Record<string, unknown> {
  const when = { day: f.day, startTime: f.allDay ? '' : f.startTime, endTime: f.allDay || lead ? '' : f.endTime };
  if (lead) return { ...when, title: f.title.trim() || `Follow up with ${lead.name}`, category: f.category, lead: { kind: lead.kind, id: lead.id } };
  if (moveOnly) return { ...when, reminderMin: f.reminderMin };
  return {
    ...when, title: f.title.trim(), category: f.category, colour: f.colour ?? '', description: f.description, reminderMin: f.reminderMin,
    customer: { name: f.customerName.trim(), phone: f.customerPhone.trim() },
    ...(canAssign ? (f.wholeTeam ? { wholeTeam: true } : { wholeTeam: false, assigneeIds: f.assigneeIds }) : {}),
  };
}

/** Everyone it can go to, plus whoever is already on it (they may have left). */
export function assignChoices(you: CalendarYou, people: CalendarPerson[], existing?: EventDetail): CalendarPerson[] {
  const working = people.filter((p) => !p.left && p.id !== you.id);
  const gone = (existing?.people ?? []).filter((p) => p.id !== you.id && !working.some((w) => w.id === p.id));
  return [{ id: you.id, name: 'Me' }, ...working, ...gone.map((p) => ({ ...p, left: true }))];
}

/** The 409 answer: someone saved first, and this is the event as it now is. */
export function conflictOf(err: unknown): EventDetail | null {
  const extra = (err as { extra?: Partial<EventWrite> } | null)?.extra;
  return extra?.outcome === 'changed' && extra.event?.kind === 'event' ? extra.event : null;
}

/** What to say after a new one is saved. */
export function savedMessage(r: EventWrite, formatDay: (day: string) => string): string {
  if (r.outcome === 'duplicate') return 'This was already saved.';
  const e = r.event;
  return r.movedToOfficeHours && e?.day && e.time ? `Saved. Moved to office hours: ${formatDay(e.day)}, ${formatTime12(e.time)}.` : 'Saved.';
}

export const leadDueAt = (l: Pick<LeadDetail, 'day' | 'time'>) => (l.day && l.time ? istInstant(l.day, l.time) : null);
