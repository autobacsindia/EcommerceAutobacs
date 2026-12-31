/**
 * "Yes, no, maybe" to an event. Kept on the event, one per person for all its dates (`onDay` '')
 * and one for each date they answered on its own. `when` is the time they answered for: once the
 * event moves, the answer no longer counts and they are asked again. Pure.
 */
import { REPLY_KINDS } from '../../config/companyCalendar.js';
import { idOf, isInvited, same } from './access.js';
import { isRuleDay } from './occurrences.js';

const ruleKey = (e) => (e.repeat === 'custom' && e.rule ? JSON.stringify([e.rule.freq, e.rule.every, [...(e.rule.weekdays || [])], e.rule.by || 'date']) : '');
const seriesKey = (e) => [e.day, e.endDay, e.startTime, e.endTime, e.repeat, ruleKey(e)].join('|');
const dateKey = (o) => [o.day, o.startTime || '', o.endTime || ''].join('|');

/** One date as it stands, or null when it is not on the calendar. */
export function dateOf(e, onDay) {
  if (!e.repeat || !isRuleDay(e, onDay)) return null;
  const x = (e.exceptions || []).find((y) => y.day === onDay);
  if (x) return x.cancelled ? null : { day: x.toDay, startTime: x.startTime, endTime: x.endTime };
  return { day: onDay, startTime: e.startTime, endTime: e.endTime };
}
/** What a new answer is for. */
export const whenKey = (e, onDay = '') => (onDay ? dateKey(dateOf(e, onDay)) : seriesKey(e));

const counts = (e, r) => {
  if (!r.onDay) return r.when === seriesKey(e);
  const o = dateOf(e, r.onDay);
  return !!o && r.when === dateKey(o);
};
/** The answers that still count, of people who are still on it. */
export const repliesOf = (e) => (e.replies || []).filter((r) => counts(e, r) && (e.audience.mode !== 'people' || e.audience.people.some((p) => same(p.user, r.user))));

/** One person's answer for one date (`o` from occurrences.js): their own for that date, else the one for all dates. */
export function replyFor(e, o, userId) {
  const mine = (e.replies || []).filter((r) => same(r.user, userId));
  if (!mine.length) return '';
  const own = mine.find((r) => r.onDay === o.onDay && e.repeat && r.when === dateKey(o));
  if (own) return own.answer;
  return (!o.moved && mine.find((r) => !r.onDay && r.when === seriesKey(e))?.answer) || '';
}

/** Is this person asked for an answer? Whoever made it is coming. */
export const isAsked = (u, e) => REPLY_KINDS.includes(e.kind) && e.status !== 'cancelled' && !same(e.createdBy, u._id) && isInvited(u, e);

/** For the new series that starts at a later date (events.js changeFollowing): answers stay when its times do. */
export function carryReplies(e, rest, next) {
  if (seriesKey({ ...rest }) !== seriesKey(next)) return [];
  return repliesOf(e).filter((r) => !r.onDay || r.onDay >= next.day).map((r) => (r.onDay ? r : { ...r, when: seriesKey(next) }));
}

export const shapeReplies = (e, seesNote) => repliesOf(e).map((r) => ({ id: idOf(r.user), name: r.name || 'Someone', answer: r.answer, onDay: r.onDay || null, ...(seesNote(r) && r.note ? { note: r.note } : {}) }));
