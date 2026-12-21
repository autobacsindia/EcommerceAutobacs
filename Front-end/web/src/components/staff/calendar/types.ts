/** Shapes of /staff/calendar (Back-end/server/services/salesCalendar), and how each kind looks. */
import type { FollowUpStatus } from '@/components/staff/leads/followUpStatus';
import { formatDueTime } from '@/components/tasks/types';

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
  customerName?: string;
  lastStatus?: string | null;
  code?: string;
  order?: { number: string; amount: number | null };
};

export type CalendarRole = 'admin' | 'head' | 'member' | 'marketing';
export type CalendarMonth = {
  from: string; to: string; today: string;
  items: CalendarItem[];
  /** Sources that could not be read just now / that had more rows than fit. */
  missing: string[]; capped: string[];
  you: { id: string; name: string; role: CalendarRole; canAssign: boolean };
  people: CalendarPerson[];
};

export type HistoryLine = { at: string; who: string | null; action?: string; label?: string; note?: string; notes?: string };
export type EventDetail = CalendarItem & {
  kind: 'event'; category: EventCategory; rev: number; can: { edit: boolean; work: boolean };
  description: string; detailsHidden: boolean;
  customer: { name: string; phone: string } | null;
  outcome: { status: FollowUpStatus; label: string; note: string } | null;
  reminderMin: number | null;
  doneAt: string | null; doneByName: string; createdByName: string;
  history: HistoryLine[];
};
export type LeadDetail = {
  key: string; kind: 'lead' | 'meta'; id: string; title: string; category: 'lead' | 'follow_up';
  day: string | null; time: string | null; late: boolean;
  customer: { name: string; phone: string }; about: string; from: string;
  holder: { id: string | null; name: string; mine: boolean } | null;
  lateReasonNeeded: boolean; history: HistoryLine[]; can: { work: boolean };
};
export type LeadPick = {
  kind: 'lead' | 'meta'; id: string; name: string; about: string; from: string;
  holder: { id: string | null; name: string; mine: boolean } | null; canPlan: boolean;
};
export type EventWrite = {
  success: boolean; message?: string; event?: EventDetail | LeadDetail; movedToOfficeHours?: boolean;
  outcome: 'saved' | 'duplicate' | 'planned' | 'unchanged' | 'changed' | 'deleted';
};

/**
 * Literal colours, not theme ramps: the dark theme re-maps those, and a chip carries its
 * own background and text, so it reads the same on both. `ink` on `soft` is 4.5:1 or better.
 */
export const COLOURS: Record<Colour, { main: string; soft: string; ink: string; name: string }> = {
  green: { main: '#0a6b3b', soft: '#e2f3e9', ink: '#075030', name: 'Green' },
  orange: { main: '#b45309', soft: '#fdeeda', ink: '#8a3c05', name: 'Orange' },
  blue: { main: '#1f55b0', soft: '#e6eefb', ink: '#1a4690', name: 'Blue' },
  purple: { main: '#6340bd', soft: '#eee8fb', ink: '#50319e', name: 'Purple' },
  teal: { main: '#0b6b7a', soft: '#def2f5', ink: '#085460', name: 'Teal' },
  grey: { main: '#4b5563', soft: '#eceef1', ink: '#374151', name: 'Grey' },
};
export const COLOUR_KEYS = Object.keys(COLOURS) as Colour[];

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
export const colourOf = (i: { category: CalendarCategory; colour?: Colour | null }) => COLOURS[i.colour ?? CATEGORIES[i.category].colour];

export const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: 'No reminder' },
  { value: 0, label: 'At the time' },
  { value: 10, label: '10 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 1440, label: '1 day before' },
];
export const reminderLabel = (min: number | null) => REMINDERS.find((r) => r.value === min)?.label ?? 'No reminder';

export const SOURCE_NAMES: Record<string, string> = {
  events: 'meetings and activities', meta: 'Meta leads', leads: 'website leads', dues: 'pending dues', tasks: 'your tasks',
};
export const namesOf = (sources: string[]) => sources.map((s) => SOURCE_NAMES[s] ?? s).join(', ');

export const whenOf = (i: { time: string | null; endTime?: string | null }) =>
  (i.time ? `${formatDueTime(i.time)}${i.endTime ? ` – ${formatDueTime(i.endTime)}` : ''}` : 'All day');
export const whoOf = (i: Pick<CalendarItem, 'wholeTeam' | 'people'>) =>
  (i.wholeTeam ? 'Whole sales team' : i.people.map((p) => (p.left ? `${p.name} (has left)` : p.name)).join(', ') || 'Nobody');
/** What a screen reader hears for one item. */
export const spokenLabel = (i: CalendarItem) =>
  [CATEGORIES[i.category].one, i.title, whenOf(i), whoOf(i), i.done ? 'done' : i.late ? 'late' : ''].filter(Boolean).join(', ');
