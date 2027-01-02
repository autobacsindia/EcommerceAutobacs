/**
 * The same attendance setting for several people in one go: shift (from a day), work
 * sites, may clock in anywhere, attendance by hand. Each person is saved on their own,
 * with their own line in the history, so one refusal never undoes the others; the
 * answer names who was not changed and why.
 */
import mongoose from 'mongoose';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { updateEmployee } from '../employeeService.js';
import { fail } from './errors.js';

const MAX_PEOPLE = 100;
const ALLOWED = ['shift', 'shiftFrom', 'workSites', 'anywhereAllowed', 'manualAttendance'];

export async function setupMany(actor, { employeeIds, set, reason = '' } = {}, req = null) {
  const ids = Array.isArray(employeeIds) ? [...new Set(employeeIds.map(String))] : [];
  if (!ids.length || ids.length > MAX_PEOPLE || !ids.every((id) => mongoose.isValidObjectId(id))) {
    throw fail(`Choose between 1 and ${MAX_PEOPLE} people`, 400);
  }
  const input = Object.fromEntries(ALLOWED.filter((k) => set?.[k] !== undefined).map((k) => [k, set[k]]));
  if (!Object.keys(input).some((k) => k !== 'shiftFrom')) throw fail('Nothing to change', 400);

  const people = new Map((await employeeRepository.list(
    { _id: { $in: ids } }, { select: 'name rev', sort: { _id: 1 }, limit: ids.length },
  )).map((e) => [String(e._id), e]));
  const saved = [];
  const failed = [];
  for (const id of ids) {
    const person = people.get(id);
    try {
      if (!person) throw fail('Employee not found', 404);
      await updateEmployee(actor, id, input, { rev: person.rev || 0, reason, req });
      saved.push(id);
    } catch (err) {
      if (!err?.expose) throw err; // ours to fix, not theirs to read
      failed.push({ id, name: person?.name || '', message: err.message });
    }
  }
  return { saved, failed };
}
