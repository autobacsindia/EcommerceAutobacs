/**
 * The installer journey, from "installer required" to "vehicle delivered" (owner,
 * 2026-12-30). Pure: no I/O, no clock of its own. The service loads and saves; what a
 * record MEANS, and what may happen to it next, is decided here and nowhere else.
 *
 * Each team has its own track, so nobody waits for a colleague they do not depend on:
 *   Operations   the installer → the installer's yes to the date → … → fitted → handed over
 *   GTM          the day the customer can come
 *   Procurement  the product before it leaves, and again at the workshop
 * The ten stages people see are worked out from those tracks, never stored.
 */
import { INSTALLER_STATUS as S } from '../../models/OrderInstallerRequest.js';
import { STAFF_TEAMS as T } from '../../config/staff.js';
import { placeOf } from '../../utils/installerMessage.js';

export const CHECKLIST = Object.freeze([
  { key: 'rightProduct', label: 'It is the right product and quantity', wrong: 'Wrong product or quantity' },
  { key: 'noDamage', label: 'No scratches, dents, cracks or other damage', wrong: 'Damaged' },
  { key: 'nothingMissing', label: 'No parts, screws, wires or papers missing', wrong: 'Something is missing' },
  { key: 'packing', label: 'The packing is closed and in good condition', wrong: 'Packing open or damaged' },
]);

/** Who does each step. An admin may do any of them and is never handed one. */
export const STEP_TEAMS = Object.freeze({
  customer: [T.SALES],
  ask: [T.OPERATIONS],
  agree: [T.OPERATIONS],
  before: [T.PROCUREMENT],
  arrived: [T.OPERATIONS, T.PROCUREMENT],
  after: [T.PROCUREMENT],
  problem: [T.OPERATIONS, T.PROCUREMENT, T.SALES],
  resolve: [T.PROCUREMENT, T.OPERATIONS],
  fitted: [T.OPERATIONS],
  handover: [T.OPERATIONS],
  undo: [T.OPERATIONS],
});
/** Operations checks the goods on an order in the life cycle; Procurement covers for them. */
const LIFE_CYCLE_TEAMS = Object.freeze({ before: [T.OPERATIONS, T.PROCUREMENT] });
/** The teams that may do a step on this record. `release` is a head's or an admin's (view.js), not a team's. */
export const stepTeams = (step, r) => (r?.lifeCycle && LIFE_CYCLE_TEAMS[step]) || STEP_TEAMS[step] || [];
export const STEPS = Object.freeze([...Object.keys(STEP_TEAMS), 'release']);

const EMPTY = Object.freeze({ rounds: [] });
export const journeyOf = (r) => r?.journey || EMPTY;
export const openProblem = (j) => (j.problem && !j.problem.closed ? j.problem : null);
/** The product was looked at on arrival, and whatever was wrong has been settled. */
const verified = (j) => !!j.after && !openProblem(j);
/** Everything is in place: the car can go in. */
export const isScheduled = (r) => {
  const j = journeyOf(r);
  return !!r.installer && !!j.customer && !!j.agreed && !!j.arrived && verified(j);
};
/** Marked "Fitting done" before the journey existed: finished, nothing left to ask of anyone. */
export const isOldDone = (r) => r.status === S.DONE && !journeyOf(r).fitted;

/**
 * An order in the life cycle: what is still missing before the product may go to the
 * garage; '' when nothing is, or a head or an admin let it go.
 */
function garageStop(r) {
  const j = journeyOf(r);
  if (!r.lifeCycle || j.release) return '';
  if (!j.customer) return 'GTM has not confirmed a date with the customer yet.';
  if (!j.agreed) return 'Confirm the date with the garage first.';
  return j.before ? '' : 'Check the product and add photos first.';
}

/**
 * Why a step may not happen now, in words for the person trying it; '' when it may.
 * The one answer behind both the refusal and the buttons.
 */
export function blocked(step, r) {
  const j = journeyOf(r);
  const hurt = openProblem(j);
  if (isOldDone(r)) return 'This fitting is already finished.';
  if (j.handover && step !== 'undo') return 'The vehicle is already back with the customer.';
  if (j.fitted && !['handover', 'undo', 'problem', 'resolve'].includes(step)) return 'The installation is already completed.';
  switch (step) {
    case 'customer': return '';
    case 'ask': return j.customer ? '' : 'GTM is already asking the customer for a date.';
    case 'agree':
      if (!r.installer) return 'Find the installer first.';
      if (!placeOf(r.installer)) return 'Write the workshop’s address first, so the customer knows where to go.';
      if (!j.customer) return 'GTM has not confirmed a date with the customer yet.';
      return j.agreed ? 'The installer has already agreed to this date.' : '';
    case 'before':
      if (j.before) return 'The check before dispatch is already recorded.';
      if (hurt) return 'Close the open problem first.';
      return ''; // after arrival only the reason for the missing check can be written (service.js)
    case 'arrived':
      if (!r.installer) return 'Find the installer first.';
      if (hurt) return 'Close the open problem first.';
      return j.arrived ? 'The product is already marked as delivered to the installer.' : garageStop(r);
    case 'release':
      if (!r.installer) return 'Find the installer first.';
      if (hurt) return 'Close the open problem first.';
      return !j.arrived && garageStop(r) ? '' : 'Nothing is holding the product.';
    case 'after':
      if (!j.arrived) return 'Mark the product as delivered to the installer first.';
      if (hurt) return 'Close the open problem first.';
      if (j.after) return 'The product is already checked at the installer.';
      return j.before || j.release ? '' : 'Record the check before dispatch first, or write why there is none.';
    case 'problem':
      if (hurt) return 'A problem is already open. Close it first.';
      return j.after ? '' : 'Use the product check to report what is wrong.';
    case 'resolve': return hurt ? '' : 'There is no open problem.';
    case 'fitted':
      if (hurt) return 'Close the open problem first.';
      if (!r.installer) return 'Find the installer first.';
      if (!j.customer) return 'GTM has not confirmed a date with the customer yet.';
      if (!j.agreed) return 'Confirm the date with the installer first.';
      if (!j.arrived) return 'Mark the product as delivered to the installer first.';
      return j.after ? '' : 'Procurement has not checked the product at the installer yet.';
    case 'handover':
      if (!j.fitted) return 'Mark the installation as completed first.';
      return hurt ? 'Close the open problem first.' : '';
    case 'undo': return undoable(j) ? '' : 'There is nothing to undo.';
    default: return 'Unknown step.';
  }
}

/** The last thing marked by mistake that can still be taken back. */
export function undoable(j) {
  if (j.handover) return 'handover';
  if (openProblem(j)) return null;
  if (j.fitted) return 'fitted';
  return j.arrived && !j.after ? 'arrived' : null;
}

/** What is waiting now, and on whom. More than one at a time is normal. */
export function waiting(r) {
  const j = journeyOf(r);
  if (r.status === S.REMOVED || isOldDone(r) || (j.handover && !openProblem(j))) return [];
  const list = [];
  const add = (key, team, text, extra = {}) => list.push({ key, team, text, ...extra });
  if (openProblem(j)) add('resolve', T.PROCUREMENT, 'Sort out the product problem');
  if (j.fitted) {
    if (!j.handover && !openProblem(j)) add('handover', T.OPERATIONS, 'Return the vehicle to the customer');
    return list;
  }
  if (!r.installer) add('find', T.OPERATIONS, 'Find an installer');
  else if (!j.agreed && !placeOf(r.installer)) add('find', T.OPERATIONS, 'Add the workshop’s address');
  if (!j.customer) add('customer', T.SALES, j.ask ? 'Ask the customer for another date' : 'Ask the customer when they can come');
  if (!blocked('agree', r)) add('agree', T.OPERATIONS, 'Confirm the date with the installer');
  if (r.lifeCycle) {
    if (!j.before && !j.release && !openProblem(j)) add('before', T.OPERATIONS, 'Check the product when it reaches us', { cover: [T.PROCUREMENT] });
  } else if (!j.before && !openProblem(j)) add('before', T.PROCUREMENT, j.arrived ? 'Write why there is no check before dispatch' : 'Check the product before dispatch');
  if (!blocked('arrived', r)) add('arrived', T.OPERATIONS, r.lifeCycle ? 'Send the product to the garage' : 'Get the product to the installer');
  if (!blocked('after', r)) add('after', T.PROCUREMENT, 'Check the product with the installer');
  if (isScheduled(r)) add('fitted', T.OPERATIONS, 'Get the installation done', { date: j.agreed.date });
  return list;
}

/** When the step that is waiting began to wait: its time limit runs from here. */
export function waitingSince(key, r) {
  const j = journeyOf(r);
  const last = (...actions) => (r.history || []).filter((h) => actions.includes(h.action)).at(-1)?.at;
  const found = last('found');
  const restarted = (j.rounds || []).at(-1)?.at;
  const from = {
    find: [last('reopened'), r.installer && found],
    customer: [j.ask?.at, restarted],
    agree: [j.customer?.at, found],
    before: [restarted],
    arrived: [found, restarted, ...(r.lifeCycle ? [j.agreed?.at, j.before?.at, j.release?.at] : [])],
    after: [j.arrived?.at, j.before?.at, j.release?.at],
    resolve: [j.problem?.at],
    fitted: [j.agreed?.at, j.after?.at, j.problem?.closed?.at],
    handover: [j.fitted?.at, j.problem?.closed?.at],
  }[key];
  return new Date(Math.max(...[r.neededAt, ...from].filter(Boolean).map((d) => new Date(d).getTime())));
}

/**
 * What the records say about where damage happened. It points; it never blames, and
 * says "unknown" unless a good check stands on one side and a bad one on the other.
 * A check written after the goods had left proves nothing about how they left.
 */
export function pointsTo(source, j, answersBad = true) {
  if (source === 'before') return j.before?.late ? 'unknown' : 'before_dispatch';
  if (!answersBad) return 'unknown';
  if (source === 'after') return goodCheck(j.before) ? 'in_transit' : 'unknown';
  return goodCheck(j.after) ? 'after_receipt' : 'unknown';
}
export const answersOf = (c) => (c?.answers instanceof Map ? Object.fromEntries(c.answers) : { ...(c?.answers || {}) });
const goodCheck = (c) => !!c && !c.skipped && !c.late && CHECKLIST.every(({ key }) => answersOf(c)[key] === 'ok');

export const POINTS_LABEL = Object.freeze({
  before_dispatch: 'The records point to before dispatch.',
  in_transit: 'The records point to the journey to the installer: it was good before dispatch and not good on arrival.',
  after_receipt: 'The records point to after the installer received it: it was good on arrival.',
  unknown: 'Not enough evidence to say where this happened.',
});

const STAGES = Object.freeze([
  ['required', 'Installer required'], ['finding', 'Finding installer'], ['found', 'Installer found'],
  ['availability_pending', 'Customer availability pending'], ['availability_confirmed', 'Customer availability confirmed'],
  ['delivered_to_installer', 'Product delivered to installer'], ['verification', 'Product verification'],
  ['scheduled', 'Installation scheduled'], ['completed', 'Installation completed'], ['vehicle_delivered', 'Vehicle delivered to customer'],
]);

/**
 * The ten stages: 'done' (green), 'now' (yellow), 'problem' (red), 'later' (not reached).
 * `stopped`: the order was cancelled or returned, so nothing is waiting on anyone.
 */
export function stagesOf(r, { stopped = false } = {}) {
  const j = journeyOf(r);
  const hurt = !!openProblem(j);
  const old = isOldDone(r);
  const when = (done, now) => (done ? 'done' : (now && 'now') || 'later');
  const state = {
    required: 'done',
    finding: when(!!r.installer || old, true),
    found: when(!!r.installer || old, false),
    availability_pending: when(!!j.customer || old, true),
    availability_confirmed: when(!!j.customer || old, false),
    delivered_to_installer: when(!!j.arrived || old, !!r.installer && !hurt),
    verification: hurt ? 'problem' : when(!!j.after || old, !!j.arrived),
    scheduled: when(isScheduled(r) || !!j.fitted || old, !!r.installer && !!j.customer && !hurt),
    completed: when(!!j.fitted || old, isScheduled(r)),
    vehicle_delivered: when(!!j.handover, !!j.fitted && !hurt),
  };
  const at = {
    required: r.neededAt,
    availability_pending: j.customer?.at, availability_confirmed: j.customer?.at,
    delivered_to_installer: j.arrived?.at, verification: j.after?.at,
    completed: j.fitted?.at, vehicle_delivered: j.handover?.at,
  };
  return STAGES.map(([key, label]) => ({
    key, label, state: stopped && state[key] !== 'done' ? 'later' : state[key], at: state[key] === 'done' ? at[key] || null : null,
  }));
}

// ── Changes ────────────────────────────────────────────────────────────────

/** Put the product's part of this round away, photos and all, and start it again. */
export function newRound(j, r, why, at) {
  const { before, release, arrived, after, problem } = j;
  const fresh = { ...j, before: null, release: null, arrived: null, after: null, problem: null };
  if (!before && !release && !arrived && !after && !problem) return fresh;
  const round = { why, at, installerName: r.installer?.name || '', before, release, arrived, after, problem };
  return { ...fresh, rounds: [...(j.rounds || []), round] };
}
export const MAX_ROUNDS = 10;

const place = (i) => [i?.workshop, i?.address, i?.name].map((v) => String(v || '').trim().toLowerCase()).join('|');
const who = (i) => [place(i), i?.phone || ''].join('|');

/**
 * What a new installer (or none) means for work already done. Their yes to the date was
 * the old installer's. Goods that already arrived are at the old workshop, so arrival and
 * its check start again; the check before dispatch is about goods that have since moved.
 * Goods that have not arrived anywhere keep their check, but leave to send them was for
 * the old garage. The customer's day stands.
 */
export function afterInstallerChange(r, next, at) {
  const j = journeyOf(r);
  if (!r.journey || who(r.installer) === who(next)) return r.journey || null;
  const moved = place(r.installer) !== place(next);
  const base = moved && (j.arrived || j.after) ? newRound(j, r, 'installer_changed', at) : { ...j };
  return { ...base, agreed: null, release: base.arrived ? base.release : null };
}

/** The one stage a list row names: a problem first, else the last one finished. */
export function currentStage(r) {
  const stages = stagesOf(r);
  const { key, label, state } = stages.find((s) => s.state === 'problem') || stages.filter((s) => s.state === 'done').at(-1);
  return { key, label, state };
}
