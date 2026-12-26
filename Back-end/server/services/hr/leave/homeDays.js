/**
 * A home day for many people at once (HR: "everyone works from home on Friday"). Each person
 * gets their own ordinary request through applyOnDuty, with all its checks, so one person's
 * clash with leave does not stop the others. Each is keyed by the form's batchId + the person:
 * sending the same form again adds nobody twice and finishes what a dropped connection left.
 */
import crypto from 'node:crypto';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { applyOnDuty, validateOnDuty } from './onDuty.js';
import { fail, isId } from './common.js';

export const HOME_DAYS_MAX_PEOPLE = 200;
const keyFor = (batchId, employeeId) => crypto.createHash('sha256').update(`${batchId}:${employeeId}`).digest('hex').slice(0, 40);

export async function homeDaysForMany(actor, input = {}, req = null) {
  const { batchId, employeeIds } = input;
  if (typeof batchId !== 'string' || !/^[\w-]{8,64}$/.test(batchId)) throw fail('Please reload and try again.', 400);
  if (!Array.isArray(employeeIds) || !employeeIds.length || !employeeIds.every(isId)) throw fail('Pick at least one person', 400);
  const ids = [...new Set(employeeIds.map(String))];
  if (ids.length > HOME_DAYS_MAX_PEOPLE) throw fail(`Pick at most ${HOME_DAYS_MAX_PEOPLE} people`, 400);
  const day = { kind: 'work_from_home', from: input.from, to: input.to, session: 'full', reason: input.reason };
  validateOnDuty({ ...day, clientRequestId: batchId }); // a bad date is one answer, not one per person

  const people = new Map((await employeeRepository.list({ _id: { $in: ids } }, { sort: { name: 1, _id: 1 }, limit: ids.length })).map((e) => [String(e._id), e]));
  const out = { added: [], waiting: [], skipped: [] };
  for (const id of ids) {
    const e = people.get(id);
    if (!e) { out.skipped.push({ id, name: 'Someone', why: 'No longer on the staff list' }); continue; }
    try {
      const { request } = await applyOnDuty(actor, e, { ...day, clientRequestId: keyFor(batchId, id) }, { onBehalf: true, req });
      // HR's own home day still needs another HR person.
      (request.status === 'approved' ? out.added : request.status === 'cancelled' ? out.skipped : out.waiting).push({ id, name: e.name, ...(request.status === 'cancelled' ? { why: 'This was added before and then cancelled' } : {}) });
    } catch (err) {
      if (!err?.statusCode || err.statusCode >= 500) {
        console.error(`[hr] home day for ${id} failed:`, err?.message);
        out.skipped.push({ id, name: e.name, why: 'Could not be saved. Press Save again to retry.' });
      } else out.skipped.push({ id, name: e.name, why: err.message });
    }
  }
  return out;
}
