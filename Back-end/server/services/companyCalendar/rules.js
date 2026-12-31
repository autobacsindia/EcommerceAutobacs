/** Reading the repeat rule and the reminders of the calendar form. Pure. */
import { COMPANY_REMINDERS, REMINDERS_MAX, RULE_COUNT_MAX, RULE_EVERY_MAX, RULE_FREQS, RULE_MONTH_BY } from '../../config/companyCalendar.js';
import { oneOf } from '../salesCalendar/text.js';
import { fail } from './access.js';
import { dayOfCount, weekday } from './occurrences.js';

const whole = (raw, max, message) => {
  if (!Number.isInteger(raw) || raw < 1 || raw > max) throw fail(message);
  return raw;
};

/** { freq, every, weekdays, by, count } for an event that starts on `day`. */
export function readRule(raw, day) {
  if (!raw || typeof raw !== 'object') throw fail('Pick how often it repeats.');
  const freq = oneOf(raw.freq, RULE_FREQS, 'Pick how often it repeats.');
  const every = whole(raw.every ?? 1, RULE_EVERY_MAX, `Repeat every 1 to ${RULE_EVERY_MAX}.`);
  let weekdays = [];
  if (freq === 'week') {
    weekdays = [...new Set(Array.isArray(raw.weekdays) && raw.weekdays.length ? raw.weekdays : [weekday(day)])].sort();
    if (!weekdays.every((w) => Number.isInteger(w) && w >= 0 && w <= 6)) throw fail('Pick the weekdays it repeats on.');
  }
  const by = freq === 'month' ? oneOf(raw.by || 'date', RULE_MONTH_BY, 'Pick how the month repeats.') : 'date';
  const count = raw.count == null ? null : whole(raw.count, RULE_COUNT_MAX, `It can repeat at most ${RULE_COUNT_MAX} times.`);
  return { freq, every, weekdays, by, count };
}

/** The rule when the whole series is moved to another day: a Tuesday in it becomes the new weekday. */
export function ruleAfterMove(rule, from, to) {
  if (rule.freq !== 'week') return rule;
  const [a, b] = [weekday(from), weekday(to)];
  return { ...rule, weekdays: [...new Set((rule.weekdays || []).map((w) => (w === a ? b : w)))].sort() };
}

/** The last day: worked out when the person chose a number of times. */
export function untilOf(e) {
  if (e.repeat !== 'custom' || !e.rule?.count) return e.repeatUntil || '';
  const until = dayOfCount(e, e.rule.count);
  if (!until) throw fail('That many repeats would run too far ahead. Pick fewer.');
  return until;
}

/**
 * { reminderMin, reminders } from the form, or null when it sent neither. An app that knows only
 * one reminder sends back the first: unchanged, the others stay.
 */
export function readReminders(body, current = null) {
  let list = body.reminders;
  if (list === undefined) {
    if (body.reminderMin === undefined || (current && body.reminderMin === (current.reminderMin ?? null))) return null;
    list = body.reminderMin === null || body.reminderMin === '' ? [] : [body.reminderMin];
  }
  if (!Array.isArray(list) || !list.every((m) => COMPANY_REMINDERS.includes(m))) throw fail('Pick one of the reminder choices.');
  const reminders = [...new Set(list)].sort((a, b) => a - b);
  if (reminders.length > REMINDERS_MAX) throw fail(`Pick at most ${REMINDERS_MAX} reminders.`);
  return { reminderMin: reminders[0] ?? null, reminders };
}
