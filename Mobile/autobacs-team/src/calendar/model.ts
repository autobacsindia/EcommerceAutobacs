/**
 * The company calendar on the phone: the shapes of /staff/company-calendar, how each type looks,
 * and the arithmetic of days. The same service and the same words as the website
 * (Front-end/web/src/components/companyCalendar). Pure: tests/companyCalendar.test.ts.
 */
import type { IconName } from '../ui';
import { repeatKeyOf, repeatSent, type RepeatKey, type Rule } from './repeat';
import { addDays, formatClock, formatDay, formatMonth, shiftMonth } from '../lib/dates';
import { weekStart } from '../lib/teamCalendar';

export type CompanyKind = 'meeting' | 'event' | 'deadline' | 'announcement' | 'hr_event' | 'personal';
export type Repeat = '' | 'workdays' | 'weekly' | 'fortnightly' | 'monthly' | 'custom';
export type Colour = keyof typeof COLOURS;
export type Answer = 'yes' | 'no' | 'maybe';
/** `onDay` null = for every date. The note comes only to whoever runs the event, and to its writer. */
export type Reply = { id: string; name: string; answer: Answer; onDay: string | null; note?: string };
/** A calendar with a name, made and shared on the website. */
export type SharedCalendar = { id: string; name: string; colour: Colour; kinds: CompanyKind[]; label: string; can: { add: boolean; run: boolean } };
/** Optional: a server from before them does not send these. */
type Extras = { location?: string; colour?: Colour | ''; calendar?: string | null; asked?: boolean };
export type AudienceMode = 'all' | 'teams' | 'people';
export type Audience = { mode: AudienceMode; teams: string[]; label: string };
export type Person = { id: string; name: string };
type Timed = { day: string; endDay: string; time: string | null; endTime: string | null };

/** One date of a company event. `onDay` names it in its series, also after it was moved. */
export type CompanyItem = Timed & Extras & {
  key: string; kind: 'company'; id: string; title: string; category: CompanyKind; repeat: Repeat; rev: number; mine: boolean;
  audience: Audience; can: { edit: boolean }; onDay: string; moved: boolean; reply?: Answer | '';
};
/** HR's records, read live. The extra fields come for HR and admin only. */
export type HrItem = Timed & {
  key: string; kind: 'hr'; category: 'holiday' | 'leave' | 'home' | 'salary'; id: string; title: string;
  half: boolean; mine: boolean; can: { edit: boolean }; person?: string; employeeId?: string;
  /** A home day for the whole company (HR's record), not one person's. */
  everyone?: boolean;
  optional?: boolean; sites?: string[]; updatedAt?: string; chosen?: boolean; usual?: string;
};
/** The sales calendar (GTM, Marketing, admin) and the viewer's own tasks: shown here; an event can be marked done, the rest is changed in the panel. */
export type SalesItem = Timed & {
  key: string; kind: 'event' | 'lead' | 'meta' | 'due' | 'task'; id: string; title: string; done?: boolean; late?: boolean;
  wholeTeam?: boolean; people?: Person[]; customerName?: string;
};
export type FeedItem = CompanyItem | HrItem | SalesItem;
export type You = { id: string; name: string; team: string; role: 'admin' | 'hr' | 'head' | 'employee'; canAdd: CompanyKind[]; /** What they may make for colleagues picked by name. */ invite?: CompanyKind[]; hr?: boolean; sales: boolean };
export type Feed = { from: string; to: string; today: string; items: FeedItem[]; calendars?: SharedCalendar[]; missing: string[]; capped: string[]; you: You };
export type CompanyEvent = Timed & Extras & {
  kind: 'company'; id: string; title: string; category: CompanyKind; description: string; repeat: Repeat; rule?: Rule | null; repeatUntil: string | null;
  exceptions?: { day: string; cancelled: boolean; toDay: string | null; time: string | null; endTime: string | null; title?: string; location?: string; description?: string }[];
  replies?: Reply[]; reminders?: number[];
  audience: Audience & { people: Person[] }; reminderMin: number | null; rev: number; can: { edit: boolean };
  cancelled: boolean; cancelNote: string; createdByName: string; updatedByName: string;
};
export type PickList = { teams: { key: string; label: string }[]; people: (Person & { team: string })[] };
export type Clashes = { holidays: { day: string; name: string }[]; away: string[] };
export type Found = { today: string; items: FeedItem[]; more: boolean };
export type FreeTime = { day: string; start: string; end: string };
export type EventWrite = { outcome: 'saved' | 'duplicate' | 'unchanged' | 'changed'; event: CompanyEvent };
export type Change = {
  rev: number; at: string; who: string; note: string;
  action: 'created' | 'edited' | 'date_changed' | 'date_cancelled' | 'ended' | 'cancelled' | 'restored' | 'date_restored';
  changes: { field: string; from: unknown; to: unknown }[];
};

/** One line of the whole calendar's history. */
export type HistoryRow = Omit<Change, 'rev' | 'action'> & {
  key: string; kind: 'event' | 'holiday' | 'salary' | 'leave' | 'home'; title: string; eventId?: string; day?: string; endDay?: string; month?: string;
  action: Change['action'] | 'removed' | 'approved';
};
export type HistoryPage = { changes: HistoryRow[]; next: string | null };

export type Layer = CompanyKind | HrItem['category'] | 'sales' | 'task';
type Look = { label: string; one: string; main: string; icon: IconName };
/** The website's colours. White on `main` is 4.5:1 or better, so a tile reads in both themes. */
export const LAYERS: Record<Layer, Look> = {
  meeting: { label: 'Meetings', one: 'Meeting', main: '#6340bd', icon: 'people' },
  event: { label: 'Company events', one: 'Event', main: '#1f55b0', icon: 'business' },
  deadline: { label: 'Deadlines', one: 'Deadline', main: '#be185d', icon: 'flag' },
  announcement: { label: 'Announcements', one: 'Announcement', main: '#7c4a1e', icon: 'megaphone' },
  hr_event: { label: 'HR events', one: 'HR event', main: '#86198f', icon: 'heart' },
  personal: { label: 'My personal events', one: 'Personal', main: '#0f766e', icon: 'person' },
  holiday: { label: 'Holidays', one: 'Holiday', main: '#b91c1c', icon: 'sunny' },
  leave: { label: 'Leave and away', one: 'Away', main: '#b45309', icon: 'airplane' },
  home: { label: 'Work from home', one: 'Work from home', main: '#0b6b7a', icon: 'home' },
  salary: { label: 'Salary dates', one: 'Salary date', main: '#0a6b3b', icon: 'cash' },
  sales: { label: 'Sales calendar', one: 'Sales', main: '#4d7c0f', icon: 'trending-up' },
  task: { label: 'My tasks', one: 'My task', main: '#4b5563', icon: 'checkbox' },
};
const LAYER_KEYS = Object.keys(LAYERS) as Layer[];
export const layerOf = (i: FeedItem): Layer => (i.kind === 'company' || i.kind === 'hr' ? i.category : i.kind === 'task' ? 'task' : 'sales');
/** An event's own colour, or its shared calendar's, in place of its type's. The website's. */
export const COLOURS = {
  red: '#b91c1c', orange: '#b45309', yellow: '#8a6100', green: '#0a6b3b', teal: '#0b6b7a', blue: '#1f55b0', purple: '#6340bd', pink: '#be185d', brown: '#7c4a1e', grey: '#4b5563',
} as const;
const withColour = (look: Look, colour?: Colour | ''): Look => (colour && COLOURS[colour] ? { ...look, main: COLOURS[colour] } : look);
/** A type this version does not know is drawn as an event, never a crash. */
export const lookOfEvent = (e: Pick<CompanyEvent, 'category' | 'colour' | 'calendar'>, calendars: SharedCalendar[] = []): Look =>
  withColour(LAYERS[e.category] ?? LAYERS.event, e.colour || calendars.find((c) => c.id === e.calendar)?.colour);
export const lookOf = (i: FeedItem): Look => (i.kind === 'company' ? lookOfEvent(i) : LAYERS[layerOf(i)] ?? LAYERS.event);
/** What a tick shows and hides: a type, or a shared calendar by its id. An event in a shared calendar goes with that one. */
export type Tick = Layer | `cal:${string}`;
export const tickOf = (i: FeedItem): Tick => (i.kind === 'company' && i.calendar ? `cal:${i.calendar}` : layerOf(i));
/** What is left to show, each event in the colour of its shared calendar. */
export const shownItems = (feed: Pick<Feed, 'items' | 'calendars'> | undefined, hidden: Tick[]): FeedItem[] => (feed?.items ?? []).filter((i) => !hidden.includes(tickOf(i)))
  .map((i) => { const colour = i.kind === 'company' && i.calendar && !i.colour ? feed?.calendars?.find((c) => c.id === i.calendar)?.colour : undefined; return colour ? { ...i, colour } as FeedItem : i; });
/** The filters worth offering this person. */
export const layersFor = (you: You | undefined): Layer[] => LAYER_KEYS.filter((l) => l !== 'sales' || !!you?.sales);

const REPEAT_WORDS: Record<Repeat, string> = { '': 'Does not repeat', workdays: 'Every working day (Mon to Sat)', weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month', custom: 'Its own rule' };
export const repeatLabel = (r: Repeat) => REPEAT_WORDS[r] ?? '';
export const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: 'No reminder' },
  { value: 0, label: 'At the time' },
  { value: 5, label: '5 minutes before' },
  { value: 10, label: '10 minutes before' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 120, label: '2 hours before' },
  { value: 1440, label: '1 day before' },
  { value: 2880, label: '2 days before' },
  { value: 10080, label: '1 week before' },
];
/** Every reminder of an event, in words. */
export const remindersText = (e: Pick<CompanyEvent, 'reminders' | 'reminderMin'>) => (e.reminders ?? []).map(reminderLabel).join(', ') || reminderLabel(e.reminderMin);
export const reminderLabel = (min: number | null) => REMINDERS.find((r) => r.value === min)?.label ?? 'No reminder';

const SOURCES: Record<string, string> = {
  company: 'meetings and company events', calendars: 'the shared calendars', holidays: 'holidays', salary: 'the salary date', away: 'leave and home days', sales: 'the sales calendar', tasks: 'your tasks', events: 'sales meetings', meta: 'Meta leads', leads: 'website leads', dues: 'pending dues',
};
export const sourcesText = (keys: string[]) => keys.map((k) => SOURCES[k] ?? k).join(', ');

// ── days ─────────────────────────────────────────────────────────────────────

export type CalendarView = 'month' | 'week' | 'day' | 'schedule';
/** The schedule: what is coming, four weeks at a time. */
const SCHEDULE_DAYS = 28;
/** How this person left the calendar: the view, and the types they hid. Kept on the phone. */
export type CalendarPrefs = { view: CalendarView; hidden: Tick[] };
export const DEFAULT_PREFS: CalendarPrefs = { view: 'month', hidden: [] };
export function parsePrefs(raw: unknown): CalendarPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    view: r.view === 'week' || r.view === 'day' || r.view === 'schedule' ? r.view : 'month',
    hidden: Array.isArray(r.hidden) ? r.hidden.filter((l): l is Tick => typeof l === 'string' && (l.startsWith('cal:') || (LAYER_KEYS as string[]).includes(l))) : [],
  };
}
const range = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
export const monthEnd = (day: string) => addDays(`${shiftMonth(day.slice(0, 7), 1)}-01`, -1);
/** The days a view shows. A month is whole weeks, Monday first (28 to 42 days, what the server allows). */
export function viewDays(view: CalendarView, day: string): string[] {
  if (view === 'day') return [day];
  if (view === 'schedule') return range(day, addDays(day, SCHEDULE_DAYS - 1));
  if (view === 'week') return range(weekStart(day), addDays(weekStart(day), 6));
  return range(weekStart(`${day.slice(0, 7)}-01`), addDays(weekStart(monthEnd(day)), 6));
}
/** One step back or on. Another month opens on its first day, this month on today. */
export function step(view: CalendarView, day: string, n: number, today: string): string {
  if (view === 'day') return addDays(day, n);
  if (view === 'week') return addDays(day, 7 * n);
  if (view === 'schedule') return addDays(day, SCHEDULE_DAYS * n);
  const month = shiftMonth(day.slice(0, 7), n);
  return today.startsWith(month) ? today : `${month}-01`;
}

const allDayOn = (i: Timed) => !i.time || i.day !== i.endDay;
/** Each day with what falls on it, whole-day things first, then by time. */
export function groupByDay(items: FeedItem[], days: string[]): Map<string, FeedItem[]> {
  const out = new Map<string, FeedItem[]>(days.map((d) => [d, []]));
  for (const i of items) for (const d of days) if (i.day <= d && i.endDay >= d) out.get(d)!.push(i);
  for (const list of out.values()) list.sort((a, b) => Number(allDayOn(b)) - Number(allDayOn(a)) || (a.time ?? '').localeCompare(b.time ?? ''));
  return out;
}
/** The colours under a date: each type once, at most three. */
export const dotsOf = (items: FeedItem[]): string[] => [...new Set(items.map((i) => lookOf(i).main))].slice(0, 3);

export function timeText(i: Timed): string {
  if (!i.time) return 'All day';
  if (i.endDay !== i.day) return `From ${formatClock(i.time)}`;
  return `${formatClock(i.time)}${i.endTime ? ` to ${formatClock(i.endTime)}` : ''}`;
}
export function whenText(i: Timed): string {
  if (i.day === i.endDay) return `${formatDay(i.day)}, ${i.time ? timeText(i) : 'all day'}`;
  const at = (day: string, time: string | null) => `${formatDay(day)}${time ? ` ${formatClock(time)}` : ''}`;
  return `${at(i.day, i.time)} to ${at(i.endDay, i.endTime)}`;
}
const ANSWER_LINE: Record<Answer, string> = { yes: 'You are coming', maybe: 'You may come', no: 'You are not coming' };
/** Invited by name, and not answered yet. */
export const isWaiting = (i: FeedItem) => i.kind === 'company' && !!i.asked && i.mine && !i.reply;
/** The small line under a title. */
export function detailText(i: FeedItem): string {
  if (i.kind === 'hr') return [lookOf(i).one === i.title ? '' : lookOf(i).one, i.everyone ? 'Everyone' : '', i.half ? 'Half day' : '', i.optional ? 'Optional' : ''].filter(Boolean).join(' · ');
  if (i.kind === 'company') return [timeText(i), i.location ?? '', i.category === 'personal' ? 'Only you' : i.reply ? ANSWER_LINE[i.reply] : isWaiting(i) ? 'Are you coming?' : i.mine ? 'You are on it' : i.audience.label].filter(Boolean).join(' · ');
  return [timeText(i), i.customerName ?? '', i.late ? 'Late' : i.done ? 'Done' : ''].filter(Boolean).join(' · ');
}

/** One date of a series as it now stands, also after it was moved; null when that date was cancelled or the event does not repeat. */
export function dateOf(e: CompanyEvent, onDay: string): Timed | null {
  if (!e.repeat || !onDay) return null;
  const x = e.exceptions?.find((v) => v.day === onDay);
  if (x) return x.cancelled || !x.toDay ? null : { day: x.toDay, endDay: x.toDay, time: x.time, endTime: x.endTime };
  return { day: onDay, endDay: onDay, time: e.time, endTime: e.endTime };
}

// ── answers ──────────────────────────────────────────────────────────────────

/** Each person's answer for the date that is open: their own for that date, else the one for all dates. */
export function answersFor(e: CompanyEvent, onDay: string): Reply[] {
  const out = new Map<string, Reply>();
  const now = dateOf(e, onDay);
  // A date that was moved is asked again.
  const moved = !!now && (now.day !== onDay || now.time !== e.time || now.endTime !== e.endTime);
  for (const r of e.replies ?? []) if (!r.onDay && !moved) out.set(r.id, r);
  for (const r of e.replies ?? []) if (r.onDay && r.onDay === onDay) out.set(r.id, r);
  return [...out.values()];
}
export const ANSWERS: { value: Answer; label: string; done: string }[] = [
  { value: 'yes', label: 'Yes', done: 'Coming' }, { value: 'maybe', label: 'Maybe', done: 'Maybe' }, { value: 'no', label: 'No', done: 'Not coming' },
];

// ── the form ─────────────────────────────────────────────────────────────────

export type EventForm = {
  kind: CompanyKind; title: string; day: string; endDay: string; several: boolean; allDay: boolean; startTime: string; endTime: string;
  repeat: RepeatKey; repeatUntil: string; /** A shared calendar's id; then who it is for is the calendar's. */ calendar: string; location: string; mode: AudienceMode; teams: string[]; people: string[]; reminderMin: number | null; description: string;
};
/** May this person reach past their own team with this type? */
export const reachesAll = (you: You, kind: CompanyKind) => you.role === 'admin' || (you.role === 'hr' && kind === 'hr_event');
/** Everything they may add: the types of their role, and those for colleagues they pick. */
export const kindsOf = (you: You): CompanyKind[] => [...new Set([...you.canAdd, ...(you.invite ?? [])])];
/** May they pick anybody by name for it, or only people in their own team? */
export const picksAnyone = (you: You, kind: CompanyKind) => reachesAll(you, kind) || !!you.invite?.includes(kind);
/** Who it can be for. The server decides; this only shows what it allows. */
export const modesOf = (you: You, kind: CompanyKind): AudienceMode[] => (reachesAll(you, kind) ? ['all', 'teams', 'people'] : you.canAdd.includes(kind) ? ['teams', 'people'] : ['people']);

/** Until the server has said when the office opens. */
export const USUAL_OPENING = '10:00';
/** The next full hour for today, that day's opening time (`open`) for any other day. */
export function firstTime(day: string, today: string, hourNow: number, open = USUAL_OPENING): string {
  return day === today && hourNow >= Number(open.slice(0, 2)) && hourNow < 20 ? `${String(hourNow + 1).padStart(2, '0')}:00` : open;
}
export function newForm(you: You, day: string, time: string): EventForm {
  const kind = kindsOf(you)[0];
  const all = reachesAll(you, kind);
  return {
    kind, title: '', day, endDay: day, several: false, allDay: false, startTime: time, endTime: '', repeat: '', repeatUntil: '', calendar: '', location: '',
    mode: all ? 'all' : 'teams', teams: all ? [] : [you.team], people: [], reminderMin: 30, description: '',
  };
}
/** `one` = the date being changed: on its own, or (`following`) with every later one. */
export function formOf(e: CompanyEvent, one?: Timed & { onDay?: string }, following = false, open = USUAL_OPENING): EventForm {
  const t = following && one ? { ...e, day: one.onDay ?? one.day, endDay: one.onDay ?? one.day } : one ?? e;
  return {
    kind: e.category, title: e.title, day: t.day, endDay: t.endDay, several: t.day !== t.endDay, allDay: !t.time, startTime: t.time ?? open, endTime: t.endTime ?? '',
    repeat: repeatKeyOf(e, t.day), repeatUntil: e.repeatUntil ?? '', calendar: e.calendar ?? '', location: e.location ?? '', mode: e.audience.mode, teams: e.audience.teams, people: e.audience.people.map((p) => p.id), reminderMin: e.reminderMin, description: e.description,
  };
}
/** A type that reaches fewer people brings the audience back to the person's own team, or to people they pick. `team`: who is in it. */
export function withKind(f: EventForm, kind: CompanyKind, you: You, team?: string[]): EventForm {
  if (kind === 'personal' || f.calendar || reachesAll(you, kind)) return { ...f, kind };
  if (f.mode === 'people') return { ...f, kind, ...(team && !picksAnyone(you, kind) ? { people: f.people.filter((id) => team.includes(id)) } : {}) };
  if (!modesOf(you, kind).includes('teams')) return { ...f, kind, mode: 'people', teams: [], people: [you.id] };
  return { ...f, kind, mode: 'teams', teams: [you.team] };
}
const spans = (f: EventForm, only: boolean) => f.several && !f.repeat && !only;

export function formProblem(f: EventForm, only = false): string {
  if (!only && !f.title.trim()) return 'Add a title.';
  if (!f.day) return 'Pick a date.';
  const several = spans(f, only);
  if (several && (!f.endDay || f.endDay < f.day)) return 'The last day must be on or after the first day.';
  if (!f.allDay && !f.startTime) return 'Pick a time, or choose All day.';
  if (!f.allDay && several && !f.endTime) return 'Pick an end time for the last day, or choose All day.';
  if (!f.allDay && !several && f.endTime && f.endTime <= f.startTime) return 'The end time must be after the start time.';
  if (only || f.calendar || f.kind === 'personal') return '';
  if (f.mode === 'teams' && !f.teams.length) return 'Pick at least one team.';
  if (f.mode === 'people' && !f.people.length) return 'Pick at least one person.';
  return '';
}
const audienceOf = (f: EventForm) => ({ mode: f.mode, teams: f.mode === 'teams' ? f.teams : [], people: f.mode === 'people' ? [...f.people].sort() : [] });
const timesOf = (f: EventForm) => ({ day: f.day, startTime: f.allDay ? '' : f.startTime, endTime: f.allDay ? '' : f.endTime });

/** Another calendar, with a type that goes in it. '' = none. */
export function withCalendar(f: EventForm, id: string, calendars: SharedCalendar[], you: You): EventForm {
  const kinds = calendars.find((c) => c.id === id)?.kinds ?? kindsOf(you);
  const kind = kinds.includes(f.kind) ? f.kind : kinds.includes('event') ? 'event' : kinds[0];
  return withKind({ ...f, calendar: id }, kind, you);
}
/** What is sent: the whole event, or one date's day and time. `existing` = its calendar is set already. */
export function formBody(f: EventForm, onDay?: string, existing = false): Record<string, unknown> {
  if (onDay) return { onDay, ...timesOf(f) };
  return {
    ...timesOf(f), kind: f.kind, title: f.title.trim(), description: f.description, location: f.location.trim(), reminderMin: f.reminderMin,
    endDay: spans(f, false) ? f.endDay : f.day, ...repeatSent(f.repeat), repeatUntil: f.repeat ? f.repeatUntil : '',
    ...(f.calendar ? (existing ? {} : { calendar: f.calendar }) : f.kind === 'personal' ? {} : { audience: audienceOf(f) }),
  };
}
/** What to check for holidays and people away, or null while there is nothing to check. */
export function clashAsk(f: EventForm, only = false): Record<string, unknown> | null {
  const endDay = spans(f, only) ? f.endDay : f.day;
  const audience = audienceOf(f);
  if (f.calendar || f.kind === 'personal' || !f.day || endDay < f.day || (f.mode === 'teams' && !audience.teams.length) || (f.mode === 'people' && !audience.people.length)) return null;
  return { kind: f.kind, day: f.day, endDay, audience };
}

// ── history ──────────────────────────────────────────────────────────────────

export const ACTIONS: Record<HistoryRow['action'], string> = {
  removed: 'Removed', approved: 'Approved', created: 'Added', edited: 'Changed', date_changed: 'Moved one date', date_cancelled: 'Cancelled one date', ended: 'Cancelled the coming dates', cancelled: 'Cancelled', restored: 'Put back', date_restored: 'Put back one date',
};
const FIELDS: Record<string, string> = {
  kind: 'Type', title: 'Title', description: 'Details', location: 'Place', colour: 'Colour', free: 'Shows as free', rule: 'Repeat', reminders: 'Reminders', day: 'Day', endDay: 'Last day', startTime: 'Start', endTime: 'End', repeat: 'Repeat', repeatUntil: 'Repeat until', reminderMin: 'Reminder', audience: 'For', date: 'Date', name: 'Name', optional: 'Type', sites: 'Where', salaryDate: 'Salary date',
};
const HISTORY_KINDS: Record<HistoryRow['kind'], string> = { event: 'Event', holiday: 'Holiday', salary: '', leave: 'Leave or on-duty', home: 'Work from home' };
/** What a history line is about: its kind and its days or month. */
export const aboutRow = (r: HistoryRow) => [
  HISTORY_KINDS[r.kind], r.month ? formatMonth(r.month) : r.day ? `${formatDay(r.day)}${r.endDay && r.endDay !== r.day ? ` to ${formatDay(r.endDay)}` : ''}` : '',
].filter(Boolean).join(', ');
const spell = (s: string) => (/^\d{2}:\d{2}$/.test(s) ? formatClock(s) : /^\d{4}-\d{2}-\d{2}$/.test(s) ? formatDay(s) : s);
function valueText(field: string, v: unknown): string {
  if (field === 'reminderMin') return reminderLabel(typeof v === 'number' ? v : null);
  if (field === 'reminders') return String(v ?? '').split(',').filter(Boolean).map((m) => reminderLabel(Number(m))).join(', ') || 'one or none';
  if (field === 'rule') return v ? 'its own rule' : 'no rule of its own';
  if (field === 'free') return v ? 'yes' : 'no';
  if (field === 'startTime' && !v) return 'all day';
  if (v == null || v === '') return field === 'repeat' ? 'Does not repeat' : 'nothing';
  const s = String(v);
  if (field === 'kind') return LAYERS[s as CompanyKind]?.one ?? s;
  if (field === 'repeat') return repeatLabel(s as Repeat) || s;
  if (field === 'date') return s.split(' ').map(spell).join(' ');
  return field === 'title' || field === 'description' || field === 'location' ? s : spell(s);
}
export const changeLine = (c: { field: string; from: unknown; to: unknown }) =>
  `${FIELDS[c.field] ?? c.field}: ${valueText(c.field, c.from)} → ${c.to == null && c.field === 'date' ? 'cancelled' : valueText(c.field, c.to)}`;

/** One of HR's holiday records as the calendar item its form opens with. */
export const holidayItem = (h: { id: string; date: string; name: string; optional: boolean; kind?: string; sites: string[]; updatedAt?: string }): HrItem => ({
  key: `holiday:${h.id}`, kind: 'hr', id: h.id, title: h.name, day: h.date, endDay: h.date, time: null, endTime: null, half: false, mine: false, can: { edit: true },
  optional: h.optional, sites: h.sites, updatedAt: h.updatedAt, ...(h.kind === 'work_from_home' ? { category: 'home', everyone: true } : { category: 'holiday' }),
});
