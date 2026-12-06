import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import repo from '../repositories/importShipmentRepository.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { and, keysetPage, plainQuery } from '../utils/listQuery.js';
import { putPrivateAsset, deletePrivateAsset, readPrivateAsset } from './storage/privateUploads.js';
import { checkAttachments } from './storage/attachmentCheck.js';
import auditLogger from './auditLogger.js';

/**
 * The import tracker (models/ImportShipment.js): where an overseas purchase is
 * between the supplier and us / the customer.
 *
 *   Who        procurement and the admin move it; accounts, operations and GTM
 *              (sales) see it. A correction (moving back) is the admin's or the
 *              procurement head's, with a reason.
 *   Never      writes the order, its payment or the payment request. "Dispatched"
 *              and "Delivered" for an order's items come from that order's parcels
 *              (the existing dispatch / courier flow) and are synced in on read.
 */

export const STAGES = Object.freeze([
  'purchased', 'export_clearance', 'departed', 'in_transit', 'arrived_india', 'customs',
  'in_storage', 'dispatched', 'delivered',
]);
export const STAGE_LABELS = Object.freeze({
  purchased: 'Purchased from supplier',
  export_clearance: 'Export clearance',
  departed: 'Departed',
  in_transit: 'In transit',
  arrived_india: 'Arrived in India',
  customs: 'Indian customs clearance',
  in_storage: 'At our storage',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
});
export const MODES = Object.freeze(['air', 'sea']);
const RANK = Object.freeze(Object.fromEntries(STAGES.map((s, i) => [s, i])));
// From "departed" on, it must say how it travels.
const NEEDS_MODE = RANK.departed;
// Read from the order's own parcels when the request is for an order's items.
const FROM_ORDER = new Set(['dispatched', 'delivered']);
const VIEW_TEAMS = new Set([STAFF_TEAMS.PROCUREMENT, STAFF_TEAMS.ACCOUNTS, STAFF_TEAMS.OPERATIONS, 'sales']);
const PAGE_SIZE = 25;
const SORTS = Object.freeze({ newest: { field: 'createdAt', dir: -1, type: 'date' } });
const FILES_FOLDER = 'import-shipments'; // PRIVATE (storage/assetScope.js)

/** Fire and forget: the audit log never blocks or breaks a move. */
const audit = (req, action, id, details) => {
  if (!req) return;
  Promise.resolve(auditLogger.logAction(req, action, 'ImportShipment', id, details)).catch(() => {});
};
const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));

// ── Who ───────────────────────────────────────────────────────────────────────

const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const onProcurement = (u) => isActiveStaff(u) && u.staff.team === STAFF_TEAMS.PROCUREMENT;
export const mayView = (u) => isAdmin(u) || (isActiveStaff(u) && VIEW_TEAMS.has(u.staff.team));
export const mayUpdate = (u) => isAdmin(u) || onProcurement(u);
export const mayCorrect = (u) => isAdmin(u) || (onProcurement(u) && u.staff.isHead === true);
const roleOf = (u) => (isAdmin(u) ? 'admin' : u?.staff?.team || '');

function mustView(u) { if (!mayView(u)) throw fail('Not authorized.', 403); }
function mustUpdate(u) { if (!mayUpdate(u)) throw fail('Only procurement updates an import shipment.', 403); }

// ── Rules (pure, exported for tests) ──────────────────────────────────────────

const linkedToOrder = (s) => Boolean(s.order) && (s.itemIds || []).length > 0;

/**
 * The destination after moving to `stage`: storage / customer are chosen by the step
 * after customs; before it, none yet.
 */
export function destinationFor(stage, current = '') {
  if (stage === 'in_storage') return 'storage';
  if (FROM_ORDER.has(stage)) return current || 'customer';
  return '';
}

/**
 * Why `shipment` may not move forward to `to` by hand, or null. Forward only (a later
 * stage; skipping ahead is allowed — nobody may have clicked "In transit"). Storage
 * cannot come after a straight-to-customer dispatch, and an order's items are
 * dispatched / delivered from the order, not here.
 */
export function forwardProblem(shipment, to, { mode } = {}) {
  if (!(to in RANK)) return 'Unknown stage.';
  if (RANK[to] <= RANK[shipment.stage]) return `It is already at "${STAGE_LABELS[shipment.stage]}". Moving back is a correction.`;
  if (to === 'in_storage' && shipment.destination === 'customer') return 'It was sent straight to the customer.';
  if (FROM_ORDER.has(to) && linkedToOrder(shipment)) {
    return 'This item is dispatched from its order page — the tracker follows the order\'s parcel.';
  }
  if (RANK[to] >= NEEDS_MODE && !MODES.includes(mode || shipment.mode)) return 'Choose Air or Sea first.';
  return null;
}

/** The stages this viewer may move it to next, for the buttons. */
export function nextStages(shipment, viewer) {
  if (!mayUpdate(viewer)) return [];
  return STAGES.filter((s) => !forwardProblem(shipment, s, { mode: MODES[0] }));
}

/**
 * What the order's own parcels say about these items: 'delivered' when every item is
 * in a delivered parcel, 'dispatched' when any is in a shipped / delivered one, else
 * null — with when.
 */
export function stageFromOrder(order, itemIds) {
  const ids = new Set((itemIds || []).map(String));
  if (!order || !ids.size) return null;
  const moving = (order.shipments || []).filter((p) => ['shipped', 'delivered'].includes(p?.status)
    && (p.lines || []).some((l) => ids.has(String(l.itemId))));
  if (!moving.length) return null;
  const deliveredIds = new Set(moving.filter((p) => p.status === 'delivered').flatMap((p) => (p.lines || []).map((l) => String(l.itemId))));
  const latest = (dates) => dates.filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || new Date();
  if ([...ids].every((id) => deliveredIds.has(id))) {
    return { stage: 'delivered', at: latest(moving.map((p) => p.deliveredAt || p.shippedAt)) };
  }
  return { stage: 'dispatched', at: latest(moving.map((p) => p.shippedAt)) };
}

// ── Shape ─────────────────────────────────────────────────────────────────────

/** What the panel shows. No supplier, no money: those stay on the payment request. */
export function shape(s, viewer) {
  return {
    id: idOf(s._id),
    requestId: idOf(s.paymentRequest),
    number: s.number,
    order: s.order ? { id: idOf(s.order), number: s.orderNumber || '' } : null,
    itemNames: s.itemNames || [],
    mode: s.mode || '',
    trackingNumber: s.trackingNumber || '',
    carrier: s.carrier || '',
    stage: s.stage,
    stageLabel: STAGE_LABELS[s.stage] || s.stage,
    stageAt: s.stageAt,
    destination: s.destination || '',
    followsOrder: linkedToOrder(s),
    rev: s.rev || 0,
    history: (s.history || []).map((h) => ({
      id: idOf(h._id), stage: h.stage, stageLabel: STAGE_LABELS[h.stage] || h.stage, from: h.from || '',
      at: h.at, byName: h.byName || '', role: h.role || '', note: h.note || '', source: h.source,
      file: h.file ? { id: idOf(h.file._id), name: h.file.name || 'file', contentType: h.file.contentType } : null,
    })),
    nextStages: nextStages(s, viewer),
    can: { update: mayUpdate(viewer), correct: mayCorrect(viewer) && !(linkedToOrder(s) && FROM_ORDER.has(s.stage)) },
    createdAt: s.createdAt,
  };
}

/** The badge a list row carries. */
export const summaryOf = (s) => ({
  id: idOf(s._id), stage: s.stage, stageLabel: STAGE_LABELS[s.stage] || s.stage, mode: s.mode || '', destination: s.destination || '',
});

// ── Sync from the order's parcels ─────────────────────────────────────────────

/**
 * Brings trackers for an order's items up to what the order's parcels say (forward
 * only, compare-and-set on rev so two readers write it once). Returns the rows, updated.
 */
async function syncFromOrders(rows) {
  const behind = rows.filter((s) => linkedToOrder(s) && s.stage !== 'delivered');
  if (!behind.length) return rows;
  const orders = await repo.orderParcels([...new Set(behind.map((s) => idOf(s.order)))]);
  const byId = new Map(orders.map((o) => [idOf(o._id), o]));
  const out = new Map();
  await Promise.all(behind.map(async (s) => {
    const seen = stageFromOrder(byId.get(idOf(s.order)), s.itemIds);
    if (!seen || RANK[seen.stage] <= RANK[s.stage]) return;
    const updated = await repo.updateAtRev(s._id, s.rev || 0, {
      $set: { stage: seen.stage, stageAt: seen.at, destination: destinationFor(seen.stage, s.destination) },
      $push: { history: { stage: seen.stage, from: s.stage, at: seen.at, source: 'order', note: 'From the order\'s parcel' } },
    });
    if (updated) out.set(idOf(s._id), updated);
  }));
  return rows.map((s) => out.get(idOf(s._id)) || s);
}

// ── Reads ─────────────────────────────────────────────────────────────────────

async function load(id) {
  if (!isId(id)) throw fail('Import shipment not found.', 404);
  const s = await repo.findById(id);
  if (!s) throw fail('Import shipment not found.', 404);
  return s;
}

export async function get(actor, id) {
  mustView(actor);
  const [s] = await syncFromOrders([await load(id)]);
  return shape(s, actor);
}

/** The tracker list: all, or one stage; newest first, 25 a page (keyset). */
export async function list(actor, params = {}) {
  mustView(actor);
  const f = plainQuery(params);
  if (f.stage && !(f.stage in RANK)) throw fail('Unknown stage.');
  const { items, ...page } = await keysetPage({
    query: and(f.stage ? { stage: f.stage } : null, f.mode && MODES.includes(f.mode) ? { mode: f.mode } : null),
    sorts: SORTS,
    sortName: 'newest',
    cursor: f.cursor,
    pageSize: PAGE_SIZE,
    find: repo.page,
  });
  const synced = await syncFromOrders(items);
  return {
    ...page,
    shipments: synced.map((s) => {
      const { history: _history, ...row } = shape({ ...s, history: [] }, actor); // lists carry no history
      return row;
    }),
    stages: stageOptions(),
  };
}

export const stageOptions = () => STAGES.map((value) => ({ value, label: STAGE_LABELS[value] }));

/** Trackers for one order (staff order page, next to each item's PR row). */
export async function forOrder(actor, orderId) {
  if (!mayView(actor) || !isId(orderId)) return [];
  const rows = await repo.findForOrder(new mongoose.Types.ObjectId(orderId), 50);
  return (await syncFromOrders(rows)).map((s) => shape(s, actor));
}

/**
 * List badges: the tracker summary for each of these payment requests, keyed by
 * request id. One indexed `$in` read (the unique paymentRequest index). Empty for
 * someone who may not see trackers.
 */
export async function summariesFor(actor, requestIds = []) {
  const ids = [...new Set(requestIds.map(String))].filter(isId);
  if (!mayView(actor) || !ids.length) return new Map();
  const rows = await repo.findForRequests(ids.map((i) => new mongoose.Types.ObjectId(i)));
  return new Map(rows.map((s) => [idOf(s.paymentRequest), summaryOf(s)]));
}

/**
 * The customer's one friendly line, or null: 'abroad' while it travels to India,
 * 'customs' while it clears customs. Never a supplier, a cost or a stage list.
 */
export async function customerNote(orderId) {
  if (!isId(orderId)) return null;
  const rows = await repo.stagesForOrder(new mongoose.Types.ObjectId(orderId), 50);
  if (rows.some((s) => RANK[s.stage] < RANK.arrived_india)) return 'abroad';
  if (rows.some((s) => s.stage === 'arrived_india' || s.stage === 'customs')) return 'customs';
  return null;
}

export async function getFile(actor, id, fileId) {
  mustView(actor);
  const s = await load(id);
  const h = (s.history || []).find((e) => e.file && idOf(e.file._id) === String(fileId));
  if (!h) throw fail('File not found.', 404);
  const buffer = await readPrivateAsset(h.file, async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`File fetch failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
  return { buffer, contentType: h.file.contentType, name: h.file.name || `${s.number}-import` };
}

// ── Writes ────────────────────────────────────────────────────────────────────

// Control characters (tabs, newlines, NULs) become spaces: notes are one line.
const cleanText = (v, max) => [...String(v ?? '')].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').trim().slice(0, max);
function cleanDetails(input = {}) {
  const out = {};
  if (input.mode !== undefined) {
    const m = String(input.mode || '');
    if (m && !MODES.includes(m)) throw fail('Mode is Air or Sea.');
    out.mode = m;
  }
  if (input.trackingNumber !== undefined) out.trackingNumber = cleanText(input.trackingNumber, 80);
  if (input.carrier !== undefined) out.carrier = cleanText(input.carrier, 80);
  return out;
}

async function storeFile(file) {
  if (!file?.buffer?.length) return null;
  const [c] = checkAttachments([file], { noun: 'file', max: 1 });
  const ref = await putPrivateAsset({
    buffer: c.file.buffer,
    folder: FILES_FOLDER,
    basename: `stage-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${c.ext}`,
    contentType: c.contentType,
    cloudinaryPrivate: true,
  });
  return { publicId: ref.publicId, provider: ref.provider, name: c.name, contentType: c.contentType, bytes: ref.bytes };
}
const dropFile = (f) => (f ? deletePrivateAsset({ publicId: f.publicId, provider: f.provider }).catch(() => {}) : null);

const entry = (actor, stage, from, source, note = '', file = null) => ({
  stage, from, at: new Date(), by: actor._id, byName: actor.name || '', role: roleOf(actor), note: cleanText(note, 1000), source, file,
});

/** Which records can be imports: procurement's supplier payments and procurement's own (foreign) expenses. */
const importable = (r) => (r.kind === 'supplier' || r.team === STAFF_TEAMS.PROCUREMENT) && !['cancelled', 'declined'].includes(r.status);

/**
 * Marks a procurement record as an import and starts its tracker at "Purchased from
 * supplier". Once only: a second call (double click) returns the same tracker.
 */
export async function start(actor, requestId, input = {}, req) {
  mustUpdate(actor);
  if (!isId(requestId)) throw fail('Payment request not found.', 404);
  const r = await repo.findRequest(requestId);
  if (!r) throw fail('Payment request not found.', 404);
  if (!importable(r)) throw fail('Only a live procurement record can be tracked as an import.');
  const existing = await repo.findByRequest(r._id);
  if (existing) return shape(existing, actor);
  const details = cleanDetails(input);
  const now = new Date();
  try {
    const s = await repo.create({
      paymentRequest: r._id, number: r.number,
      order: r.order || null, orderNumber: r.orderNumber || '', itemIds: r.itemIds || [], itemNames: r.itemNames || [],
      ...details, stage: 'purchased', stageAt: now, destination: '', createdBy: actor._id,
      history: [{ ...entry(actor, 'purchased', '', 'start', input.note), at: now }],
    });
    audit(req, 'CREATE', s._id, { number: r.number });
    return shape(s, actor);
  } catch (err) {
    if (err?.code === 11000) return shape(await repo.findByRequest(r._id), actor);
    throw err;
  }
}

/** Compare-and-set on `rev`: a stale screen or a double click fails with 409 instead of landing twice. */
async function write(s, rev, update) {
  if (rev !== undefined && rev !== null && rev !== '' && Number(rev) !== (s.rev || 0)) {
    throw fail('Someone updated this shipment just now — check it again.', 409);
  }
  const done = await repo.updateAtRev(s._id, s.rev || 0, update);
  if (!done) throw fail('Someone updated this shipment just now — check it again.', 409);
  return done;
}

/**
 * Moves it forward to `stage` (with an optional note and file). Mode / tracking /
 * carrier may be sent along (e.g. "Departed, by Air, AWB 123").
 */
export async function advance(actor, id, input = {}, file = null, req) {
  mustUpdate(actor);
  const [s] = await syncFromOrders([await load(id)]);
  const details = cleanDetails(input);
  const to = String(input.stage || '');
  const problem = forwardProblem(s, to, { mode: details.mode });
  if (problem) throw fail(problem, to in RANK && RANK[to] <= RANK[s.stage] ? 409 : 400);
  const stored = await storeFile(file);
  try {
    const done = await write(s, input.rev, {
      $set: { ...details, stage: to, stageAt: new Date(), destination: destinationFor(to, s.destination) },
      $push: { history: entry(actor, to, s.stage, 'manual', input.note, stored) },
    });
    audit(req, 'UPDATE', s._id, { number: s.number, from: s.stage, to });
    return shape(done, actor);
  } catch (err) {
    await dropFile(stored);
    throw err;
  }
}

/**
 * A correction: any other stage (usually back), by the admin or the procurement head,
 * with a reason. Not onto / off the order-driven dispatched / delivered of an order's items.
 */
export async function correct(actor, id, input = {}, req) {
  if (!mayCorrect(actor)) throw fail('Only the admin or the procurement head corrects a stage.', 403);
  const s = await load(id);
  const to = String(input.stage || '');
  const reason = cleanText(input.reason, 1000);
  if (!(to in RANK)) throw fail('Unknown stage.');
  if (to === s.stage) throw fail('It is already at that stage.');
  if (reason.length < 3) throw fail('Say why the stage is being corrected.');
  if (linkedToOrder(s) && (FROM_ORDER.has(to) || FROM_ORDER.has(s.stage))) {
    throw fail('Dispatch and delivery of an order\'s items follow the order\'s parcels — change them there.');
  }
  const details = cleanDetails(input);
  if (RANK[to] >= NEEDS_MODE && !MODES.includes(details.mode || s.mode)) throw fail('Choose Air or Sea first.');
  const destination = to === 'in_storage' ? 'storage' : FROM_ORDER.has(to) ? (s.destination || 'customer') : '';
  const done = await write(s, input.rev, {
    $set: { ...details, stage: to, stageAt: new Date(), destination },
    $push: { history: entry(actor, to, s.stage, 'correction', reason) },
  });
  audit(req, 'UPDATE', s._id, { number: s.number, from: s.stage, to, correction: true });
  return shape(done, actor);
}

/** Mode / tracking (AWB / BL) / carrier, any time. Kept in the history. */
export async function updateDetails(actor, id, input = {}) {
  mustUpdate(actor);
  const s = await load(id);
  const details = cleanDetails(input);
  if (!Object.keys(details).length) return shape(s, actor);
  if (details.mode === '' && RANK[s.stage] >= NEEDS_MODE) throw fail('It has departed — Air or Sea is needed.');
  const changed = Object.entries(details).filter(([k, v]) => (s[k] || '') !== v);
  if (!changed.length) return shape(s, actor);
  const LABEL = { mode: 'Mode', trackingNumber: 'Tracking', carrier: 'Carrier' };
  const note = changed.map(([k, v]) => `${LABEL[k]}: ${v || '—'}`).join(' · ');
  const done = await write(s, input.rev, {
    $set: details,
    $push: { history: entry(actor, s.stage, s.stage, 'details', note) },
  });
  return shape(done, actor);
}

export default {
  STAGES, STAGE_LABELS, MODES, mayView, mayUpdate, mayCorrect, forwardProblem, nextStages, stageFromOrder, destinationFor,
  shape, summaryOf, get, list, forOrder, summariesFor, customerNote, getFile, start, advance, correct, updateDetails, stageOptions,
};
