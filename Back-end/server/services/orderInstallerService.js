/**
 * "Customer needs an installer" on an order (owner, 2026-12-29).
 *
 *   Anyone who can open the order   marks it, writes or corrects the note, takes it off
 *   Operations (and the admin)      records the installer they found by hand, and Done
 *   Everyone who can open the order reads all of it, with who and when
 *
 * needed → found → done, and back to needed when an installer falls through.
 * Once Operations has recorded an installer only they (or the admin) take the mark
 * off, so their work cannot vanish under them.
 *
 * It is a side record (models/OrderInstallerRequest.js): it never reads or writes
 * payment, dispatch or the order's status, and sends nothing to a customer or an
 * installer. Whose job it is follows the hot-soup chain — Operations' head, then
 * its members, then Unassigned; never an admin (services/hotSoup/sources.js).
 *
 * With the installer journey switched on (services/installerJourney/), this file keeps
 * the mark and the installer's own details; the steps after that are written there.
 *
 * Every write is a compare-and-set on `rev`. The same form sent twice changes the
 * record once: a request that asks for what is already there is answered with it.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import installerRepository from '../repositories/installerRepository.js';
import orderInstallerRepository from '../repositories/orderInstallerRepository.js';
import { INSTALLER_STATUS as S } from '../models/OrderInstallerRequest.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { canViewAllOrders } from '../middleware/authMiddleware.js';
import { canViewWorkflowOrder } from './teamWorkflowService.js';
import { normalizePhone } from './installerService.js';
import { journeyOn } from './installerJourney/switch.js';
import { isInLifeCycle } from './lifeCycle/rules.js';
import { lifeCycleSince } from './lifeCycle/switch.js';
import { tellTeams } from './installerJourney/alerts.js';
import { customerMessagesOn, customerToldView, queueCustomerMessage } from './installerJourney/customerMessage.js';
import { journeyAction, journeyView } from './installerJourney/view.js';
import { afterInstallerChange, journeyOf, newRound, currentStage, waiting, MAX_ROUNDS } from './installerJourney/rules.js';
import { afterClause, and, decodeCursor, encodeCursor, istDayStart, plainQuery, searchWords } from '../utils/listQuery.js';

export const fail = (message, status) => new AppError(message, status, { expose: true });
export const CHANGED = 'Someone else just changed this. Check the latest details and try again.';
export const MAX_NOTE = 500;
const PAGE_SIZE = 25;
const SCAN_BATCH = 50;
const MAX_SCAN = 500;
const SORT_NAME = 'needed';
const SORT = Object.freeze({ field: 'neededAt', dir: -1, type: 'date' });

const isAdmin = (u) => u?.role === 'admin';
const isOperations = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.OPERATIONS;
const isGtm = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.SALES;
const isProcurement = (u) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === STAFF_TEAMS.PROCUREMENT;
const mayRecord = (u) => isAdmin(u) || isOperations(u);
const teamOf = (u) => (isAdmin(u) ? 'admin' : u?.staff?.team || '');
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

// ── The order behind a record ──────────────────────────────────────────────

// What the view rules, the list row and "is it still live" read; nothing about money but its status.
const ORDER_SELECT = 'orderNumber createdAt source status paymentStatus workflow.enteredAt paidAt buyerTypeCheck.status '
  + 'salesUser user shippingAddress items.name items.variantLabel items.quantity';
const ORDER_POPULATE = [{ path: 'user', select: 'name phone' }, { path: 'salesUser', select: 'name' }];

const findOrders = (ids) => (ids.length
  ? orderRepository.find({ _id: { $in: ids } }, { limit: ids.length, select: ORDER_SELECT, populate: ORDER_POPULATE })
  : Promise.resolve([]));

/** Operations sees an order once it is paid or let ship first — the same rule as their other lists. */
const OPERATIONS_VIEW = Object.freeze({ role: 'staff', staff: { team: STAFF_TEAMS.OPERATIONS, active: true } });
export const reachedOperations = (order) => canViewWorkflowOrder(OPERATIONS_VIEW, order);
const CLOSED = new Set(['cancelled', 'returned']);
/** Is finding an installer for this order real work today? */
export const isLiveForOperations = (order) => !!order && reachedOperations(order) && !CLOSED.has(order.status);

/**
 * GTM on a website order nobody sold: not theirs to open, but its customer has to be
 * called. They see this record only, and only once the order is marked.
 */
async function gtmMayCall(actor, order) {
  if (!isGtm(actor) || order.salesUser || !reachedOperations(order)) return false;
  const r = await orderInstallerRepository.findByOrder(order._id);
  return isActive(r) && journeyOn(r);
}

export async function loadOrder(actor, orderId) {
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const [order] = await findOrders([orderId]);
  // Same answer for "no such order" and "not yours", like the order page itself.
  if (!order || !(canViewAllOrders(actor) || canViewWorkflowOrder(actor, order) || await gtmMayCall(actor, order))) {
    throw fail('Order not found.', 404);
  }
  return order;
}

// ── Shapes ─────────────────────────────────────────────────────────────────

const LABEL = Object.freeze({ [S.NEEDED]: 'Installer needed', [S.FOUND]: 'Installer found', [S.DONE]: 'Fitting done' });
const ACTION = Object.freeze({
  needed: 'Marked: customer needs an installer',
  note: 'Changed the note',
  removed: 'Took the mark off',
  found: 'Installer found',
  details: 'Changed the installer details',
  searching: 'Updated the search note',
  done: 'Fitting done',
  reopened: 'Looking for an installer again',
});

export const isActive = (r) => !!r && r.status !== S.REMOVED;

const requestView = (r) => ({
  status: r.status,
  statusLabel: LABEL[r.status],
  note: r.note || '',
  neededAt: r.neededAt,
  neededBy: r.neededByName || 'Staff',
  neededByTeam: r.neededByTeam || '',
  installer: r.installer ? {
    installerId: idOf(r.installer.installerId) || null,
    name: r.installer.name,
    phone: r.installer.phone || '',
    workshop: r.installer.workshop || '',
    address: r.installer.address || '',
    place: r.installer.place || '',
    date: r.installer.date || '',
  } : null,
  operationsNote: r.operationsNote || '',
  updatedAt: r.updatedAt,
});

/** What one person sees on one order, and what they may do there. */
export async function view(actor, order, r) {
  const active = isActive(r);
  const journey = active && await journeyOn(r) ? {
    ...journeyView(actor, r, { live: isLiveForOperations(order), closed: CLOSED.has(order.status) }),
    message: { auto: await customerMessagesOn(), ...customerToldView(r) },
  } : null;
  const closed = CLOSED.has(order.status);
  return {
    orderId: idOf(order),
    rev: r?.rev ?? 0,
    request: active ? requestView(r) : null,
    // Marked on an order Operations cannot see yet (a quotation order nobody has paid).
    waitingForPayment: active && !closed && !reachedOperations(order),
    can: {
      mark: !active && !closed,
      editNote: active,
      remove: active && (r.status === S.NEEDED || mayRecord(actor)),
      record: active && mayRecord(actor),
    },
    journey,
    history: (r?.history || []).slice().reverse().map((h) => ({
      at: h.at, by: h.byName || 'Staff', team: h.team || '', action: ACTION[h.action] || journeyAction(h.action, r) || h.action, note: h.note || '',
    })),
  };
}

// ── Input ──────────────────────────────────────────────────────────────────

export const textOf = (raw) => (typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '');

export function cleanText(raw, max, what) {
  const text = textOf(raw);
  if (text.length > max) throw fail(`Keep the ${what} under ${max} characters.`, 400);
  return text;
}

export const revOf = (raw) => {
  const rev = Number(raw);
  if (!Number.isInteger(rev) || rev < 1) throw fail('Please reload the page and try again.', 400);
  return rev;
};

export const isFittingDay = (ymd) => /^20\d{2}-/.test(ymd) && !!istDayStart(ymd);

/** Operations' form, cleaned. `found` and `done` need a name; the rest is optional. */
async function cleanDetails(input, current) {
  const status = textOf(input.status);
  if (![S.NEEDED, S.FOUND, S.DONE].includes(status)) throw fail('Choose where the installer search is up to.', 400);
  const operationsNote = cleanText(input.note, MAX_NOTE, 'note');
  // Still (or again) looking: there is no installer to name.
  if (status === S.NEEDED) return { status, operationsNote, installer: null };

  const name = cleanText(input.name, 120, 'name');
  if (!name) throw fail("Write the installer's name.", 400);
  const phone = normalizePhone(textOf(input.phone));
  if (phone === null) throw fail('That phone number does not look right. Enter 10 digits, or leave it empty.', 400);
  const place = cleanText(input.place, 200, 'place');
  // A phone app from before these two boxes existed does not send them: that is not "clear them".
  const kept = (key) => (input[key] === undefined && current.installer?.name === name ? current.installer[key] : input[key]);
  const workshop = cleanText(kept('workshop'), 120, 'workshop name');
  const address = cleanText(kept('address'), 300, 'address');
  const date = textOf(input.date);
  if (date && !isFittingDay(date)) throw fail('Choose a real date, or leave it empty.', 400);

  const installerId = textOf(input.installerId) || null;
  if (installerId) {
    const known = mongoose.isValidObjectId(installerId) && await installerRepository.findOneLean({ _id: installerId }, '_id');
    if (!known) throw fail('That installer is no longer on the list. Choose again, or type the details.', 400);
  }
  return { status, operationsNote, installer: { installerId, name, phone, workshop, address, place, date } };
}

const sameInstaller = (a, b) => (!a && !b) || (!!a && !!b && idOf(a.installerId) === idOf(b.installerId)
  && ['name', 'phone', 'workshop', 'address', 'place', 'date'].every((k) => (a[k] || '') === (b[k] || '')));

const describeInstaller = (i, note) => [i?.name, i?.phone, i?.workshop, i?.address, i?.place, i?.date, note].filter(Boolean).join(' · ');

export const entry = (actor, action, note = '') => ({
  at: new Date(), by: actor._id, byName: actor.name || '', team: teamOf(actor), action, note,
});

// ── Reads ──────────────────────────────────────────────────────────────────

export async function getForOrder(actor, orderId) {
  const order = await loadOrder(actor, orderId);
  return view(actor, order, await orderInstallerRepository.findByOrder(order._id));
}

const customerOf = (o) => ({
  name: o.shippingAddress?.fullName || o.user?.name || '',
  phone: o.shippingAddress?.phone || o.user?.phone || '',
});

const row = (r, o) => ({
  id: idOf(o),
  orderNumber: o.orderNumber || idOf(o).slice(-8).toUpperCase(),
  createdAt: o.createdAt,
  orderStatus: o.status,
  customer: customerOf(o),
  city: [o.shippingAddress?.city, o.shippingAddress?.state].filter(Boolean).join(', '),
  soldBy: o.salesUser?.name || (o.salesUser ? 'Sales team' : 'Website'),
  items: (o.items || []).map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity}`),
  request: requestView(r),
});

const matches = (x, words) => {
  const text = [x.orderNumber, x.customer.name, x.customer.phone, x.city, x.request.installer?.name, x.request.installer?.phone]
    .filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
};

/** Whose lists show this order: GTM their own sales and orders nobody sold (a head: all); the rest every order. */
const mayList = (actor, order) => !isGtm(actor) || actor.staff.isHead === true || !order.salesUser || idOf(order.salesUser) === idOf(actor);

/** The journey's tabs: my team's waiting work, everything still open, and everything finished. */
const JOURNEY_TABS = Object.freeze({
  mine: (r, actor) => waiting(r).some((w) => isAdmin(actor) || w.team === actor.staff.team),
  open: (r) => waiting(r).length > 0,
  finished: (r) => waiting(r).length === 0,
});

const journeyRow = (r) => ({ waiting: waiting(r), stage: currentStage(r), customerDate: journeyOf(r).customer?.date || '' });

/**
 * Operations' list, latest marked first. Orders not paid yet and cancelled or
 * returned ones are left out: there is nobody to find an installer for. Bounded:
 * at most MAX_SCAN records per request, then a cursor to carry on from.
 */
export async function listRequests(actor, params = {}) {
  const journey = await journeyOn();
  if (!mayRecord(actor) && !(journey && (isGtm(actor) || isProcurement(actor)))) throw fail('Not authorized.', 403);
  const { status, q, cursor, tab } = plainQuery(params);
  const inTab = journey && Object.hasOwn(JOURNEY_TABS, tab ?? '') ? JOURNEY_TABS[tab] : null;
  const wanted = [S.NEEDED, S.FOUND, S.DONE].includes(status) ? { status } : { status: { $ne: S.REMOVED } };
  const words = searchWords(q);
  const rows = [];
  let after = decodeCursor(SORT_NAME, SORT, cursor);
  let nextCursor = null;

  for (let scanned = 0; ;) {
    const batch = await orderInstallerRepository.page(
      and(wanted, after ? afterClause(SORT, after) : null), { sort: { neededAt: -1, _id: -1 }, limit: SCAN_BATCH },
    );
    const orders = new Map((await findOrders(batch.map((r) => r._id))).map((o) => [idOf(o), o]));
    let last = null;
    for (const r of batch) {
      last = r;
      scanned += 1;
      const order = orders.get(idOf(r));
      if (!isLiveForOperations(order) || !mayList(actor, order)) continue;
      if (inTab && !inTab(r, actor)) continue;
      const x = { ...row(r, order), ...(journey ? { journey: journeyRow(r) } : {}) };
      if (words.length && !matches(x, words)) continue;
      rows.push(x);
      if (rows.length >= PAGE_SIZE) break;
    }
    const finished = !last || (last === batch[batch.length - 1] && batch.length < SCAN_BATCH);
    if (finished) break;
    nextCursor = encodeCursor(SORT_NAME, SORT, last);
    if (rows.length >= PAGE_SIZE || scanned >= MAX_SCAN) break;
    after = decodeCursor(SORT_NAME, SORT, nextCursor);
    nextCursor = null;
  }
  return { requests: rows, nextCursor, ...(journey ? { journey: true } : {}) };
}

// ── Writes ─────────────────────────────────────────────────────────────────

export const audit = (req, order, action, extra = {}) =>
  auditLogger.logAction(req, 'UPDATE', 'OrderInstallerRequest', order._id, { action, ...extra });

const holds = (r, set) => Object.entries(set).every(([k, v]) => {
  if (k === 'installer') return sameInstaller(r.installer, v);
  return k === 'journey' || r[k] === v; // the journey follows from the installer: nothing of its own to compare
});

/** Runs one change against the copy the person was looking at. */
async function change(actor, order, current, rev, set, action, note, req) {
  const saved = current.rev === rev
    ? await orderInstallerRepository.update(order._id, rev, { ...set, updatedByName: actor.name || '' }, entry(actor, action, note))
    : null;
  if (!saved) {
    // The same form sent twice at once: the other copy already did it.
    const latest = await orderInstallerRepository.findByOrder(order._id);
    if (latest?.rev === rev + 1 && holds(latest, set)) return view(actor, order, latest);
    throw fail(CHANGED, 409);
  }
  audit(req, order, action, { status: saved.status });
  void tellTeams({ actor, order, before: current, after: saved, live: isLiveForOperations(order) });
  void queueCustomerMessage(order._id, current, saved);
  return view(actor, order, saved);
}

export async function loadActive(actor, orderId) {
  const order = await loadOrder(actor, orderId);
  const current = await orderInstallerRepository.findByOrder(order._id);
  if (!isActive(current)) throw fail('This order is no longer marked as needing an installer.', 409);
  return { order, current };
}

/** Marks the order. Marking it twice is one mark; someone else's note is never replaced. */
export async function markNeeded(actor, orderId, input = {}, req) {
  const order = await loadOrder(actor, orderId);
  return view(actor, order, await saveMark(actor, order, input, req));
}

/** The customer asked for fitting on the call: mark it, unless somebody already has. */
export async function markOrder(actor, order, note, req) {
  const current = await orderInstallerRepository.findByOrder(order._id);
  if (!isActive(current)) await saveMark(actor, order, { note }, req);
}

/** Has Operations already found somebody (or is the fitting done)? Then only they take the mark off. */
export const installerFound = async (orderId) => [S.FOUND, S.DONE].includes((await orderInstallerRepository.findByOrder(orderId))?.status);

/** The customer wants no fitting: the mark comes off, unless Operations has found somebody. */
export async function unmarkOrder(actor, order, reason, req) {
  const current = await orderInstallerRepository.findByOrder(order._id);
  if (current?.status === S.NEEDED) await change(actor, order, current, current.rev, { status: S.REMOVED }, 'removed', reason, req);
}

async function saveMark(actor, order, input, req) {
  const note = cleanText(input.note, MAX_NOTE, 'note');
  if (CLOSED.has(order.status)) throw fail(`This order is ${order.status}, so it does not need an installer.`, 409);

  const fresh = {
    status: S.NEEDED, note, neededAt: new Date(), neededBy: actor._id, neededByName: actor.name || '', neededByTeam: teamOf(actor),
    installer: null, operationsNote: '', updatedByName: actor.name || '',
    lifeCycle: isInLifeCycle(order, await lifeCycleSince()),
  };
  // Twice at most: a lost race leaves a record behind, which the second look finds.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await orderInstallerRepository.findByOrder(order._id);
    // Marked again: a clean start, with the last round's checks and photos put away.
    if (current?.journey) {
      const { rounds } = newRound(journeyOf(current), current, 'marked_again', fresh.neededAt);
      fresh.journey = { rounds: (rounds || []).slice(-MAX_ROUNDS) };
    }
    if (isActive(current)) {
      if (note && note !== current.note) {
        throw fail(`${current.neededByName || 'Someone'} has already marked this order. Add your words to that note instead.`, 409);
      }
      return current;
    }
    let saved = null;
    if (current) {
      saved = await orderInstallerRepository.update(order._id, current.rev, fresh, entry(actor, 'needed', note));
    } else {
      try {
        saved = await orderInstallerRepository.create({ _id: order._id, ...fresh, history: [entry(actor, 'needed', note)] });
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }
    if (saved) {
      audit(req, order, 'needed', { status: saved.status });
      void tellTeams({ actor, order, before: null, after: saved, live: isLiveForOperations(order) });
      return saved;
    }
  }
  throw fail(CHANGED, 409);
}

export async function editNote(actor, orderId, input = {}, req) {
  const { order, current } = await loadActive(actor, orderId);
  const note = cleanText(input.note, MAX_NOTE, 'note');
  if (note === current.note) return view(actor, order, current);
  return change(actor, order, current, revOf(input.rev), { note }, 'note', note || 'Note cleared', req);
}

export async function removeMark(actor, orderId, input = {}, req) {
  const order = await loadOrder(actor, orderId);
  const current = await orderInstallerRepository.findByOrder(order._id);
  if (!isActive(current)) return view(actor, order, current); // already off
  if (current.status !== S.NEEDED && !mayRecord(actor)) {
    throw fail('Operations has already found an installer. Ask them to take this off.', 403);
  }
  const reason = cleanText(input.reason, MAX_NOTE, 'reason');
  return change(actor, order, current, revOf(input.rev), { status: S.REMOVED }, 'removed', reason, req);
}

/**
 * The installer form while the journey is on: it says who, never that the work is done
 * or which day. Both have their own steps, which cannot be skipped from here.
 */
function withJourney(current, next) {
  const j = journeyOf(current);
  if (next.status === S.DONE && current.status !== S.DONE) {
    throw fail('Use "Installation completed" on the order. It opens when every step before it is done.', 409);
  }
  if (j.fitted && next.status !== S.DONE) throw fail('The installation is already completed. Undo that first.', 409);
  const day = current.installer?.date || '';
  if (next.installer?.date && next.installer.date !== day) {
    throw fail('The installation date comes from the customer and the installer. Use "Confirm date with installer" instead.', 409);
  }
  const journey = afterInstallerChange(current, next.installer, new Date());
  if (journey?.rounds) journey.rounds = journey.rounds.slice(-MAX_ROUNDS);
  // The day belongs to the installer who agreed to it.
  const keepsDay = !current.journey || !!journey?.agreed;
  return { journey, installer: next.installer && { ...next.installer, date: keepsDay ? day : '' } };
}

/** Operations: who the installer is, or that they are still looking, or that it is done. */
export async function recordInstaller(actor, orderId, input = {}, req) {
  if (!mayRecord(actor)) throw fail('Only the Operations team records the installer.', 403);
  const { order, current } = await loadActive(actor, orderId);
  const next = await cleanDetails(input, current);
  if (await journeyOn(current)) Object.assign(next, withJourney(current, next));
  const sameStatus = next.status === current.status;
  if (sameStatus && next.operationsNote === (current.operationsNote || '') && sameInstaller(next.installer, current.installer)) {
    return view(actor, order, current);
  }
  let action = next.status;
  if (sameStatus) action = next.status === S.NEEDED ? 'searching' : 'details';
  else if (next.status === S.NEEDED) action = 'reopened';
  return change(actor, order, current, revOf(input.rev), next, action, describeInstaller(next.installer, next.operationsNote), req);
}
