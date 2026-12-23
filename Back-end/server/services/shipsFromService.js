/**
 * Procurement confirms where an order ships from.
 *
 * Choosing a supplier never tells the customer anything: a wrong pick would. The city is
 * filled in from the supplier, and only this confirm makes it the order's.
 *
 *   - procurement (and the admin) only, while the order is being prepared and the item
 *     has not left;
 *   - the city comes from the fixed list (config/shipsFromCities.js) — never free text;
 *   - the caller says which supplier it is confirming, so a supplier changed in another
 *     tab a moment ago is refused, not confirmed with the old one's city;
 *   - compare-and-set on `rev`: two people (or a double click) cannot both land;
 *   - `noticeRev` moves only when what the CUSTOMER reads changes, which is what the
 *     messages are keyed on: same city again, or a new supplier in the same city, is silent.
 */
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import { canonicalCity } from '../config/shipsFromCities.js';
import { OWN_SOURCE, confirmedPlace, confirmedPlaces, joinPlaces, lineSources } from '../utils/shipsFrom.js';
import { nameKeyOf } from '../utils/supplierParts.js';
import { notSettableReason, settableLines, shipsFromOn } from './shipsFromView.js';
import { onShipsFromConfirmed } from './orderProgressService.js';
import { canViewWorkflowOrder, getOrder, workflowCan, workflowEvent, WORKFLOW_RACE } from './teamWorkflowService.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** Same places, whatever the order they are listed in. */
const samePlaces = (a = [], b = []) => a.length === b.length && a.every((p) => b.includes(p));

/** The order's places after this confirm: what was right before, with the chosen ones on top. */
function mergedLines(order, chosen) {
  const snapshot = order.workflow.shipsFrom;
  return (order.workflow.lines || []).map((l) => {
    const id = idOf(l.itemId);
    const places = lineSources(l).map((s) => {
      const city = chosen.get(`${id}|${s.source}`) || confirmedPlace(snapshot, id, s.source)?.city;
      return city ? { source: s.source, city } : null;
    }).filter(Boolean);
    return { itemId: l.itemId, places };
  }).filter((l) => l.places.length);
}

/**
 * @param {{ rev?: number|null, places: { itemId: string, own?: boolean, supplierName?: string, city: string }[] }} input
 */
export async function confirmShipsFrom(actor, orderId, { rev = null, places = [] } = {}, req) {
  if (!workflowCan.procurement(actor)) throw fail('Only the procurement team can set where an order ships from.', 403);
  if (!(await shipsFromOn())) throw fail('Ships-from information is switched off.', 409);
  const order = await orderRepository.findForWorkflow(orderId);
  if (!order || !canViewWorkflowOrder(actor, order)) throw fail('Order not found.', 404);
  const reason = notSettableReason(order);
  if (reason) throw fail(reason, 409);

  const lines = new Map(settableLines(order).map((l) => [l.itemId, l]));
  const names = new Map((order.items || []).map((i) => [idOf(i._id), i.name]));
  const chosen = new Map();
  for (const p of places) {
    const line = lines.get(String(p.itemId));
    if (!line) throw fail(`${names.get(String(p.itemId)) || 'That item'} has already been sent or cancelled. Refresh and try again.`, 409);
    const source = p.own ? OWN_SOURCE : `s:${nameKeyOf(p.supplierName)}`;
    if (!line.sources.some((s) => s.source === source)) {
      throw fail(`The supplier for ${names.get(line.itemId)} was changed. Refresh and check the city again.`, 409);
    }
    const city = canonicalCity(p.city);
    if (!city) throw fail('Choose the city from the list.', 400);
    chosen.set(`${line.itemId}|${source}`, city);
  }

  const before = order.workflow.shipsFrom || null;
  const nextLines = mergedLines(order, chosen);
  const unchanged = before && [...chosen].every(([k, city]) => {
    const [itemId, source] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    return confirmedPlace(before, itemId, source)?.city === city;
  });
  // A double click, or the same answer again: nothing to record and nobody to tell.
  if (unchanged) return getOrder(actor, orderId);
  // Someone else confirmed since this screen was opened.
  if ((before?.rev ?? null) !== (rev ?? null)) throw fail(WORKFLOW_RACE, 409);

  const now = new Date();
  const nextRev = (before?.rev ?? 0) + 1;
  const draft = { ...order, workflow: { ...order.workflow, shipsFrom: { lines: nextLines } } };
  const told = before?.noticePlaces || [];
  const { places: reads } = confirmedPlaces(draft);
  const news = !samePlaces(reads, told);
  const shipsFrom = {
    rev: nextRev,
    lines: nextLines,
    confirmedAt: now,
    confirmedBy: actor._id,
    confirmedByName: actor.name || '',
    ...(news
      ? { noticeRev: nextRev, noticeAt: now, noticePlaces: reads, noticeIsUpdate: told.some((p) => !reads.includes(p)) }
      : {
        noticeRev: before?.noticeRev, noticeAt: before?.noticeAt, noticePlaces: told, noticeIsUpdate: before?.noticeIsUpdate,
      }),
  };
  const saved = await orderRepository.saveShipsFromIf(orderId, before?.rev ?? null, shipsFrom, workflowEvent(actor, 'ships_from_confirmed', {
    note: joinPlaces(reads).slice(0, 500),
  }));
  if (!saved) throw fail(WORKFLOW_RACE, 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', orderId, { change: 'ships_from_confirmed', places: reads, customerTold: news });
  // Best-effort: a queue outage never fails the click (the progress sweep finds it later).
  if (news && reads.length) onShipsFromConfirmed(orderId, nextRev);
  return getOrder(actor, orderId);
}
