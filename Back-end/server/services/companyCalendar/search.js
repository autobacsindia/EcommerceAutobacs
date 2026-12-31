/**
 * GET /staff/company-calendar/search?q=: events whose title, details or place has every word, and
 * holidays by name. Only what the person may see on the calendar anyway: the same scope as the
 * feed, in the query itself. Leave and home days are left out, so nobody can look up a colleague's.
 */
import repo from '../../repositories/companyEventRepository.js';
import { SEARCH_AHEAD_DAYS, SEARCH_BACK_DAYS, SEARCH_MAX, SEARCH_WORDS_MAX } from '../../config/companyCalendar.js';
import { escapeRegex } from '../../utils/listQuery.js';
import { addDays, todayIST } from '../salesCalendar/when.js';
import { byWhen } from '../salesCalendar/feed.js';
import { oneLine } from '../salesCalendar/text.js';
import { assertStaff, fail, scopeQuery } from './access.js';
import { shapeOccurrence } from './events.js';
import { holidayItems } from './hrFacts.js';
import { occurrences } from './occurrences.js';

const FIELDS = ['title', 'description', 'location', 'exceptions.title', 'exceptions.description', 'exceptions.location'];
const OWN = ['title', 'description', 'location'];
const hasAll = (words, texts) => { const all = texts.join('\n').toLowerCase(); return words.every((w) => all.includes(w)); };

/** The next date that matches, or the latest one that did. A repeating event is one line, not hundreds. */
function bestDate(e, words, today, from, to) {
  const fits = (o) => hasAll(words, OWN.map((f) => o[f] ?? e[f] ?? ''));
  return occurrences(e, today, to).find(fits) ?? occurrences(e, from, addDays(today, -1)).filter(fits).pop();
}

export async function searchCalendar(actor, raw) {
  assertStaff(actor);
  const q = oneLine(raw, 80, 'The search');
  if (q.length < 2) throw fail('Type at least 2 letters.');
  const words = [...new Set(q.toLowerCase().split(' '))].slice(0, SEARCH_WORDS_MAX);
  const today = todayIST();
  const [from, to] = [addDays(today, -SEARCH_BACK_DAYS), addDays(today, SEARCH_AHEAD_DAYS)];
  const text = words.map((w) => ({ $or: FIELDS.map((f) => ({ [f]: { $regex: escapeRegex(w), $options: 'i' } })) }));
  const [rows, holidays] = await Promise.all([
    repo.search(from, to, { $and: [scopeQuery(actor), ...text] }, SEARCH_MAX + 1),
    holidayItems(actor, { from, to }),
  ]);
  const items = rows.slice(0, SEARCH_MAX).flatMap((e) => {
    const o = bestDate(e, words, today, from, to);
    return o ? [shapeOccurrence(e, o, actor)] : [];
  });
  items.push(...holidays.filter((h) => h.category === 'holiday' && hasAll(words, [h.title])));
  return { today, items: items.sort(byWhen), more: rows.length > SEARCH_MAX };
}
