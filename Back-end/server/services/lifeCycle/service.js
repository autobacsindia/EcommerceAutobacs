/**
 * The order life cycle: what each team records on an order so the next one can rely on it.
 *
 *   GTM   calls the customer and writes what they need, fitting or not, and the handover date
 *   all   everyone who can open the order sees it
 *
 * Any GTM member may make the call, on any order in the life cycle: the seller is asked
 * first (services/hotSoup/sources.js), a colleague covers when they are away. An admin may
 * too, and is never handed it. Nothing here touches the order, its payment or the customer.
 *
 * "Fitting: yes" marks the order for an installer (services/orderInstallerService.js), so
 * nobody has to remember to. Every save is a compare-and-set on `rev` with the form's own id.
 */
import mongoose from 'mongoose';
import AppError from '../../utils/AppError.js';
import auditLogger from '../auditLogger.js';
import orderRepository from '../../repositories/orderRepository.js';
import orderInstallerRepository from '../../repositories/orderInstallerRepository.js';
import orderLifeCycleRepository from '../../repositories/orderLifeCycleRepository.js';
import { CALL_STATUSES } from '../../config/lifeCycle.js';
import { STAFF_TEAMS } from '../../config/staff.js';
import { canViewAllOrders } from '../../middleware/authMiddleware.js';
import { canViewWorkflowOrder } from '../teamWorkflowService.js';
import { installerFound, isActive, isFittingDay, markOrder, reachedOperations, unmarkOrder } from '../orderInstallerService.js';
import { afterClause, and, decodeCursor, encodeCursor, plainQuery } from '../../utils/listQuery.js';
import { istDay } from '../../utils/parcelEta.js';
import { refreshScreens, tellDateMoved, tellProblem } from './alerts.js';
import { dispatchBlocked, isClosed, isHandedOver, isInLifeCycle, isTeamSale, waiting } from './rules.js';
import { lifeCycleSince } from './switch.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const CHANGED = 'Someone else just changed this. Check the latest details and try again.';
const REQUEST_ID = /^[\w-]{8,64}$/;
const MAX_NEEDS = 500;
const MAX_REASON = 300;
const PAGE_SIZE = 25;
const SCAN_BATCH = 50;
const MAX_SCAN = 500;
const SORT_NAME = 'calls';
const SORT = Object.freeze({ field: 'createdAt', dir: 1, type: 'date' }); // the longest waiting first

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const isGtm = (u) => isActiveStaff(u) && u.staff.team === STAFF_TEAMS.SALES;
const mayCall = (u) => isAdmin(u) || isGtm(u);
/** Who may let goods leave before the call: any team's head, or an admin. */
const mayRelease = (u) => isAdmin(u) || (isActiveStaff(u) && u.staff.isHead === true);
const teamOf = (u) => (isAdmin(u) ? 'admin' : u?.staff?.team || '');
const textOf = (raw) => (typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '');

// What the rules, the view check and a list row read; nothing about money but its status.
const ORDER_SELECT = 'orderNumber createdAt source status paymentStatus workflow.enteredAt paidAt buyerTypeCheck.status '
  + 'salesUser user shippingAddress items.name items.variantLabel items.quantity';
const ORDER_POPULATE = [{ path: 'user', select: 'name phone' }, { path: 'salesUser', select: 'name' }];

/** The order, if this person may open it, or may cover its customer call. */
async function loadOrder(actor, orderId, since) {
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const [order] = await orderRepository.find({ _id: orderId }, { limit: 1, select: ORDER_SELECT, populate: ORDER_POPULATE });
  const mayOpen = order && (canViewAllOrders(actor) || canViewWorkflowOrder(actor, order)
    || (isGtm(actor) && isInLifeCycle(order, since) && reachedOperations(order)));
  // Same answer for "no such order" and "not yours", like the order page itself.
  if (!mayOpen) throw fail('Order not found.', 404);
  return order;
}

const ACTION = Object.freeze({ call: 'Called the customer', call_changed: 'Changed the customer call', release: 'Allowed dispatch before the call', feedback: 'Asked the customer how it went' });

const callView = (c) => (c ? { at: c.at, by: c.byName || 'Staff', needs: c.needs, fitting: c.fitting, handoverDate: c.handoverDate } : null);

async function view(actor, order, r) {
  const open = !isClosed(order);
  const installer = await orderInstallerRepository.findByOrder(order._id);
  const fitting = isActive(installer);
  const handedOver = isHandedOver(order, r, fitting ? installer : null);
  const held = open && order.status !== 'delivered' ? dispatchBlocked(order, r, { fitting }) : '';
  const mine = (team) => !isAdmin(actor) && team === actor.staff?.team;
  return {
    orderId: idOf(order),
    rev: r?.rev ?? 0,
    teamSale: isTeamSale(order),
    call: callView(r?.call),
    waiting: waiting(order, r, { live: reachedOperations(order), handedOver, today: istDay(new Date()) }).map((w) => ({ ...w, mine: mine(w.team) })),
    /** Why the goods may not leave yet; '' when nothing holds them. */
    held,
    release: r?.release ? { at: r.release.at, by: r.release.byName || 'Staff', reason: r.release.reason } : null,
    feedback: r?.feedback ? { at: r.feedback.at, by: r.feedback.byName || 'Staff', result: r.feedback.result, note: r.feedback.note || '' } : null,
    can: { call: open && mayCall(actor), feedback: open && mayCall(actor) && !!r?.call && !r.feedback && handedOver, release: !!held && mayRelease(actor) },
    history: (r?.history || []).slice().reverse().map((h) => ({
      at: h.at, by: h.byName || 'Staff', team: h.team || '', action: ACTION[h.action] || h.action, note: h.note || '',
    })),
  };
}

/** Null when this order is not in the life cycle: the screens then show nothing at all. */
export async function getForOrder(actor, orderId) {
  const since = await lifeCycleSince();
  const order = await loadOrder(actor, orderId, since);
  if (!since) return null;
  const record = await orderLifeCycleRepository.findByOrder(order._id);
  return isInLifeCycle(order, since) || record ? view(actor, order, record) : null;
}

// ── The customer call ──────────────────────────────────────────────────────

function cleanCall(input, before) {
  const needs = textOf(input.needs);
  if (!needs) throw fail('Write what the customer needs.', 400);
  if (needs.length > MAX_NEEDS) throw fail(`Keep it under ${MAX_NEEDS} characters.`, 400);
  if (typeof input.fitting !== 'boolean') throw fail('Choose whether the customer wants us to arrange fitting.', 400);
  const handoverDate = textOf(input.handoverDate);
  if (!isFittingDay(handoverDate)) throw fail('Choose the handover date agreed with the customer.', 400);
  // A date already on the record may be in the past by the time a note is corrected.
  if (handoverDate !== before?.handoverDate && handoverDate < istDay(new Date())) {
    throw fail('That day has passed. Choose today or a later day.', 400);
  }
  return { needs, fitting: input.fitting, handoverDate };
}

/** What changed, for the history: "Handover 2027-01-09 → 2027-01-12 · Fitting: yes · …". */
function describeCall(next, before) {
  const date = before && before.handoverDate !== next.handoverDate ? `${before.handoverDate} → ${next.handoverDate}` : next.handoverDate;
  return [`Handover ${date}`, `Fitting: ${next.fitting ? 'yes' : 'no'}`, next.needs].join(' · ');
}

/** The installer mark follows the answer. Doing it again changes nothing. */
async function followFitting(actor, order, fitting, req) {
  if (fitting) await markOrder(actor, order, 'The customer asked for fitting on the call.', req);
  else await unmarkOrder(actor, order, 'The customer does not want fitting.', req);
}

export async function recordCall(actor, orderId, input = {}, req = null) {
  const since = await lifeCycleSince();
  const order = await loadOrder(actor, orderId, since);
  if (!mayCall(actor)) throw fail('Only GTM records the customer call.', 403);
  const requestId = textOf(input.requestId);
  if (!REQUEST_ID.test(requestId)) throw fail('Please reload the page and try again.', 400);
  const current = await orderLifeCycleRepository.findByOrder(order._id);
  if (!since || !(isInLifeCycle(order, since) || current)) throw fail('This order does not need a call record.', 409);
  // The same form again: answer it, and finish the installer mark if that part was cut short.
  if (current?.lastRequest === requestId) {
    await followFitting(actor, order, current.call.fitting, req);
    return view(actor, order, current);
  }
  if (isClosed(order)) throw fail(`This order is ${order.status}.`, 409);
  if (Number(input.rev) !== (current?.rev ?? 0)) throw fail(CHANGED, 409);

  const before = current?.call || null;
  const details = cleanCall(input, before);
  if (!details.fitting && await installerFound(order._id)) {
    throw fail('Operations has already found an installer for this order. Ask them to take that off first.', 409);
  }

  const now = new Date();
  const signed = { at: now, by: actor._id, byName: actor.name || '' };
  const action = before ? 'call_changed' : 'call';
  const saved = await orderLifeCycleRepository.save(order._id, current?.rev ?? 0, { call: { ...signed, ...details }, lastRequest: requestId }, {
    ...signed, team: teamOf(actor), action, note: describeCall(details, before),
  });
  if (!saved) {
    const latest = await orderLifeCycleRepository.findByOrder(order._id);
    if (latest?.lastRequest !== requestId) throw fail(CHANGED, 409);
    return view(actor, order, latest);
  }
  auditLogger.logAction(req, 'UPDATE', 'OrderLifeCycle', order._id, { action, fitting: details.fitting, handoverDate: details.handoverDate });
  await followFitting(actor, order, details.fitting, req);
  void refreshScreens();
  if (before && before.handoverDate !== details.handoverDate) void tellDateMoved({ actor, order, rev: saved.rev, date: details.handoverDate });
  return view(actor, order, saved);
}

// ── Dispatch before the call ───────────────────────────────────────────────

/** A head or an admin lets the goods leave without the call. The reason stays on the order for everyone. */
export async function releaseDispatch(actor, orderId, input = {}, req = null) {
  const since = await lifeCycleSince();
  const order = await loadOrder(actor, orderId, since);
  if (!mayRelease(actor)) throw fail('Only a team head or an admin can allow this.', 403);
  const requestId = textOf(input.requestId);
  if (!REQUEST_ID.test(requestId)) throw fail('Please reload the page and try again.', 400);
  const reason = textOf(input.reason);
  if (!reason) throw fail('Write why the goods may leave before the call.', 400);
  if (reason.length > MAX_REASON) throw fail(`Keep the reason under ${MAX_REASON} characters.`, 400);
  const current = await orderLifeCycleRepository.findByOrder(order._id);
  if (current?.lastRequest === requestId) return view(actor, order, current);
  const fitting = isActive(await orderInstallerRepository.findByOrder(order._id));
  if (!isInLifeCycle(order, since) || isClosed(order) || !dispatchBlocked(order, current, { fitting })) {
    throw fail('Nothing is holding this order.', 409);
  }
  if (Number(input.rev) !== (current?.rev ?? 0)) throw fail(CHANGED, 409);

  const signed = { at: new Date(), by: actor._id, byName: actor.name || '' };
  const saved = await orderLifeCycleRepository.save(order._id, current?.rev ?? 0, { release: { ...signed, reason }, lastRequest: requestId }, {
    ...signed, team: teamOf(actor), action: 'release', note: reason,
  });
  if (!saved) {
    const latest = await orderLifeCycleRepository.findByOrder(order._id);
    if (latest?.lastRequest !== requestId) throw fail(CHANGED, 409);
    return view(actor, order, latest);
  }
  auditLogger.logAction(req, 'UPDATE', 'OrderLifeCycle', order._id, { action: 'release', reason });
  void refreshScreens();
  return view(actor, order, saved);
}

// ── After the handover ─────────────────────────────────────────────────────

/** GTM asked the customer how it went. Said once; a problem goes to Operations straight away. */
export async function recordFeedback(actor, orderId, input = {}, req = null) {
  const order = await loadOrder(actor, orderId, await lifeCycleSince());
  if (!mayCall(actor)) throw fail('Only GTM records what the customer said.', 403);
  const requestId = textOf(input.requestId);
  if (!REQUEST_ID.test(requestId)) throw fail('Please reload the page and try again.', 400);
  const current = await orderLifeCycleRepository.findByOrder(order._id);
  if (current?.lastRequest === requestId) return view(actor, order, current);
  const installer = await orderInstallerRepository.findByOrder(order._id);
  if (!current?.call || isClosed(order)) throw fail('There is nothing to ask on this order.', 409);
  if (current.feedback) throw fail('Somebody has already asked this customer.', 409);
  if (!isHandedOver(order, current, isActive(installer) ? installer : null)) throw fail('The customer does not have it yet.', 409);
  const result = textOf(input.result);
  if (!['good', 'problem'].includes(result)) throw fail('Choose how it went.', 400);
  const note = textOf(input.note);
  if (result === 'problem' && !note) throw fail('Write what the problem is, so Operations can sort it out.', 400);
  if (note.length > MAX_NEEDS) throw fail(`Keep it under ${MAX_NEEDS} characters.`, 400);
  if (Number(input.rev) !== current.rev) throw fail(CHANGED, 409);

  const signed = { at: new Date(), by: actor._id, byName: actor.name || '' };
  const saved = await orderLifeCycleRepository.save(order._id, current.rev, { feedback: { ...signed, result, note }, lastRequest: requestId }, {
    ...signed, team: teamOf(actor), action: 'feedback', note: [result === 'good' ? 'All good' : 'Problem', note].filter(Boolean).join(': '),
  });
  if (!saved) {
    const latest = await orderLifeCycleRepository.findByOrder(order._id);
    if (latest?.lastRequest !== requestId) throw fail(CHANGED, 409);
    return view(actor, order, latest);
  }
  auditLogger.logAction(req, 'UPDATE', 'OrderLifeCycle', order._id, { action: 'feedback', result });
  void refreshScreens();
  if (result === 'problem') void tellProblem({ actor, order, rev: saved.rev });
  return view(actor, order, saved);
}

// ── Lists ──────────────────────────────────────────────────────────────────

const row = (o) => ({
  id: idOf(o),
  orderNumber: o.orderNumber || idOf(o).slice(-8).toUpperCase(),
  createdAt: o.createdAt,
  orderStatus: o.status,
  customer: { name: o.shippingAddress?.fullName || o.user?.name || '', phone: o.shippingAddress?.phone || o.user?.phone || '' },
  city: [o.shippingAddress?.city, o.shippingAddress?.state].filter(Boolean).join(', '),
  soldBy: o.salesUser?.name || (isTeamSale(o) ? 'Our team' : 'Website'),
  items: (o.items || []).map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity}`),
});

/**
 * Customers still to be called, the longest waiting first. Every GTM member sees them all,
 * so a colleague can cover. At most MAX_SCAN orders per request, then a cursor to carry on.
 */
export async function listCalls(actor, params = {}) {
  if (!mayCall(actor)) throw fail('Not authorized.', 403);
  const since = await lifeCycleSince();
  if (!since) return { calls: [], nextCursor: null };
  const base = { status: { $in: CALL_STATUSES }, createdAt: { $gte: since }, source: { $ne: 'woocommerce' } };
  const calls = [];
  let after = decodeCursor(SORT_NAME, SORT, plainQuery(params).cursor);
  for (let scanned = 0; scanned < MAX_SCAN;) {
    const batch = await orderRepository.find(and(base, after ? afterClause(SORT, after) : null), {
      sort: { createdAt: 1, _id: 1 }, limit: SCAN_BATCH, select: ORDER_SELECT, populate: ORDER_POPULATE,
    });
    const records = new Map((await orderLifeCycleRepository.forOrders(batch.map((o) => o._id))).map((r) => [idOf(r), r]));
    for (const o of batch) {
      scanned += 1;
      after = { value: o.createdAt, id: o._id };
      if (!waiting(o, records.get(idOf(o)), { live: reachedOperations(o) }).some((w) => w.key === 'call')) continue;
      calls.push(row(o));
      if (calls.length >= PAGE_SIZE) return { calls, nextCursor: encodeCursor(SORT_NAME, SORT, o) };
    }
    if (batch.length < SCAN_BATCH) return { calls, nextCursor: null };
  }
  return { calls, nextCursor: encodeCursor(SORT_NAME, SORT, { createdAt: after.value, _id: after.id }) };
}

/** Customers who have it and were not asked yet, one bounded page of records at a time. */
export async function listFeedback(actor, params = {}) {
  if (!mayCall(actor)) throw fail('Not authorized.', 403);
  if (!await lifeCycleSince()) return { calls: [], nextCursor: null };
  const { cursor } = plainQuery(params);
  const today = istDay(new Date());
  const records = await orderLifeCycleRepository.awaitingFeedback(today, mongoose.isValidObjectId(cursor) ? cursor : null, SCAN_BATCH);
  const ids = records.map((r) => r._id);
  const [orders, installers] = await Promise.all([
    ids.length ? orderRepository.find({ _id: { $in: ids } }, { limit: ids.length, select: ORDER_SELECT, populate: ORDER_POPULATE }) : [],
    orderInstallerRepository.handovers(ids),
  ]);
  const [orderOf, installerOf] = [orders, installers].map((list) => new Map(list.map((x) => [idOf(x), x])));
  const calls = records.filter((r) => {
    const o = orderOf.get(idOf(r));
    return o && waiting(o, r, { live: reachedOperations(o), handedOver: isHandedOver(o, r, installerOf.get(idOf(r))), today }).some((w) => w.key === 'feedback');
  }).map((r) => row(orderOf.get(idOf(r))));
  return { calls, nextCursor: records.length === SCAN_BATCH ? idOf(records.at(-1)) : null };
}
