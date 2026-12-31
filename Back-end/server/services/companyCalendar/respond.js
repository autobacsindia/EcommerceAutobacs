/**
 * POST /events/:id/reply { answer: 'yes'|'no'|'maybe'|'', onDay?, note? }. For a repeating event
 * without `onDay`: every date. '' takes the answer back. Answering changes nothing about the
 * event, so it does not raise `rev` and never collides with someone editing it.
 */
import repo from '../../repositories/companyEventRepository.js';
import { ANSWERS, NOTICE_WAIT_MIN, REPLIES_KEPT_DAYS, REPLY_NOTE_MAX } from '../../config/companyCalendar.js';
import { oneLine, oneOf } from '../salesCalendar/text.js';
import { addDays, readDay, todayIST } from '../salesCalendar/when.js';
import { fail } from './access.js';
import { loadVisible, shapeFull } from './events.js';
import { dateOf, isAsked, whenKey } from './replies.js';

export async function replyToEvent(actor, id, body = {}, now = new Date()) {
  const answer = oneOf(body.answer, ['', ...ANSWERS], 'Pick yes, no or maybe.');
  const note = oneLine(body.note, REPLY_NOTE_MAX, 'The note');
  const e = await loadVisible(actor, id);
  if (e.status === 'cancelled') throw fail('This event was cancelled.', 409);
  if (!isAsked(actor, e)) throw fail('You are not asked to answer this one.', 403);
  const today = todayIST(now);
  const onDay = e.repeat && body.onDay !== undefined ? readDay(body.onDay, 'Pick which date.') : '';
  const date = onDay ? dateOf(e, onDay) : null;
  if (onDay && !date) throw fail('This date is no longer on the calendar.', 404);
  if ((onDay ? date.day : e.lastDay) < today) throw fail('This is already over.');
  const saved = await repo.reply(e._id, { user: actor._id, name: actor.name || '', onDay, answer, note: answer ? note : '', at: now, when: whenKey(e, onDay) }, {
    forgetBefore: addDays(today, -REPLIES_KEPT_DAYS),
    notice: answer === 'no' ? { _id: `replies:${e._id}`, event: e._id, sendAt: new Date(now.getTime() + NOTICE_WAIT_MIN * 60_000), by: actor._id, byName: actor.name || '', item: { at: now, user: actor._id, onDay } } : null,
  });
  if (!saved) throw fail('This event was cancelled.', 409);
  return shapeFull(saved, actor);
}
