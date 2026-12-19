/**
 * Automatic lead hand-out: the minute sweep the cron runs (services/cronService.js).
 * See assignService.js for the rules.
 */
import { runAutoAssign } from './assignService.js';

export { autoAssignOn } from './assignService.js';

/** One minute's work. Never throws (each step catches and reports its own failures). */
export async function runLeadAutoAssignSweep(now = new Date()) {
  return runAutoAssign(now);
}
