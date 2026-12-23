/**
 * "Ships from" for the people looking at an order: the customer's block and the team
 * panel's. Reads only — confirming is services/shipsFromService.js. The words are
 * utils/shipsFrom.js.
 *
 * The switch (storefront / ships-from) is checked HERE, on the server. While it is off
 * these answer null, so the website and the app — which only print what they are sent —
 * look exactly as before, whatever version they are.
 */
import { isFeatureOn } from './featureFlagService.js';
import supplierRepository from '../repositories/supplierRepository.js';
import { companyInfo } from '../config/company.js';
import { canonicalCity } from '../config/shipsFromCities.js';
import { STAGE, STAGE_LABELS, workflowView } from '../utils/teamWorkflow.js';
import { getRateCard, normalizePin } from './deliveryFeeService.js';
import { confirmedPlace, customerShipsFrom, lineSources, placeLabel, quoteShipsFrom } from '../utils/shipsFrom.js';
import { nameKeyOf } from '../utils/supplierParts.js';

export const shipsFromOn = () => isFeatureOn('storefront', 'ships-from');

/** The customer's block, or null (switched off, or nothing true to say). */
export const shipsFromForCustomer = async (order) => ((await shipsFromOn()) ? customerShipsFrom(order) : null);

/**
 * Cart / checkout, once the PIN is known: the words beside the delivery charge, or null.
 * Words only, so a failure here must never cost the customer their price.
 */
export async function shipsFromForQuote(quote, deliveryPin) {
  try {
    const pin = normalizePin(deliveryPin);
    if (!pin || !(await shipsFromOn())) return null;
    return quoteShipsFrom(quote, { pin, card: quote.deliveryFees ? await getRateCard() : null });
  } catch (err) {
    console.error('[ShipsFrom] quote wording failed:', err.message);
    return null;
  }
}

/** Stages where an item has not left yet, so its city can still be set or corrected. */
const SETTABLE = new Set([STAGE.STOCK_CHECK, STAGE.TO_SHIP, STAGE.PAYMENT_PENDING, STAGE.WITH_SUPPLIER, STAGE.OWN_STOCK]);

/** Why this order's city can't be set, in words ('' when it can). */
export function notSettableReason(order) {
  if (!order?.workflow?.enteredAt) return 'This order is not with the teams yet.';
  if (order.paymentStatus === 'refunded') return 'This order was refunded.';
  if (order.status !== 'processing') return `This order is ${order.status.replace(/_/g, ' ')} — where it ships from can no longer be changed.`;
  return '';
}

/** Lines whose city can still be set: [{ itemId, stage, sources }]. */
export function settableLines(order) {
  if (notSettableReason(order)) return [];
  return (workflowView(order)?.lines || [])
    .filter((l) => SETTABLE.has(l.stage))
    .map((l) => ({ itemId: l.itemId, stage: l.stage, sources: lineSources(l) }));
}

/**
 * The team panel's "Ships from" card, or null while switched off or not in the workflow.
 * Each item's place(s) with the city to start from: the one confirmed, else the
 * supplier's saved city, else (our warehouse) the company's.
 */
export async function staffShipsFrom(order, { canConfirm = false } = {}) {
  if (!order?.workflow?.enteredAt || !(await shipsFromOn())) return null;
  const snapshot = order.workflow.shipsFrom || null;
  const settable = new Map(settableLines(order).map((l) => [l.itemId, l]));
  const view = (workflowView(order)?.lines || []).filter((l) => l.stage !== STAGE.CANCELLED && l.stage !== STAGE.RETURNED);

  const keys = [...new Set(view.flatMap((l) => lineSources(l)).filter((s) => !s.own).map((s) => nameKeyOf(s.supplierName)))];
  let saved = new Map();
  try {
    saved = await supplierRepository.shipsFromCities(keys);
  } catch (err) {
    // Only the prefill is lost; procurement can still pick the city.
    console.error('[ShipsFrom] could not read suppliers\' cities:', err.message);
  }

  return {
    rev: snapshot?.rev ?? null,
    canConfirm: canConfirm && settable.size > 0,
    reason: notSettableReason(order),
    confirmedAt: snapshot?.confirmedAt || null,
    confirmedBy: snapshot?.confirmedByName || '',
    // Exactly what the customer reads now.
    customer: customerShipsFrom(order),
    lines: view.map((l) => ({
      itemId: l.itemId,
      settable: settable.has(l.itemId),
      stageLabel: STAGE_LABELS[l.stage],
      places: lineSources(l).map((s) => {
        const confirmed = canonicalCity(confirmedPlace(snapshot, l.itemId, s.source)?.city);
        const suggested = s.own ? canonicalCity(companyInfo.city) : canonicalCity(saved.get(nameKeyOf(s.supplierName)));
        return {
          own: s.own,
          supplierName: s.supplierName,
          confirmedCity: confirmed,
          suggestedCity: suggested,
          label: placeLabel({ own: s.own, city: confirmed }),
        };
      }),
    })),
  };
}
