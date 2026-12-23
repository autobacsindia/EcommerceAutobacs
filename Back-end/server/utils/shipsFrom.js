/**
 * "Ships from" — where an order leaves from, in the customer's words.
 *
 * THE one source of this wording. The website, the customer app, guest tracking, emails,
 * WhatsApp and app alerts all print what these functions return, so no channel can drift.
 *
 * What customers may see is a CITY and whether it is a partner's warehouse or ours —
 * "Partner warehouse, Delhi". Never a supplier's name, address or id. Two guards:
 *   - the city must be on config/shipsFromCities.js (canonicalCity), whatever was stored;
 *   - customerShipsFrom() builds its answer from fixed words + that city, and copies
 *     nothing else off the workflow.
 *
 * Stored on the order as `workflow.shipsFrom` (a SNAPSHOT: correcting a supplier's city
 * later never rewrites an order). Each place remembers the `source` it was confirmed for
 * (the supplier's name key, or 'own'), which is internal. If procurement then changes the
 * supplier, that place no longer matches and stops being shown — the customer goes back to
 * the general wording until procurement confirms again — instead of a wrong city.
 *
 * Pure functions: no I/O. The switch is checked by the callers (services/shipsFromView.js).
 */
import { canonicalCity } from '../config/shipsFromCities.js';
import { activeParts, partsOf, nameKeyOf } from './supplierParts.js';
import { cancelledQuantityByItem } from './orderCancellation.js';
import { slabRateFor } from './deliveryFees.js';

export const NETWORK = 'our nationwide warehouse network';
export const GENERAL_FROM = 'Our nationwide warehouse network';
export const OWN_SOURCE = 'own';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const words = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** "Partner warehouse, Delhi" / "Autobacs warehouse, Kochi" ('' for a city not on the list). */
export function placeLabel({ own, city } = {}) {
  const known = canonicalCity(city);
  if (!known) return '';
  return `${own ? 'Autobacs' : 'Partner'} warehouse, ${known}`;
}

/** "Kochi, Kerala" — where it is going, from the address saved on the order. */
export function shipToLabel(address = {}) {
  const city = words(address?.city);
  const state = words(address?.state);
  return city && state && city.toLowerCase() !== state.toLowerCase() ? `${city}, ${state}` : city || state;
}

/**
 * Where one order line is being bought from right now: one entry per supplier (two parts
 * from the same supplier are one place), or our own warehouse. [] when nobody has said yet.
 */
export function lineSources(wfLine) {
  if (!wfLine || wfLine.stock === 'out_of_stock') return [];
  if (wfLine.stock === 'own_stock') return [{ source: OWN_SOURCE, own: true, supplierName: '' }];
  const out = new Map();
  for (const p of activeParts(partsOf(wfLine))) {
    const key = nameKeyOf(p.supplierName);
    // 'own' is reserved: a supplier literally named that must never read as our warehouse.
    if (key) out.set(`s:${key}`, { source: `s:${key}`, own: false, supplierName: p.supplierName });
  }
  return [...out.values()];
}

/** The confirmed place for one source of a line, or null (never confirmed, or the supplier changed). */
export function confirmedPlace(shipsFrom, itemId, source) {
  const line = (shipsFrom?.lines || []).find((l) => idOf(l.itemId) === idOf(itemId));
  return (line?.places || []).find((p) => p.source === source) || null;
}

/**
 * What is confirmed for the order as it stands: the distinct places customers may read,
 * the place(s) of each item, and whether any item is still to be confirmed. Cancelled
 * items are left out.
 */
export function confirmedPlaces(order) {
  const snapshot = order?.workflow?.shipsFrom;
  const wfLines = new Map((order?.workflow?.lines || []).map((l) => [idOf(l.itemId), l]));
  const cancelled = cancelledQuantityByItem(order);
  const places = [];
  const items = [];
  let pending = false;
  for (const item of order?.items || []) {
    const id = idOf(item._id);
    if ((item.quantity || 0) - (cancelled.get(id) || 0) <= 0) continue;
    const sources = lineSources(wfLines.get(id));
    const labels = [...new Set(sources.map((s) => {
      const p = confirmedPlace(snapshot, id, s.source);
      return p ? placeLabel({ own: s.own, city: p.city }) : '';
    }))];
    if (!sources.length || labels.includes('')) pending = true;
    const known = labels.filter(Boolean);
    known.forEach((l) => { if (!places.includes(l)) places.push(l); });
    items.push({ itemId: id, places: known });
  }
  return { places, items, pending };
}

const SHOWS_GENERAL = new Set(['awaiting_payment', 'processing']);
const SHOWS_CONFIRMED = new Set([...SHOWS_GENERAL, 'shipped', 'delivered']);

/** "A", "A and B", "A, B and C". */
export const joinPlaces = (list, sep = '; ') => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(sep)} and ${list.at(-1)}`);

/**
 * The customer's "Ships from / Ships to" block, or null when there is nothing true to say
 * (cancelled, returned, refunded; or already sent without a city ever being confirmed).
 */
export function customerShipsFrom(order) {
  if (!order || !SHOWS_CONFIRMED.has(order.status) || order.paymentStatus === 'refunded') return null;
  const { places, items, pending } = confirmedPlaces(order);
  const to = shipToLabel(order.shippingAddress);
  if (!places.length) {
    if (!SHOWS_GENERAL.has(order.status)) return null;
    return {
      confirmed: false,
      from: GENERAL_FROM,
      to,
      note: `Your order ships through ${NETWORK}. The city appears here once our team confirms it.`,
    };
  }
  const several = places.length > 1;
  const note = [
    several ? 'Your items ship from different places, so they may arrive on different days.' : '',
    pending ? `${several ? 'The other items ship' : 'The rest of your order ships'} through ${NETWORK}.` : '',
  ].filter(Boolean).join(' ');
  return {
    confirmed: true,
    from: joinPlaces(places),
    to,
    note,
    // Which item leaves from where — only when it is not the same for every item.
    ...(several || pending ? { items: items.map((i) => ({ itemId: i.itemId, from: joinPlaces(i.places) || GENERAL_FROM })) } : {}),
  };
}

/**
 * Does the distance to the PIN change what THIS basket is charged for shipping? Only when
 * the rate card's bands really differ for it: the bands exist but may all hold one rate.
 */
export function distanceChangesCharge(fees, card) {
  const bands = card?.distanceBands || [];
  if (!fees?.mode || !bands.length) return false;
  const charge = (band) => (fees.mode === 'courier'
    ? slabRateFor(band, card)
    : Math.max(card.freight.minimum, fees.chargedKg * band.ratePerKg));
  return new Set(bands.map(charge)).size > 1;
}

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Before the order is placed, once the PIN is known: ships from / ships to, and why
 * delivery costs what it does. Words only — every figure is the quote's own, and each
 * sentence is said only when it is true of this basket:
 *   ₹0 (fees off, or waived by an offer) → no explanation of a charge that is not there;
 *   "distance"        → only when the distance changes this basket's charge;
 *   remote-area fee   → only when it is charged; "can be higher" only when one exists.
 *
 * @param {{ deliveryFees: object|null, shippingCost: number }} quote
 * @param {{ pin: string|null, card?: object }} ctx
 */
export function quoteShipsFrom(quote, { pin, card } = {}) {
  if (!pin) return null;
  const fees = quote?.deliveryFees && !quote.deliveryFees.needsPin ? quote.deliveryFees : null;
  const to = [fees?.place?.district, fees?.place?.state].map(words).filter(Boolean).join(', ') || `PIN ${pin}`;
  const said = [`Your order ships through ${NETWORK}. You will see the city on your order once our team confirms it.`];
  if (!(quote?.shippingCost > 0) || !fees) {
    said.push('There is no delivery charge on this order.');
  } else {
    const line = (code) => fees.lines.find((l) => l.code === code)?.amount || 0;
    const parts = ['size', 'weight', ...(line('payment') > 0 ? ['value'] : [])];
    const distance = distanceChangesCharge(fees, card);
    said.push(`The delivery charge depends on the ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)} of your items${distance ? ', and on how far your PIN code is' : ''}.`);
    if (line('remote') > 0) said.push(`It includes a ${rupees(line('remote'))} remote area fee for your PIN code.`);
    else if (card?.remoteAreaFee > 0) said.push('Some remote PIN codes cost more.');
    said.push('The charge stays the same whichever of our warehouses your order ships from.');
  }
  return { from: GENERAL_FROM, to, note: said.join(' ') };
}

// ── Telling the customer once procurement has confirmed ───────────────────────────

export const SHIPS_FROM_EVENT = 'ships_from';

/** The line under "Ships from" in the order-confirmed email. */
export const confirmationNote = (info) => (!info ? '' : info.confirmed
  ? info.note
  : `Your order ships through ${NETWORK}. We'll tell you the city as soon as our team confirms it.`);

/** "Partner warehouse, Delhi" inside a sentence: "our partner warehouse in Delhi". */
const placeInWords = (label) => {
  const [kind, city] = label.split(', ');
  return `${kind === 'Partner warehouse' ? 'our partner warehouse' : 'our own warehouse'} in ${city}`;
};

/**
 * The message about ONE confirm (`occurrence` = the order's noticeRev when it was queued),
 * or null when that is no longer what is true: corrected since, the supplier changed, the
 * order cancelled, refunded or already sent. Email, WhatsApp and app alerts all use
 * `sentence`, so they say the same thing.
 *
 * "now" (a correction) is only said to a customer who really was sent an earlier one.
 */
export function shipsFromNotice(order, occurrence) {
  const snapshot = order?.workflow?.shipsFrom;
  if (order?.status !== 'processing' || order.paymentStatus === 'refunded') return null;
  if (!snapshot?.noticeRev || String(snapshot.noticeRev) !== String(occurrence)) return null;
  const { places, pending } = confirmedPlaces(order);
  const told = snapshot.noticePlaces || [];
  if (!places.length || places.length !== told.length || !places.every((p) => told.includes(p))) return null;

  const sentBefore = [...(order.notifiedStatuses || []), ...(order.whatsappNotified || [])]
    .some((k) => k.startsWith(`${SHIPS_FROM_EVENT}:`) && Number(k.split(':')[1]) < snapshot.noticeRev);
  const isUpdate = !!snapshot.noticeIsUpdate && sentBefore;
  const { from, to, note } = customerShipsFrom(order);
  const where = joinPlaces(places.map(placeInWords), ', ');
  // WhatsApp's one-line form: a template variable cannot hold a second sentence.
  const line = pending ? `${from} (other items through ${NETWORK})` : from;
  return { isUpdate, from, to, note, where, line, sentence: `will ${isUpdate ? 'now ' : ''}ship from ${where}` };
}
