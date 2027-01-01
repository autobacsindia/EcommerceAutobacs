/** Shapes of /staff/company-calendar (Back-end/server/services/companyCalendar), and how each type looks. */
import { Building2, CalendarHeart, CheckSquare, Flag, House, IndianRupee, Megaphone, Plane, TentTree, TrendingUp, UserRound, Users, type LucideIcon } from 'lucide-react';
import type { CalendarItem } from '@/components/staff/calendar/types';
import { formatDueTime } from '@/components/tasks/types';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';

export type CompanyKind = 'meeting' | 'event' | 'deadline' | 'announcement' | 'hr_event' | 'personal';
export type Repeat = '' | 'workdays' | 'weekly' | 'fortnightly' | 'monthly' | 'custom';
/** A repeat of its own: weekdays 0 = Sunday; `by` is for months: the date, the 2nd Monday, the last Monday. */
export type Rule = { freq: 'day' | 'week' | 'month' | 'year'; every: number; weekdays: number[]; by: 'date' | 'nth' | 'last'; count: number | null };
export type ColourName = 'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink' | 'brown' | 'grey';
/** Optional: a server from before them does not send these. */
type Extras = { /** The shared calendar it is in. */ calendar?: string | null; location?: string; colour?: ColourName | ''; free?: boolean };
export type AudienceMode = 'all' | 'teams' | 'people';
export type Person = { id: string; name: string };
export type Audience = { mode: AudienceMode; teams: string[]; label: string };

export type Answer = 'yes' | 'no' | 'maybe';
/** `onDay` null = for every date. The note comes only to whoever runs the event, and to its writer. */
export type Reply = { id: string; name: string; answer: Answer; onDay: string | null; note?: string };
export type Availability = {
  people: (Person & { busy: { day: string; start: string; end: string }[]; away: { day: string; half: boolean }[] })[];
  closed: { day: string; name: string }[]; suggest: { day: string; start: string; end: string }[];
};

/** One date of a company event. `onDay` names it in its series, also after it was moved. */
export type CompanyOccurrence = Extras & {
  key: string; kind: 'company'; id: string; title: string; category: CompanyKind; repeat: Repeat; rev: number; mine: boolean;
  audience: Audience; can: { edit: boolean };
  onDay: string; day: string; endDay: string; time: string | null; endTime: string | null; moved: boolean;
  /** Is the viewer asked if they come, and what they said. */ asked?: boolean; reply?: Answer | '';
};
/** A sales-calendar item or the viewer's own task, exactly as the sales calendar sends it. */
export type SalesItem = CalendarItem & { endDay: string };
/** HR's records, read live (hrFacts.js). The extra fields come for HR and admin only. */
export type HrItem = {
  key: string; kind: 'hr'; category: 'holiday' | 'leave' | 'home' | 'salary'; id: string; title: string; day: string; endDay: string; time: null; endTime: null;
  half: boolean; mine: boolean; can: { edit: boolean }; person?: string; employeeId?: string;
  optional?: boolean; everyone?: boolean; sites?: string[]; updatedAt?: string; chosen?: boolean; usual?: string;
};
export type FeedItem = CompanyOccurrence | SalesItem | HrItem;
export type Clashes = { holidays: { day: string; name: string }[]; away: string[] };

/** A calendar with a name (services/companyCalendar/calendars.js). `audience` and `editors` come only to whoever runs it. */
export type SharedCalendar = {
  id: string; name: string; colour: ColourName; rev: number; kinds: CompanyKind[]; label: string; can: { add: boolean; run: boolean };
  audience?: { mode: AudienceMode; teams: string[]; people: Person[] }; editors?: Person[];
};
export type CompanyFeed = {
  from: string; to: string; today: string; items: FeedItem[]; calendars?: SharedCalendar[]; missing: string[]; capped: string[];
  you: { id: string; name: string; team: string; role: 'admin' | 'hr' | 'head' | 'employee'; canAdd: CompanyKind[]; /** What they may make for colleagues picked by name. */ invite?: CompanyKind[]; /** May make shared calendars. */ canShare?: boolean; hr?: boolean; sales: boolean };
};
export type CompanyEvent = Extras & {
  kind: 'company'; id: string; title: string; category: CompanyKind; kindLabel: string; description: string; repeat: Repeat; rule?: Rule | null; repeatUntil: string | null;
  day: string; endDay: string; time: string | null; endTime: string | null;
  exceptions: { day: string; cancelled: boolean; toDay: string | null; time: string | null; endTime: string | null; title?: string; description?: string; location?: string }[];
  audience: Audience & { people: Person[] }; reminderMin: number | null; reminders?: number[]; replies?: Reply[]; asked?: boolean; rev: number; can: { edit: boolean };
  cancelled: boolean; cancelNote: string; createdByName: string; updatedByName: string; updatedAt: string;
};
export type PickList = { teams: { key: string; label: string }[]; people: (Person & { team: string })[] };
export type EventWrite = { success: boolean; message?: string; outcome: 'saved' | 'duplicate' | 'unchanged' | 'changed'; event: CompanyEvent };
export type Change = {
  rev: number; at: string; who: string; note: string;
  action: 'created' | 'edited' | 'date_changed' | 'date_cancelled' | 'ended' | 'cancelled' | 'restored' | 'date_restored';
  changes: { field: string; from: unknown; to: unknown }[];
};

/** One line of the whole calendar's history (services/companyCalendar/history.js). */
export type HistoryRow = Omit<Change, 'rev' | 'action'> & {
  key: string; kind: 'event' | 'holiday' | 'salary' | 'leave' | 'home'; title: string; eventId?: string; day?: string; endDay?: string; month?: string;
  action: Change['action'] | 'removed' | 'approved';
};
export type HistoryPage = { changes: HistoryRow[]; next: string | null };

/** What the ticks on the left show and hide. */
export type Layer = CompanyKind | HrItem['category'] | 'sales' | 'task';
type Look = { label: string; one: string; main: string; soft: string; ink: string; icon: LucideIcon };
/** Literal colours: a chip carries its own background, so it reads the same in the dark theme. `ink` on `soft` is 4.5:1 or better. */
export const LAYERS: Record<Layer, Look> = {
  meeting: { label: 'Meetings', one: 'Meeting', main: '#6340bd', soft: '#eee8fb', ink: '#50319e', icon: Users },
  event: { label: 'Company events', one: 'Event', main: '#1f55b0', soft: '#e6eefb', ink: '#1a4690', icon: Building2 },
  deadline: { label: 'Deadlines', one: 'Deadline', main: '#be185d', soft: '#fce7f1', ink: '#9d174d', icon: Flag },
  announcement: { label: 'Announcements', one: 'Announcement', main: '#7c4a1e', soft: '#f5ebe0', ink: '#653a14', icon: Megaphone },
  hr_event: { label: 'HR events', one: 'HR event', main: '#86198f', soft: '#fae8ff', ink: '#701a75', icon: CalendarHeart },
  personal: { label: 'My personal events', one: 'Personal', main: '#0f766e', soft: '#d9f3ef', ink: '#0b5a54', icon: UserRound },
  holiday: { label: 'Holidays', one: 'Holiday', main: '#b91c1c', soft: '#fde8e8', ink: '#991b1b', icon: TentTree },
  leave: { label: 'Leave and away', one: 'Away', main: '#b45309', soft: '#fdeeda', ink: '#8a3c05', icon: Plane },
  home: { label: 'Work from home', one: 'Work from home', main: '#0b6b7a', soft: '#def2f5', ink: '#085460', icon: House },
  salary: { label: 'Salary dates', one: 'Salary date', main: '#0a6b3b', soft: '#e2f3e9', ink: '#075030', icon: IndianRupee },
  sales: { label: 'Sales calendar', one: 'Sales', main: '#4d7c0f', soft: '#eef6dc', ink: '#3f6212', icon: TrendingUp },
  task: { label: 'My tasks', one: 'My task', main: '#4b5563', soft: '#eceef1', ink: '#374151', icon: CheckSquare },
};
export const LAYER_KEYS = Object.keys(LAYERS) as Layer[];
export const layerOf = (i: FeedItem): Layer => (i.kind === 'company' || i.kind === 'hr' ? i.category : i.kind === 'task' ? 'task' : 'sales');
/** An event's own colour, in place of its type's. Same rules as LAYERS. */
export const EVENT_COLOURS: Record<ColourName, Pick<Look, 'main' | 'soft' | 'ink'> & { name: string }> = {
  red: { name: 'Red', main: '#b91c1c', soft: '#fde8e8', ink: '#991b1b' },
  orange: { name: 'Orange', main: '#b45309', soft: '#fdeeda', ink: '#8a3c05' },
  yellow: { name: 'Yellow', main: '#8a6100', soft: '#fbf1c7', ink: '#6b4b00' },
  green: { name: 'Green', main: '#0a6b3b', soft: '#e2f3e9', ink: '#075030' },
  teal: { name: 'Teal', main: '#0b6b7a', soft: '#def2f5', ink: '#085460' },
  blue: { name: 'Blue', main: '#1f55b0', soft: '#e6eefb', ink: '#1a4690' },
  purple: { name: 'Purple', main: '#6340bd', soft: '#eee8fb', ink: '#50319e' },
  pink: { name: 'Pink', main: '#be185d', soft: '#fce7f1', ink: '#9d174d' },
  brown: { name: 'Brown', main: '#7c4a1e', soft: '#f5ebe0', ink: '#653a14' },
  grey: { name: 'Grey', main: '#4b5563', soft: '#eceef1', ink: '#374151' },
};
const withColour = (look: Look, colour?: ColourName | ''): Look => (colour && EVENT_COLOURS[colour] ? { ...look, main: EVENT_COLOURS[colour].main, soft: EVENT_COLOURS[colour].soft, ink: EVENT_COLOURS[colour].ink } : look);
export const lookOfEvent = (e: Pick<CompanyEvent, 'category' | 'colour'>) => withColour(LAYERS[e.category], e.colour);
export const lookOf = (i: FeedItem) => (i.kind === 'company' ? lookOfEvent(i) : LAYERS[layerOf(i)]);

type You = CompanyFeed['you'];
/** Everything they may add: the types of their role, and those for colleagues they pick. */
export const kindsOf = (you: You): CompanyKind[] => [...new Set([...you.canAdd, ...(you.invite ?? [])])];
/** How far they reach with a type: everyone, their own team, or people picked by name. The server decides; this only shows what it allows. */
export const reachOf = (you: You, kind: CompanyKind): 'all' | 'team' | 'named' => (you.role === 'admin' || (you.role === 'hr' && kind === 'hr_event') ? 'all' : you.canAdd.includes(kind) ? 'team' : 'named');
/** May they pick anybody by name for it, or only people in their own team? */
export const picksAnyone = (you: You, kind: CompanyKind) => reachOf(you, kind) === 'all' || !!you.invite?.includes(kind);

export const KIND_HINTS: Partial<Record<CompanyKind, string>> = {
  hr_event: 'For example an induction or a policy talk. People on it do not see who else was invited.',
  personal: 'Only you see it. Not your team, not HR, not an admin.',
  deadline: 'Shows on the day. It is not a task, so nobody is marked late.',
};
/** Minutes before the start, as the server allows them (config/companyCalendar.js). */
export const REMINDER_CHOICES: { value: number; label: string }[] = [
  { value: 0, label: 'At the time' }, { value: 5, label: '5 minutes before' }, { value: 10, label: '10 minutes before' }, { value: 15, label: '15 minutes before' }, { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' }, { value: 120, label: '2 hours before' }, { value: 1440, label: '1 day before' }, { value: 2880, label: '2 days before' }, { value: 10080, label: '1 week before' },
];
export const REMINDERS_MAX = 5;
export const reminderText = (min: number | null) => (min === null ? 'No reminder' : REMINDER_CHOICES.find((r) => r.value === min)?.label ?? `${min} minutes before`);
export const remindersOf = (e: Pick<CompanyEvent, 'reminders' | 'reminderMin'>): number[] => e.reminders ?? (e.reminderMin === null ? [] : [e.reminderMin]);

const SOURCES: Record<string, string> = {
  company: 'meetings and company events', calendars: 'the shared calendars', holidays: 'holidays', salary: 'the salary date', away: 'leave and home days', sales: 'the sales calendar', tasks: 'your tasks', events: 'sales meetings', meta: 'Meta leads', leads: 'website leads', dues: 'pending dues',
};
export const sourcesText = (keys: string[]) => keys.map((k) => SOURCES[k] ?? k).join(', ');

type Timed = { day: string; endDay: string; time: string | null; endTime: string | null };
export const timeText = (i: Timed) => (!i.time ? 'All day' : i.endDay !== i.day ? `From ${formatDueTime(i.time)}` : `${formatDueTime(i.time)}${i.endTime ? ` – ${formatDueTime(i.endTime)}` : ''}`);
export function whenText(i: Timed): string {
  if (i.day === i.endDay) return `${longDayLabel(i.day)}, ${i.time ? timeText(i) : 'all day'}`;
  const at = (day: string, time: string | null) => `${dayLabel(day)}${time ? ` ${formatDueTime(time)}` : ''}`;
  return `${at(i.day, i.time)} to ${at(i.endDay, i.endTime)}`;
}
/** "All day" says nothing about a holiday. */
export const itemTime = (i: FeedItem) => (i.kind !== 'hr' ? timeText(i) : i.half ? 'Half day' : i.optional ? 'Optional' : '');
export const spoken = (i: FeedItem) => [lookOf(i).one, i.title, itemTime(i), i.kind === 'company' ? i.audience.label : '', i.kind === 'company' && i.reply && { yes: 'you are coming', maybe: 'you may come', no: 'you are not coming' }[i.reply]].filter(Boolean).join(', ');

/** Invited by name, and not answered yet. */
export const isWaiting = (i: FeedItem) => i.kind === 'company' && !!i.asked && i.mine && !i.reply;
/** The item's bar on one day: a timed event over several days fills the days between. */
export const allDayOn = (i: FeedItem) => !i.time || i.day !== i.endDay;

/** Each day on screen with what falls on it; an event over several days is on each of them. */
export function groupByDay(items: FeedItem[], days: string[]): Map<string, FeedItem[]> {
  const out = new Map<string, FeedItem[]>(days.map((d) => [d, []]));
  for (const i of items) for (const d of days) if (i.day <= d && i.endDay >= d) out.get(d)!.push(i);
  // Whole-day things first, then by time.
  for (const list of out.values()) list.sort((a, b) => Number(allDayOn(b)) - Number(allDayOn(a)) || (a.time ?? '').localeCompare(b.time ?? ''));
  return out;
}
