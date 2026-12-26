/** Shapes of /staff/company-calendar (Back-end/server/services/companyCalendar), and how each type looks. */
import { Building2, CalendarHeart, CheckSquare, Flag, Megaphone, TrendingUp, Users, type LucideIcon } from 'lucide-react';
import type { CalendarItem } from '@/components/staff/calendar/types';
import { formatDueTime } from '@/components/tasks/types';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';

export type CompanyKind = 'meeting' | 'event' | 'deadline' | 'announcement' | 'hr_event';
export type Repeat = '' | 'workdays' | 'weekly' | 'fortnightly' | 'monthly';
export type AudienceMode = 'all' | 'teams' | 'people';
export type Person = { id: string; name: string };
export type Audience = { mode: AudienceMode; teams: string[]; label: string };

/** One date of a company event. `onDay` names it in its series, also after it was moved. */
export type CompanyOccurrence = {
  key: string; kind: 'company'; id: string; title: string; category: CompanyKind; repeat: Repeat; rev: number; mine: boolean;
  audience: Audience; can: { edit: boolean };
  onDay: string; day: string; endDay: string; time: string | null; endTime: string | null; moved: boolean;
};
/** A sales-calendar item or the viewer's own task, exactly as the sales calendar sends it. */
export type SalesItem = CalendarItem & { endDay: string };
export type FeedItem = CompanyOccurrence | SalesItem;

export type CompanyFeed = {
  from: string; to: string; today: string; items: FeedItem[]; missing: string[]; capped: string[];
  you: { id: string; name: string; team: string; role: 'admin' | 'hr' | 'head' | 'employee'; canAdd: CompanyKind[]; sales: boolean };
};
export type CompanyEvent = {
  kind: 'company'; id: string; title: string; category: CompanyKind; kindLabel: string; description: string; repeat: Repeat; repeatUntil: string | null;
  day: string; endDay: string; time: string | null; endTime: string | null;
  exceptions: { day: string; cancelled: boolean; toDay: string | null; time: string | null; endTime: string | null }[];
  audience: Audience & { people: Person[] }; reminderMin: number | null; rev: number; can: { edit: boolean };
  cancelled: boolean; cancelNote: string; createdByName: string; updatedByName: string; updatedAt: string;
};
export type PickList = { teams: { key: string; label: string }[]; people: (Person & { team: string })[] };
export type EventWrite = { success: boolean; message?: string; outcome: 'saved' | 'duplicate' | 'unchanged' | 'changed'; event: CompanyEvent };
export type Change = {
  rev: number; at: string; who: string; note: string;
  action: 'created' | 'edited' | 'date_changed' | 'date_cancelled' | 'ended' | 'cancelled';
  changes: { field: string; from: unknown; to: unknown }[];
};

/** What the ticks on the left show and hide. */
export type Layer = CompanyKind | 'sales' | 'task';
type Look = { label: string; one: string; main: string; soft: string; ink: string; icon: LucideIcon };
/** Literal colours: a chip carries its own background, so it reads the same in the dark theme. `ink` on `soft` is 4.5:1 or better. */
export const LAYERS: Record<Layer, Look> = {
  meeting: { label: 'Meetings', one: 'Meeting', main: '#6340bd', soft: '#eee8fb', ink: '#50319e', icon: Users },
  event: { label: 'Company events', one: 'Event', main: '#1f55b0', soft: '#e6eefb', ink: '#1a4690', icon: Building2 },
  deadline: { label: 'Deadlines', one: 'Deadline', main: '#be185d', soft: '#fce7f1', ink: '#9d174d', icon: Flag },
  announcement: { label: 'Announcements', one: 'Announcement', main: '#7c4a1e', soft: '#f5ebe0', ink: '#653a14', icon: Megaphone },
  hr_event: { label: 'HR events', one: 'HR event', main: '#86198f', soft: '#fae8ff', ink: '#701a75', icon: CalendarHeart },
  sales: { label: 'Sales calendar', one: 'Sales', main: '#4d7c0f', soft: '#eef6dc', ink: '#3f6212', icon: TrendingUp },
  task: { label: 'My tasks', one: 'My task', main: '#4b5563', soft: '#eceef1', ink: '#374151', icon: CheckSquare },
};
export const LAYER_KEYS = Object.keys(LAYERS) as Layer[];
export const layerOf = (i: FeedItem): Layer => (i.kind === 'company' ? i.category : i.kind === 'task' ? 'task' : 'sales');
export const lookOf = (i: FeedItem) => LAYERS[layerOf(i)];

export const KIND_HINTS: Partial<Record<CompanyKind, string>> = {
  hr_event: 'For example an induction or a policy talk. People on it do not see who else was invited.',
  deadline: 'Shows on the day. It is not a task, so nobody is marked late.',
};
export const REPEATS: { value: Repeat; label: string }[] = [
  { value: '', label: 'Does not repeat' },
  { value: 'workdays', label: 'Every working day (Mon to Sat)' },
  { value: 'weekly', label: 'Every week' },
  { value: 'fortnightly', label: 'Every two weeks' },
  { value: 'monthly', label: 'Every month' },
];
export const repeatLabel = (r: Repeat) => REPEATS.find((x) => x.value === r)?.label ?? '';

const SOURCES: Record<string, string> = {
  company: 'meetings and company events', sales: 'the sales calendar', tasks: 'your tasks', events: 'sales meetings', meta: 'Meta leads', leads: 'website leads', dues: 'pending dues',
};
export const sourcesText = (keys: string[]) => keys.map((k) => SOURCES[k] ?? k).join(', ');

type Timed = { day: string; endDay: string; time: string | null; endTime: string | null };
export const timeText = (i: Timed) => (!i.time ? 'All day' : i.endDay !== i.day ? `From ${formatDueTime(i.time)}` : `${formatDueTime(i.time)}${i.endTime ? ` – ${formatDueTime(i.endTime)}` : ''}`);
export function whenText(i: Timed): string {
  if (i.day === i.endDay) return `${longDayLabel(i.day)}, ${i.time ? timeText(i) : 'all day'}`;
  const at = (day: string, time: string | null) => `${dayLabel(day)}${time ? ` ${formatDueTime(time)}` : ''}`;
  return `${at(i.day, i.time)} to ${at(i.endDay, i.endTime)}`;
}
export const spoken = (i: FeedItem) => [lookOf(i).one, i.title, timeText(i), i.kind === 'company' ? i.audience.label : ''].filter(Boolean).join(', ');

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
