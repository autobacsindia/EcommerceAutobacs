/** How an event repeats: the choices of the form and the words. The same as the website (companyCalendar/recurrence.ts). Pure. */
import { addDays, formatDay } from '../lib/dates';
import type { CompanyEvent, Repeat } from './model';

/** A repeat of its own: weekdays 0 = Sunday; `by` is for months: the date, the 2nd Monday, the last Monday. */
export type Rule = { freq: 'day' | 'week' | 'month' | 'year'; every: number; weekdays: number[]; by: 'date' | 'nth' | 'last'; count: number | null };
/** What the form holds. 'custom' = the rule the event already has, made on the website. */
export type RepeatKey = Repeat | 'daily' | 'nth' | 'last' | 'yearly';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const nthOf = (ymd: string) => Math.ceil(Number(ymd.slice(8)) / 7);
const isLast = (ymd: string) => addDays(ymd, 7).slice(0, 7) !== ymd.slice(0, 7);
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
const and = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

/** The rule in words, for an event that starts on `day`. */
export function ruleText(r: Rule, day: string): string {
  const every = r.every === 1 ? `Every ${r.freq}` : `Every ${r.every} ${r.freq}s`;
  if (r.freq === 'day') return every;
  if (r.freq === 'week') {
    const days = WEEK_ORDER.filter((w) => (r.weekdays.length ? r.weekdays : [weekday(day)]).includes(w));
    return `${every} on ${days.length === 7 ? 'all days' : and(days.map((w) => DAYS[w]))}`;
  }
  if (r.freq === 'year') return `${every} on ${formatDay(day).split(' ').slice(1).join(' ')}`;
  return `${every} on the ${r.by === 'last' ? `last ${DAYS[weekday(day)]}` : r.by === 'nth' ? `${NTH[nthOf(day) - 1]} ${DAYS[weekday(day)]}` : ordinal(Number(day.slice(8)))}`;
}

const rule = (freq: Rule['freq'], over: Partial<Rule> = {}): Rule => ({ freq, every: 1, weekdays: [], by: 'date', count: null, ...over });
const RULES = { daily: rule('day'), nth: rule('month', { by: 'nth' }), last: rule('month', { by: 'last' }), yearly: rule('year') };
const isOwn = (k: RepeatKey): k is keyof typeof RULES => k in RULES;
const PLAIN: Record<'weekly' | 'fortnightly' | 'monthly', Rule> = { weekly: rule('week'), fortnightly: rule('week', { every: 2 }), monthly: rule('month') };

type Repeating = Pick<CompanyEvent, 'repeat' | 'rule' | 'day' | 'repeatUntil'>;
export function repeatText(e: Repeating): string {
  if (!e.repeat) return '';
  const words = e.repeat === 'workdays' ? 'Every working day (Mon to Sat)' : e.repeat === 'custom' ? (e.rule ? ruleText(e.rule, e.day) : 'By its own rule') : ruleText(PLAIN[e.repeat], e.day);
  return [words, e.repeat === 'custom' && e.rule?.count ? `${e.rule.count} times` : e.repeatUntil ? `until ${formatDay(e.repeatUntil)}` : ''].filter(Boolean).join(', ');
}

/** The choices for this start day; the event's own rule is one of them when no other choice says the same. */
export function repeatChoices(day: string, e?: Repeating): { value: RepeatKey; label: string }[] {
  if (!day) return [{ value: '', label: 'Does not repeat' }];
  return [
    { value: '', label: 'Does not repeat' },
    { value: 'daily', label: 'Every day' },
    { value: 'workdays', label: 'Every working day (Mon to Sat)' },
    { value: 'weekly', label: ruleText(PLAIN.weekly, day) },
    { value: 'fortnightly', label: ruleText(PLAIN.fortnightly, day) },
    { value: 'monthly', label: ruleText(PLAIN.monthly, day) },
    ...(nthOf(day) < 5 ? [{ value: 'nth' as const, label: ruleText(RULES.nth, day) }] : []),
    ...(isLast(day) ? [{ value: 'last' as const, label: ruleText(RULES.last, day) }] : []),
    { value: 'yearly', label: ruleText(RULES.yearly, day) },
    ...(e && repeatKeyOf(e, e.day) === 'custom' ? [{ value: 'custom' as const, label: `As it is now: ${repeatText({ ...e, repeatUntil: null })}` }] : []),
  ];
}
export function repeatKeyOf(e: Pick<CompanyEvent, 'repeat' | 'rule'>, day: string): RepeatKey {
  if (e.repeat !== 'custom' || !e.rule || e.rule.count) return e.repeat;
  const now = ruleText(e.rule, day);
  return (Object.keys(RULES) as (keyof typeof RULES)[]).find((k) => ruleText(RULES[k], day) === now) ?? 'custom';
}
/** "The last Friday" may not exist for another day. */
export const repeatForDay = (k: RepeatKey, day: string): RepeatKey => ((k === 'last' && !isLast(day)) || (k === 'nth' && nthOf(day) > 4) ? 'monthly' : k);
/** 'custom' goes without a rule: the server keeps the one it has, moved along with the day. */
export const repeatSent = (k: RepeatKey): { repeat: Repeat; rule?: Rule } => (isOwn(k) ? { repeat: 'custom', rule: RULES[k] } : { repeat: k });
