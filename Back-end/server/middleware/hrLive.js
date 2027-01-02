/**
 * HR and admins can work on the same records at the same time. After any HR
 * change is saved, their open panels are told to read their lists again
 * (services/liveWork.js: a "refetch" nudge over the panel's existing live
 * stream, carrying no data).
 *
 * One place for every /hr route: it listens for the finished response, so it
 * runs after the commit and only for a change that was accepted. Best effort:
 * a lost nudge is a delay, never a wrong answer. Conflicts are decided by each
 * write's own version check, not by this.
 */
import userRepository from '../repositories/userRepository.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { publishWork } from '../services/liveWork.js';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
// A person's own phone bookkeeping: nothing on an HR screen depends on it.
const PRIVATE = /^\/me\/(push-token|notifications|face\/challenge)(\/|$)/;

export const changesHrLists = (method, path, status) => !READS.has(method)
  && status >= 200 && status < 300 && !PRIVATE.test(path);

/**
 * Who HR and the admins are, read at most once a minute: every clock-in lands here, and the
 * whole company clocks in together. Someone added or removed waits up to a minute; the nudge
 * carries no data and every read checks access again, so that is safe.
 */
const PEOPLE_MS = 60_000;
let people = null; // { at, ids: Promise }
export const forgetHrPeople = () => { people = null; };

function hrPeople() {
  if (!people || Date.now() - people.at >= PEOPLE_MS) {
    const mine = {
      at: Date.now(),
      ids: Promise.all([userRepository.findActiveStaff(STAFF_TEAMS.HR), userRepository.findAdmins()])
        .then(([hr, admins]) => [...hr, ...admins].map((u) => String(u._id))),
    };
    people = mine;
    mine.ids.catch(() => { if (people === mine) people = null; }); // a failed read is tried again next time
  }
  return people.ids;
}

export async function tellHrPanels() {
  try {
    publishWork(await hrPeople(), 'hr');
  } catch (err) {
    console.error(`[hr-live] could not tell the HR panels: ${err?.message}`);
  }
}

export function announceHrChange(req, res, next) {
  const { method, path } = req;
  if (!READS.has(method)) {
    res.once('finish', () => { if (changesHrLists(method, path, res.statusCode)) void tellHrPanels(); });
  }
  next();
}
