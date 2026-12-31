/**
 * The calls report for the GTM head and the admin: how many customers rang, how many
 * were answered, who answered, and whether missed ones were called back in time.
 *
 * Counted from the call log (models/PhoneCall.js) by when the call started. Calls from
 * our own phones are left out. Call backs are what the salespeople reported: they ring
 * from their own phones, which no phone company tells us about.
 */
import AppError from '../../utils/AppError.js';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import { MAX_REPORT_DAYS, maySeeTeamActivity } from '../salesActivityService.js';
import { formatIsoDateIST } from '../../utils/datetime.js';

const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** 'YYYY-MM-DD' (India) → the moment that day starts, or null. */
function dayStart(day) {
  if (!DAY_RE.test(day)) return null;
  const d = new Date(`${day}T00:00:00+05:30`);
  return Number.isNaN(d.getTime()) || formatIsoDateIST(d) !== day ? null : d;
}

export async function callReport(user, { from, to } = {}, { now = new Date() } = {}) {
  if (!maySeeTeamActivity(user)) throw fail('Only the admin and the GTM head can see everyone\'s numbers.', 403);
  const toDay = to || formatIsoDateIST(now);
  const fromDay = from || toDay;
  const start = dayStart(String(fromDay)); const last = dayStart(String(toDay));
  if (!start || !last) throw fail('Pick valid dates.', 400);
  if (start > last) throw fail('The start date is after the end date.', 400);
  if ((last - start) / DAY_MS + 1 > MAX_REPORT_DAYS) throw fail(`Pick at most ${MAX_REPORT_DAYS} days.`, 400);

  const r = await phoneCalls.report(start, new Date(last.getTime() + DAY_MS), now);
  const people = new Map();
  const person = (id, name) => {
    const key = idOf(id);
    if (!people.has(key)) people.set(key, { id: key || null, name: name || 'Not identified', answered: 0, talkSec: 0, calledBack: 0, noAnswer: 0 });
    return people.get(key);
  };
  for (const x of r.answered) Object.assign(person(x._id, x.name), { answered: x.calls, talkSec: x.talkSec });
  for (const x of r.calledBack) person(x._id, x.name).calledBack = x.calls;
  for (const x of r.noAnswer) person(x._id, x.name).noAnswer = x.calls;

  const t = r.totals || {};
  const answered = r.answered.reduce((n, x) => n + x.calls, 0);
  const missed = t.missed || 0;
  return {
    from: fromDay, to: toDay,
    totals: {
      calls: answered + missed, answered, missed,
      answeredPercent: answered + missed ? Math.round((answered / (answered + missed)) * 100) : null,
      stillWaiting: t.waiting || 0, calledBackInTime: t.inTime || 0, calledBackLate: t.late || 0,
    },
    missedByHour: r.missedByHour.map((h) => ({ hour: h._id, calls: h.calls })),
    people: [...people.values()].sort((a, b) => b.answered - a.answered || a.name.localeCompare(b.name)),
  };
}
