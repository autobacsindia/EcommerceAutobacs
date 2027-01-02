/**
 * HR or an admin puts one day's clock-ins right: change a time, take a wrong entry
 * off, add a missing one. One save for the whole day, because the entries depend on
 * each other (a clock-in cannot go while its clock-out stays).
 *
 * What holds:
 *   - nothing is overwritten or deleted. The old entry stays, marked 'rejected' with
 *     who and why; a changed time is a new entry beside it, and the history shows
 *     old → new
 *   - what is left must still be a day that makes sense (dayRules.isValidSequence)
 *   - a reason is required; nobody edits their own day, except an admin
 *   - an entry held for HR is accepted or refused in the review list, not here
 *   - the day is worked out again in the same transaction. In a month payroll has
 *     locked, the payslip does not move: the day is flagged and payroll brings the
 *     difference as arrears (dayService.js)
 *   - two people at once: the second one's entries are no longer there → 409
 */
import mongoose from 'mongoose';
import attendancePunchRepository from '../../../repositories/hr/attendancePunchRepository.js';
import attendanceDayRepository from '../../../repositories/hr/attendanceDayRepository.js';
import { PUNCH_TYPES, BREAK_KINDS } from '../../../config/hr.js';
import { isOwnRecord, OWN_RECORD_MESSAGE } from '../../../middleware/hrAuth.js';
import { recordHrAudit } from '../audit.js';
import { isValidDate } from '../leave/calendar.js';
import { notifyDayCorrected } from '../notify/index.js';
import { fail } from './errors.js';
import { withTx, isDuplicateKey } from './tx.js';
import { isValidSequence } from './dayRules.js';
import { recomputeDay, shapeDay } from './dayService.js';
import {
  istDate, istInstant, DAY_MS, MINUTE_MS, monthOf,
} from './time.js';

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,60}$/;
const MAX_CHANGES = 20;
const CHANGED = 'This day changed meanwhile. Reload and try again.';
const byTime = (a, b) => new Date(a.at) - new Date(b.at);

/** A time on that workday, or in the early hours after it for an overnight shift. */
function timeOn(date, value, now) {
  const at = new Date(value);
  const start = istInstant(date, '00:00');
  if (!value || Number.isNaN(at.getTime())) throw fail('Give a time', 400);
  if (at < start || at >= new Date(start.getTime() + 2 * DAY_MS)) throw fail('That time is not on this day', 400);
  if (at - now > 5 * MINUTE_MS) throw fail('That time has not happened yet', 400);
  return at;
}

/** Client input → { edits: Map(id → at | null), adds: [{ type, at, breakKind }] }. */
export function cleanDayEdit(date, changes, now = new Date()) {
  if (!Array.isArray(changes) || !changes.length || changes.length > MAX_CHANGES) throw fail('Nothing to change', 400);
  const edits = new Map();
  const adds = [];
  for (const c of changes) {
    if (c?.id !== undefined) {
      if (!mongoose.isValidObjectId(c.id) || edits.has(String(c.id))) throw fail('That entry is not valid', 400);
      edits.set(String(c.id), c.remove === true ? null : timeOn(date, c.at, now));
    } else {
      if (!PUNCH_TYPES.includes(c?.type)) throw fail('type must be in, out, break_start or break_end', 400);
      if (c.type === 'break_start' && c.breakKind && !BREAK_KINDS.includes(c.breakKind)) throw fail('breakKind must be lunch, tea or other', 400);
      adds.push({ type: c.type, at: timeOn(date, c.at, now), breakKind: c.type === 'break_start' ? c.breakKind || null : null });
    }
  }
  return { edits, adds };
}

/**
 * PUT /hr/employees/:id/attendance/:date { changes, reason, clientEditId }
 * `clientEditId` is made once per tap, so a retried save never adds an entry twice.
 */
export async function editDay(actor, employee, date, { changes, reason, clientEditId } = {}, req = null) {
  if (isOwnRecord(actor, employee)) throw fail(OWN_RECORD_MESSAGE, 403);
  if (!isValidDate(date)) throw fail('date must look like 2026-12-31', 400);
  const now = new Date();
  if (date > istDate(now)) throw fail('That day has not happened yet', 400);
  const why = String(reason ?? '').trim().slice(0, 400);
  if (why.length < 3) throw fail('Please say why (a reason)', 400);
  if (!CLIENT_ID_RE.test(String(clientEditId ?? ''))) throw fail('clientEditId must be 8–60 letters, digits, - or _', 400);
  const { edits, adds } = cleanDayEdit(date, changes, now);

  const keyOf = (i) => `${clientEditId}-${i}`;
  const noteOf = (at) => `${at ? 'Time changed' : 'Taken off'}: ${why}`;
  /** The answer for a save that already went through (a double tap, a lost reply), else null. */
  const savedBefore = async () => {
    let done = !!(await attendancePunchRepository.findByClientId(employee._id, keyOf(0)));
    if (!done && !adds.length && [...edits.values()].every((at) => !at)) {
      // Entries only taken off leave no new row: look at the ones that went.
      const rows = await Promise.all([...edits.keys()].map((id) => attendancePunchRepository.findById(id)));
      done = rows.every((p) => p?.status === 'rejected' && String(p.employee) === String(employee._id)
        && String(p.reviewedBy) === String(actor._id) && p.reviewNote === noteOf(null));
    }
    return done ? { day: shapeDay(await attendanceDayRepository.find(employee._id, date)), replay: true } : null;
  };
  const earlier = await savedBefore();
  if (earlier) return earlier;

  let result;
  try {
    result = await withTx(async (session) => {
      const existing = await attendanceDayRepository.touch(employee._id, date, monthOf(date), session);
      const before = await attendancePunchRepository.listForDay(employee._id, date, session);
      const byId = new Map(before.map((p) => [String(p._id), p]));
      const log = [];
      const fresh = [];
      const base = {
        employee: employee._id, user: employee.user || null, date, receivedAt: now, source: 'hr_manual', status: 'accepted', reviewNote: why, createdBy: actor._id,
      };
      for (const [id, at] of edits) {
        const p = byId.get(id);
        if (!p) throw fail(CHANGED, 409);
        if (p.status !== 'accepted') throw fail('One of these is waiting for a check. Accept or refuse it first.', 409);
        if (at && +at === +new Date(p.at)) continue; // opened and left as it was
        const row = await attendancePunchRepository.decide(id, 'accepted', {
          status: 'rejected', reviewedBy: actor._id, reviewedAt: now, reviewNote: noteOf(at),
        }, session);
        if (!row) throw fail(CHANGED, 409);
        byId.delete(id);
        log.push({ field: p.type, from: new Date(p.at).toISOString(), to: at ? at.toISOString() : null });
        if (at) fresh.push({ ...base, type: p.type, at, breakKind: p.breakKind || null, site: p.site || null });
      }
      for (const a of adds) {
        fresh.push({ ...base, ...a });
        log.push({ field: a.type, from: null, to: a.at.toISOString() });
      }
      if (!log.length) throw fail('Nothing to change', 400);
      const planned = [...byId.values(), ...fresh].sort(byTime);
      if (!isValidSequence(planned)) {
        throw fail('These times do not fit together. A day goes: clock in, break, back from break, clock out.', 409);
      }
      const made = [];
      for (const [i, doc] of fresh.entries()) made.push(await attendancePunchRepository.create({ ...doc, clientPunchId: keyOf(i) }, session));
      const day = await recomputeDay(employee, date, {
        session, now, existing, punches: [...byId.values(), ...made].sort(byTime),
      });
      await recordHrAudit({
        action: 'attendance.day_corrected', entity: 'AttendanceDay', entityId: day._id, subject: employee._id, actor, req, session, reason: why, changes: log,
      });
      return { day: shapeDay(day), replay: false };
    });
  } catch (err) {
    if (err?.statusCode === 409 || isDuplicateKey(err)) {
      const saved = await savedBefore();
      if (saved) return saved;
    }
    throw err;
  }
  // After the commit, and never throws: the correction stands either way.
  if (String(employee.user) !== String(actor._id)) await notifyDayCorrected({ employeeId: employee._id, date, editId: clientEditId });
  return result;
}
