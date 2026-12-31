/** The repeat choices of the event form, and a repeat in words. Pure; the server works out the dates (services/companyCalendar/occurrences.js). */
import { addDays, dayLabel } from '@/lib/monthGrid';
import type { CompanyEvent, Repeat, Rule } from './types';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Monday first, as on the calendar. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const weekdayName = (n: number) => WEEKDAY_NAMES[n];
export const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];
const nthOf = (ymd: string) => Math.ceil(Number(ymd.slice(8)) / 7);
const isLast = (ymd: string) => addDays(ymd, 7).slice(0, 7) !== ymd.slice(0, 7);
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

export const EVERY_MAX = 99;
export const COUNT_MAX = 365;
const rule = (freq: Rule['freq'], over: Partial<Rule> = {}): Rule => ({ freq, every: 1, weekdays: [], by: 'date', count: null, ...over });

export type PresetKey = '' | 'daily' | 'workdays' | 'weekly' | 'fortnightly' | 'monthly' | 'nth' | 'last' | 'yearly' | 'custom';
type Preset = { key: PresetKey; label: string; repeat: Repeat; rule: Rule | null };

/** The rule in words, for an event that starts on `day`. */
export function ruleText(r: Rule, day: string): string {
  const unit = { day: 'day', week: 'week', month: 'month', year: 'year' }[r.freq];
  const every = r.every === 1 ? `Every ${unit}` : `Every ${r.every} ${unit}s`;
  if (r.freq === 'day') return every;
  if (r.freq === 'week') {
    const days = WEEK_ORDER.filter((w) => (r.weekdays.length ? r.weekdays : [weekdayOf(day)]).includes(w));
    return `${every} on ${days.length === 7 ? 'all days' : and(days.map(weekdayName))}`;
  }
  if (r.freq === 'year') return `${every} on ${dayLabel(day).split(' ').slice(1).join(' ')}`;
  return `${every} on the ${r.by === 'last' ? `last ${weekdayName(weekdayOf(day))}` : r.by === 'nth' ? `${NTH[nthOf(day) - 1]} ${weekdayName(weekdayOf(day))}` : ordinal(Number(day.slice(8)))}`;
}

/** What the list offers for this start day. */
export function presetsFor(day: string): Preset[] {
  const w = [weekdayOf(day)];
  const make = (key: PresetKey, repeat: Repeat, r: Rule): Preset => ({ key, label: ruleText(r, day), repeat, rule: r });
  return [
    { key: '', label: 'Does not repeat', repeat: '', rule: null },
    make('daily', 'custom', rule('day')),
    { key: 'workdays', label: 'Every working day (Mon to Sat)', repeat: 'workdays', rule: null },
    make('weekly', 'weekly', rule('week', { weekdays: w })),
    make('fortnightly', 'fortnightly', rule('week', { every: 2, weekdays: w })),
    make('monthly', 'monthly', rule('month')),
    ...(nthOf(day) < 5 ? [make('nth', 'custom', rule('month', { by: 'nth' }))] : []),
    ...(isLast(day) ? [make('last', 'custom', rule('month', { by: 'last' }))] : []),
    make('yearly', 'custom', rule('year')),
    { key: 'custom', label: 'Custom…', repeat: 'custom', rule: null },
  ];
}

const same = (a: Rule, b: Rule, day: string) => ruleText(a, day) === ruleText(b, day);
type Repeating = Pick<CompanyEvent, 'repeat' | 'rule' | 'day' | 'repeatUntil'>;

export type RepeatForm = { key: PresetKey; rule: Rule; ends: 'never' | 'on' | 'after'; until: string; count: number };
/** The form's state for an event, or for a new one. A later start (`day`) counts from there, so a number of times becomes its last date. */
export function repeatForm(day: string, e?: Repeating): RepeatForm {
  const blank: RepeatForm = { key: '', rule: rule('week', { weekdays: [weekdayOf(day)] }), ends: 'never', until: '', count: 10 };
  if (!e?.repeat) return blank;
  const own = e.repeat === 'custom' ? e.rule : null;
  const found = presetsFor(day).find((p) => (own ? p.repeat === 'custom' && !!p.rule && same(p.rule, own, day) : p.repeat === e.repeat));
  const counted = !!own?.count && day === e.day;
  return {
    key: found?.key ?? 'custom',
    rule: own ? { ...own, count: null } : found?.rule ?? blank.rule,
    ends: counted ? 'after' : e.repeatUntil ? 'on' : 'never',
    until: counted ? '' : e.repeatUntil ?? '',
    count: own?.count ?? blank.count,
  };
}
/** What the form sends. */
export function repeatBody(f: RepeatForm, day: string): { repeat: Repeat; rule?: Rule; repeatUntil: string } {
  const preset = presetsFor(day).find((p) => p.key === f.key);
  if (!f.key || !preset) return { repeat: '', repeatUntil: '' };
  const until = f.ends === 'on' ? f.until : '';
  const own = f.key === 'custom' ? f.rule : preset.rule;
  // Working days skip holidays, which a counted rule does not know.
  const count = f.ends === 'after' && f.key !== 'workdays' ? f.count : null;
  if (own && (preset.repeat === 'custom' || count)) return { repeat: 'custom', rule: { ...own, weekdays: own.freq === 'week' ? own.weekdays : [], count }, repeatUntil: until };
  return { repeat: preset.repeat, repeatUntil: until };
}
/** The same choice for another start day: a Tuesday event moved to Wednesday repeats on Wednesdays. */
export function repeatForDay(f: RepeatForm, from: string, to: string): RepeatForm {
  if (!from || !to || from === to) return f;
  const [a, b] = [weekdayOf(from), weekdayOf(to)];
  // "The last Friday" or "the fifth" may not exist for the new day.
  const key = presetsFor(to).some((p) => p.key === f.key) ? f.key : 'monthly';
  return { ...f, key, rule: { ...f.rule, weekdays: [...new Set(f.rule.weekdays.map((w) => (w === a ? b : w)))].sort() } };
}
export function repeatProblem(f: RepeatForm, day: string): string {
  if (!f.key || !day) return '';
  if (f.key === 'custom') {
    if (!Number.isInteger(f.rule.every) || f.rule.every < 1 || f.rule.every > EVERY_MAX) return `Repeat every 1 to ${EVERY_MAX}.`;
    if (f.rule.freq === 'week' && !f.rule.weekdays.includes(weekdayOf(day))) return `The first day is a ${weekdayName(weekdayOf(day))}: tick ${weekdayName(weekdayOf(day))} too, or change the date.`;
  }
  if (f.ends === 'on' && !f.until) return 'Pick the last date it repeats, or choose Never.';
  if (f.ends === 'on' && f.until < day) return 'The repeat ends before the event starts.';
  if (f.ends === 'after' && (!Number.isInteger(f.count) || f.count < 1 || f.count > COUNT_MAX)) return `It can repeat 1 to ${COUNT_MAX} times.`;
  return '';
}

/** "Every 2 weeks on Tuesday, until Fri 30 Jan" */
export function repeatText(e: Repeating): string {
  if (!e.repeat) return '';
  const words = e.repeat === 'custom' && e.rule ? ruleText(e.rule, e.day) : presetsFor(e.day).find((p) => p.repeat === e.repeat)?.label ?? '';
  return [words, e.repeat === 'custom' && e.rule?.count ? `${e.rule.count} times` : e.repeatUntil ? `until ${dayLabel(e.repeatUntil)} ${e.repeatUntil.slice(0, 4)}` : ''].filter(Boolean).join(', ');
}
