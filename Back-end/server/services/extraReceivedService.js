/**
 * Money already received outside the website (owner, 2026-12-03).
 *
 * The customer has paid an extra amount by UPI / bank, straight to us. The Admin, the
 * Marketing head or Accounts records it on the order with a screenshot and a reason. There
 * is no approval step: the entry is born 'paid' (an OrderExtraCharge with paidVia
 * 'received_outside'), so every total that already adds paid extras — order header,
 * lists, revenue reports, the customer's order page — includes it with no new formula.
 *
 * ORDERS ARE IMMUTABLE FINANCIAL RECORDS: nothing here touches the Order. A price
 * change names one product line, and the order is SHOWN with that line at the new
 * price (utils/extraCharge.js linePricesWithExtras) — derived, never written back.
 * The same three people may EDIT an entry (every change in its history) or VOID a
 * wrong one with a reason; nothing is ever deleted.
 *
 * Roav Points: the seller earns on it at the order's own rate (incentives/
 * ledgerService.js extraEarnRows), and loses them on void or refund. The sweep does
 * that; this file only nudges it to run now.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import bankTransferRepository from '../repositories/bankTransferRepository.js';
import userRepository from '../repositories/userRepository.js';
import { putPrivateAsset, deletePrivateAsset, readPrivateAsset } from './storage/privateUploads.js';
import { checkAttachments } from './storage/attachmentCheck.js';
import { storeAll } from './storage/storeAll.js';
import { orderNumber } from './invoiceService.js';
import { tellExtraChat } from './extraChargeEffects.js';
import { cleanAmount, cleanReason, shape } from './orderExtraChargeService.js';
import { cleanReference } from './bankTransferService.js';
import { paidAtFor } from '../utils/orderListDate.js';
import { keysetPage, plainQuery } from '../utils/listQuery.js';
import {
  EXTRA_ELIGIBLE_ORDER_STATUSES, MAX_LIVE_EXTRAS, MAX_NOTE_CHARS, RECEIVED_MAX_AGE_DAYS, RECEIVED_PURPOSES, RECEIVED_PURPOSE_VALUES,
} from '../config/extraCharges.js';
import {
  groupByOrder, gstSplitPaise, idOf, isReceivedOutside, mayRecordReceived, orderCollection, seesOrderExtras, seesReceived, sellsThisOrder, toPaise,
} from '../utils/extraCharge.js';

export const RECEIVED_FOLDER = 'extra-received'; // a PRIVATE prefix (storage/assetScope.js)
const PAGE_SIZE = 25;
const MIN_VOID_REASON = 5;

const fail = (message, status) => new AppError(message, status, { expose: true });
const inr = (rupees) => `₹${Number(rupees).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const entry = (actor, action, note = '') => ({ at: new Date(), by: actor._id, byName: actor.name || '', action, note });

const resourceTypeOf = (f) => (f.contentType === 'application/pdf' ? 'raw' : 'image');
const removeFiles = (stored) => Promise.all(stored.map((f) =>
  deletePrivateAsset({ publicId: f.publicId, provider: f.provider, resourceType: resourceTypeOf(f) }).catch(() => {})));

async function storeFiles(checked) {
  return storeAll(checked, async ({ file, contentType, ext, name }) => {
    const ref = await putPrivateAsset({
      buffer: file.buffer,
      folder: RECEIVED_FOLDER,
      basename: `received-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`,
      contentType,
      cloudinaryPrivate: true,
    });
    return { publicId: ref.publicId, provider: ref.provider, contentType, bytes: ref.bytes, name };
  }, (f) => removeFiles([f]));
}

/** Points follow on their own (the sweep); this only makes them show up now. Never fails the request. */
async function nudgePoints(orderId) {
  try {
    const { processOrderById } = await import('./incentives/ledgerService.js');
    await processOrderById(orderId);
  } catch (err) {
    console.error(`[ExtraReceived] points update for order ${orderId} deferred to the sweep:`, err.message);
  }
}

/** The form's optional UTR: blank is fine; anything typed must be a real reference. */
function cleanOptionalReference(raw) {
  if (raw == null || String(raw).trim() === '') return { reference: '', referenceKey: undefined };
  return cleanReference(raw);
}

/**
 * 'YYYY-MM-DD' → the day the customer paid. Not in the future (a day of slack for
 * IST), and up to a year back so older orders can be put right (owner, 2026-12-03).
 */
export function cleanReceivedOn(raw, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? '').trim());
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) throw fail('Enter the date the customer paid.', 400);
  if (d.getTime() > now + 24 * 60 * 60 * 1000) throw fail('The payment date cannot be in the future.', 400);
  if (d.getTime() < now - RECEIVED_MAX_AGE_DAYS * 24 * 60 * 60 * 1000) throw fail('The payment date cannot be more than a year ago.', 400);
  return d;
}

export function cleanPurpose(raw) {
  const purpose = String(raw ?? '').trim();
  if (!RECEIVED_PURPOSE_VALUES.includes(purpose)) throw fail('Choose what this payment was for.', 400);
  return purpose;
}

/**
 * Which product line a price change is for. One line: that one. Several: it must be
 * named, and must be a line of THIS order. Charges (delivery, packing…) have no line.
 */
export function cleanItem(order, purpose, raw) {
  if (!RECEIVED_PURPOSES[purpose]?.margin) return undefined;
  const items = (order.items || []).filter((it) => it?._id);
  if (!items.length) throw fail('This order has no products to change the price of.', 409);
  const wanted = String(raw ?? '').trim();
  const line = wanted ? items.find((it) => String(it._id) === wanted) : items.length === 1 ? items[0] : null;
  if (!line) throw fail(wanted ? 'That product is not on this order.' : 'Choose which product\'s price changed.', 400);
  return { lineId: line._id, name: String(line.name || line.productName || line.title || '').slice(0, 200) };
}

/** Margins report rows for the order: product money changes the sale. Never fails the request. */
async function refreshMargins(orderId) {
  try {
    const { refreshOrder } = await import('./supplierMarginService.js');
    await refreshOrder(orderId);
  } catch (err) {
    console.error(`[ExtraReceived] margin refresh for order ${orderId} failed:`, err.message);
  }
}

// ── Record (Admin / Marketing head) ─────────────────────────────────────────

/**
 * @param {{ amount, purpose, reason, receivedOn, reference?, clientKey }} input — nothing else is read
 * @param {Array} files multer files (field `proof`), 1–3
 */
export async function recordReceived(actor, orderId, input = {}, files = [], req) {
  if (!mayRecordReceived(actor)) throw fail('Only the admin, the Marketing head and Accounts can record money already received.', 403);
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const clientKey = String(input.clientKey ?? '').trim();
  if (!/^[\w-]{8,64}$/.test(clientKey)) throw fail('Please reload the page and try again.', 400);

  const order = await orderRepository.findById(orderId, [{ path: 'user', select: 'name' }, { path: 'salesUser', select: 'name' }]);
  if (!order) throw fail('Order not found.', 404);
  // The same form sent twice: the first one's entry, nothing new stored.
  const existing = await orderExtraChargeRepository.findByOrderAndKey(order._id, clientKey);
  if (existing) return { extra: shape(existing, actor), created: false };

  if (order.paymentStatus !== 'paid' || !EXTRA_ELIGIBLE_ORDER_STATUSES.includes(order.status)) {
    throw fail('Money can only be added to a paid order that is not cancelled or returned.', 409);
  }
  const amount = cleanAmount(input.amount);
  const purpose = cleanPurpose(input.purpose);
  const item = cleanItem(order, purpose, input.item);
  const reason = cleanReason(input.reason);
  const receivedOn = cleanReceivedOn(input.receivedOn);
  // GST inside the amount, worked out here once and kept on the entry.
  const { gstRate } = RECEIVED_PURPOSES[purpose];
  const split = gstSplitPaise(toPaise(amount), gstRate);
  const { reference, referenceKey } = cleanOptionalReference(input.reference);
  const checked = checkAttachments(files, { noun: 'screenshot' });
  if (!checked.length) throw fail('Attach the screenshot of the customer\'s payment.', 400);

  if (referenceKey) {
    const [onTransfer, onEntry] = await Promise.all([
      bankTransferRepository.findActiveByReference(referenceKey),
      orderExtraChargeRepository.model.findOne({ 'received.referenceKey': referenceKey }).select('orderNumber').lean(),
    ]);
    const dup = onTransfer || onEntry;
    if (dup) throw fail(`This UTR is already recorded on order ${dup.orderNumber}.`, 409);
  }
  if (await orderExtraChargeRepository.countLive(order._id) >= MAX_LIVE_EXTRAS) {
    throw fail(`An order can have at most ${MAX_LIVE_EXTRAS} extra charges.`, 409);
  }

  const stored = await storeFiles(checked);
  const now = new Date();
  const paidAt = paidAtFor({ offlinePayment: { paidOn: receivedOn } }, now);
  let doc = null;
  try {
    // Two entries saved at once can pick the same number: the unique index lets one
    // win, and the other takes the next number.
    for (let attempt = 0; attempt < 5 && !doc; attempt += 1) {
      const sequence = (await orderExtraChargeRepository.lastSequence(order._id)) + 1;
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const [created] = await orderExtraChargeRepository.model.create([{
            order: order._id,
            orderNumber: orderNumber(order),
            user: idOf(order.user),
            salesUser: idOf(order.salesUser),
            salesUserName: order.salesUser?.name || '',
            customer: {
              name: order.shippingAddress?.fullName || order.user?.name || '',
              city: [order.shippingAddress?.city, order.shippingAddress?.state].filter(Boolean).join(', '),
            },
            sequence,
            clientKey,
            amount,
            reason,
            customerConfirmed: true,
            status: 'paid',
            requestedBy: actor._id,
            requestedByName: actor.name || '',
            paidVia: 'received_outside',
            paidAt,
            received: {
              on: receivedOn, purpose, gstRate, taxable: split.taxable / 100, gst: split.gst / 100,
              reference, referenceKey, proof: stored, orderTotal: order.totalAmount, item,
            },
            rev: 0,
            history: [entry(actor, 'received', `${inr(amount)} ${RECEIVED_PURPOSES[purpose].label.toLowerCase()}${item?.name ? ` on ${item.name}` : ''}${reference ? ` (UTR ${reference})` : ''}: ${reason}`)],
          }], { session });
          // The customer's lifetime spend, in the same transaction as the entry.
          if (order.user) await userRepository.incrementSpend(idOf(order.user), { amountPaise: toPaise(amount) }, session);
          doc = created.toObject();
        });
      } catch (err) {
        doc = null;
        if (err?.code !== 11000) throw err;
        const pattern = err.keyPattern || {};
        if (pattern.clientKey) {
          const same = await orderExtraChargeRepository.findByOrderAndKey(order._id, clientKey);
          if (same) {
            await removeFiles(stored);
            return { extra: shape(same, actor), created: false };
          }
        }
        if (pattern['received.referenceKey']) throw fail('This UTR was just recorded on another entry.', 409);
        // otherwise: a sequence clash — try the next number
      } finally {
        await session.endSession();
      }
    }
  } catch (err) {
    await removeFiles(stored);
    throw err;
  }
  if (!doc) {
    await removeFiles(stored);
    throw fail('Someone else just added an extra to this order — reload and try again.', 409);
  }

  auditLogger.logAction(req, 'CREATE', 'OrderExtraCharge', doc._id, {
    orderId: idOf(order._id), amount, purpose, gst: split.gst / 100, kind: 'received_outside', reference: reference || undefined,
  });
  await tellExtraChat(doc, 'received',
    `💰 ${doc.orderNumber} — ${actor.name} recorded ${inr(amount)} (${RECEIVED_PURPOSES[purpose].label.toLowerCase()}) the customer already paid outside the website`
    + `${reference ? ` (UTR ${reference})` : ''}: ${reason}. Screenshot on the order.`);
  await nudgePoints(order._id);
  await refreshMargins(order._id);
  return { extra: shape(doc, actor), created: true };
}

// ── Edit (Admin / Marketing head / Accounts) ────────────────────────────────

const dayOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/**
 * Change a received entry: amount, type, product line, reason, date, UTR; screenshots
 * can be added. Allowed while it still counts and no refund has started. A
 * compare-and-set on `rev`: the form sends the rev it was opened at, so two people
 * editing at once cannot silently overwrite each other — the second is told to
 * reload. Each change is written to the history (old → new). The customer's spend
 * moves by the difference in the same transaction; points and margin follow.
 *
 * @param {{ rev, amount?, purpose?, item?, reason?, receivedOn?, reference? }} input
 */
export async function editReceived(actor, id, input = {}, files = [], req) {
  if (!mayRecordReceived(actor)) throw fail('Only the admin, the Marketing head and Accounts can edit this entry.', 403);
  if (!mongoose.isValidObjectId(id)) throw fail('Extra charge not found.', 404);
  const extra = await orderExtraChargeRepository.findById(id);
  if (!extra || !isReceivedOutside(extra)) throw fail('Extra charge not found.', 404);
  const rev = Number(input.rev);
  if (!Number.isInteger(rev) || rev < 0) throw fail('Please reload the page and try again.', 400);
  if (rev !== (extra.rev || 0)) throw fail('Someone changed this entry just now — reload it to see the latest.', 409);
  if (extra.status !== 'paid' || extra.refund) {
    throw fail(extra.status === 'voided' ? 'A voided entry cannot be edited.' : 'This entry is being refunded or has been refunded, so it can no longer be edited.', 409);
  }
  const order = await orderRepository.findById(extra.order);
  if (!order) throw fail('Order not found.', 404);

  const was = {
    amount: extra.amount, purpose: extra.received?.purpose || 'product', lineId: idOf(extra.received?.item?.lineId),
    reason: extra.reason, on: dayOf(extra.received?.on), reference: extra.received?.reference || '',
  };
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k) && input[k] !== undefined;
  const amount = has('amount') ? cleanAmount(input.amount) : extra.amount;
  const purpose = has('purpose') ? cleanPurpose(input.purpose) : was.purpose;
  const item = cleanItem(order, purpose, has('item') ? input.item : was.lineId);
  const reason = has('reason') ? cleanReason(input.reason) : extra.reason;
  const receivedOn = has('receivedOn') ? cleanReceivedOn(input.receivedOn) : extra.received.on;
  const ref = has('reference') ? cleanOptionalReference(input.reference)
    : { reference: was.reference, referenceKey: extra.received?.referenceKey };
  const checked = files?.length ? checkAttachments(files, { noun: 'screenshot' }) : [];
  if ((extra.received?.proof?.length || 0) + checked.length > 3) throw fail('An entry can have at most 3 screenshots.', 400);

  // What actually changed, in words, for the history and the chat.
  const changes = [];
  if (amount !== was.amount) changes.push(`amount ${inr(was.amount)} → ${inr(amount)}`);
  if (purpose !== was.purpose) changes.push(`type ${RECEIVED_PURPOSES[was.purpose].label} → ${RECEIVED_PURPOSES[purpose].label}`);
  else if (item && idOf(item.lineId) !== was.lineId) changes.push(`product → ${item.name || 'another line'}`);
  if (reason !== was.reason) changes.push(`reason → "${reason}"`);
  if (dayOf(receivedOn) !== was.on) changes.push(`paid on ${was.on} → ${dayOf(receivedOn)}`);
  if (ref.reference !== was.reference) changes.push(`UTR ${was.reference || '—'} → ${ref.reference || '—'}`);
  if (checked.length) changes.push(`${checked.length} screenshot${checked.length > 1 ? 's' : ''} added`);
  if (!changes.length) return shape(extra, actor); // nothing to save

  if (ref.referenceKey && ref.referenceKey !== extra.received?.referenceKey) {
    const [onTransfer, onEntry] = await Promise.all([
      bankTransferRepository.findActiveByReference(ref.referenceKey),
      orderExtraChargeRepository.model.findOne({ 'received.referenceKey': ref.referenceKey, _id: { $ne: extra._id } }).select('orderNumber').lean(),
    ]);
    const dup = onTransfer || onEntry;
    if (dup) throw fail(`This UTR is already recorded on order ${dup.orderNumber}.`, 409);
  }

  const { gstRate } = RECEIVED_PURPOSES[purpose];
  const split = gstSplitPaise(toPaise(amount), gstRate);
  const stored = checked.length ? await storeFiles(checked) : [];
  const now = new Date();
  const note = changes.join('; ');
  const $set = {
    amount, reason, rev: rev + 1, editedAt: now, editedByName: actor.name || '',
    paidAt: paidAtFor({ offlinePayment: { paidOn: receivedOn } }, extra.createdAt || now),
    'received.on': receivedOn, 'received.purpose': purpose, 'received.gstRate': gstRate,
    'received.taxable': split.taxable / 100, 'received.gst': split.gst / 100, 'received.reference': ref.reference,
  };
  const $unset = {};
  if (item) $set['received.item'] = item; else $unset['received.item'] = '';
  if (ref.referenceKey) $set['received.referenceKey'] = ref.referenceKey; else $unset['received.referenceKey'] = '';
  const update = { $set, $push: { history: entry(actor, 'edited', note) } };
  if (stored.length) update.$push['received.proof'] = { $each: stored };
  if (Object.keys($unset).length) update.$unset = $unset;

  let saved = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      saved = await orderExtraChargeRepository.model.findOneAndUpdate(
        {
          _id: extra._id, status: 'paid', paidVia: 'received_outside', refund: { $exists: false },
          ...(rev === 0 ? { $or: [{ rev: 0 }, { rev: { $exists: false } }] } : { rev }),
        },
        update,
        { new: true, session },
      ).lean();
      const delta = toPaise(amount) - toPaise(was.amount);
      if (saved && saved.user && delta) {
        if (delta > 0) await userRepository.incrementSpend(idOf(saved.user), { amountPaise: delta }, session);
        else await userRepository.decrementSpend(idOf(saved.user), { amountPaise: -delta }, session);
      }
    });
  } catch (err) {
    await removeFiles(stored);
    if (err?.code === 11000 && err.keyPattern?.['received.referenceKey']) throw fail('This UTR was just recorded on another entry.', 409);
    throw err;
  } finally {
    await session.endSession();
  }
  if (!saved) {
    await removeFiles(stored);
    throw fail('Someone changed this entry just now — reload it to see the latest.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'OrderExtraCharge', extra._id, {
    change: 'edited', from: was, to: { amount, purpose, lineId: idOf(item?.lineId), reason, on: dayOf(receivedOn), reference: ref.reference },
  });
  await tellExtraChat(saved, `edited-${saved.rev}`, `✏️ ${saved.orderNumber} — ${actor.name} edited the money received outside the website: ${note}.`);
  await nudgePoints(saved.order);
  await refreshMargins(saved.order);
  return shape(saved, actor);
}

// ── Void (Admin / Marketing head / Accounts) ────────────────────────────────

/**
 * A wrong entry is taken out of every total, with a reason. Never deleted. Allowed
 * until a refund has started; an entry already flagged "refund due" (order closed)
 * can be voided instead of refunded, and leaves the refund list.
 */
export async function voidReceived(actor, id, input = {}, req) {
  if (!mayRecordReceived(actor)) throw fail('Only the admin, the Marketing head and Accounts can void an entry.', 403);
  if (!mongoose.isValidObjectId(id)) throw fail('Extra charge not found.', 404);
  const extra = await orderExtraChargeRepository.findById(id);
  if (!extra || !isReceivedOutside(extra)) throw fail('Extra charge not found.', 404);
  if (extra.status === 'voided') return shape(extra, actor); // a second click
  const reason = String(input.reason ?? '').trim();
  if (reason.length < MIN_VOID_REASON) throw fail('Write why this entry is wrong.', 400);
  if (reason.length > MAX_NOTE_CHARS) throw fail(`Keep the reason under ${MAX_NOTE_CHARS} characters.`, 400);
  if (extra.status !== 'paid' || (extra.refund && extra.refund.status !== 'due')) {
    throw fail('This entry is being refunded or has been refunded, so it can no longer be voided.', 409);
  }

  let saved = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      saved = await orderExtraChargeRepository.model.findOneAndUpdate(
        {
          _id: extra._id, status: 'paid', paidVia: 'received_outside',
          $or: [{ refund: { $exists: false } }, { 'refund.status': 'due' }],
        },
        {
          $set: { status: 'voided', voidedBy: actor._id, voidedByName: actor.name || '', voidedAt: new Date(), voidReason: reason },
          // The UTR may be recorded again on the right entry; a refund is no longer owed.
          $unset: { 'received.referenceKey': '', refund: '' },
          $push: { history: entry(actor, 'voided', reason) },
        },
        { new: true, session },
      ).lean();
      if (saved && saved.user) await userRepository.decrementSpend(idOf(saved.user), { amountPaise: toPaise(saved.amount) }, session);
    });
  } finally {
    await session.endSession();
  }
  if (!saved) {
    const now = await orderExtraChargeRepository.findById(id);
    if (now?.status === 'voided') return shape(now, actor);
    throw fail('This entry changed just now — reload it.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'OrderExtraCharge', extra._id, { change: 'voided', amount: saved.amount, reason });
  await tellExtraChat(saved, 'voided', `🚫 ${saved.orderNumber} — ${actor.name} voided the ${inr(saved.amount)} entry: ${reason}.`);
  await nudgePoints(saved.order);
  await refreshMargins(saved.order);
  return shape(saved, actor);
}

// ── Screenshot ──────────────────────────────────────────────────────────────

/** One proof file, streamed through us (never a public link). */
export async function receivedProof(actor, id, fileId) {
  if (!mongoose.isValidObjectId(id)) throw fail('Extra charge not found.', 404);
  const extra = await orderExtraChargeRepository.findById(id);
  if (!extra || !extra.received) throw fail('Extra charge not found.', 404);
  if (!seesReceived(actor) && !seesOrderExtras(actor) && !sellsThisOrder(actor, extra.salesUser)) throw fail('Not authorized.', 403);
  const f = (extra.received.proof || []).find((x) => idOf(x._id) === String(fileId));
  if (!f) throw fail('File not found.', 404);
  const buffer = await readPrivateAsset(f, async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`File fetch failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
  return { buffer, contentType: f.contentType, name: f.name || `${extra.orderNumber}-payment` };
}

// ── Summary ─────────────────────────────────────────────────────────────────

const SORTS = Object.freeze({ newest: { field: 'createdAt', dir: -1, type: 'date' } });

/** 'YYYY-MM-DD' (IST day) → [start, end) in UTC, or null. */
export function dayRange(from, to) {
  const day = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? new Date(`${s}T00:00:00+05:30`) : null);
  const start = day(from);
  const endDay = day(to);
  if ((from && !start) || (to && !endDay)) throw fail('Pick valid dates.', 400);
  const end = endDay ? new Date(endDay.getTime() + 24 * 60 * 60 * 1000) : null;
  if (start && end && start >= end) throw fail('The start date must be on or before the end date.', 400);
  return { start, end };
}

/** Still counted: not voided, not refunded (a failed refund is still held). */
const KEPT = { status: 'paid', $or: [{ refund: { $exists: false } }, { 'refund.status': 'failed' }] };

/**
 * Every "money already received" entry, newest first (keyset, index
 * extra_charge_received_recent), with each order's current total, and totals for
 * the whole filter (kept entries only) on the first page.
 */
export async function listReceived(actor, params = {}) {
  if (!seesReceived(actor)) throw fail('Not authorized.', 403);
  const f = plainQuery(params);
  const { start, end } = dayRange(f.from, f.to);
  const query = {
    paidVia: 'received_outside',
    ...(start || end ? { createdAt: { ...(start ? { $gte: start } : {}), ...(end ? { $lt: end } : {}) } } : {}),
  };
  const { items, nextCursor } = await keysetPage({
    query, sorts: SORTS, sortName: 'newest', cursor: f.cursor, pageSize: PAGE_SIZE, find: orderExtraChargeRepository.page,
  });

  // Each row's order total now: one read for the page's orders, one for their extras.
  const orderIds = [...new Set(items.map((e) => idOf(e.order)))];
  const [orders, extras] = await Promise.all([
    orderIds.length
      ? orderRepository.model.find({ _id: { $in: orderIds } }).select('totalAmount gatewayOffer paymentStatus paidAt paymentParts status').lean()
      : [],
    orderExtraChargeRepository.findMoneyForOrders(orderIds),
  ]);
  const orderById = new Map(orders.map((o) => [idOf(o._id), o]));
  const extrasByOrder = groupByOrder(extras);
  const rows = items.map((e) => {
    const order = orderById.get(idOf(e.order));
    const original = e.received?.orderTotal ?? order?.totalAmount ?? 0;
    const money = order ? orderCollection(order, extrasByOrder.get(idOf(e.order)) || []) : null;
    return {
      ...shape(e, actor),
      originalTotal: original,
      newTotal: money ? money.orderTotal + money.extrasPaid : original + (e.status === 'paid' ? e.amount : 0),
      counted: e.status === 'paid' && (!e.refund || e.refund.status === 'failed'),
    };
  });

  let totals = null;
  if (!f.cursor) {
    const [t] = await orderExtraChargeRepository.model.aggregate([
      { $match: { ...query, ...KEPT } },
      {
        $group: {
          _id: '$order', extra: { $sum: { $toDecimal: '$amount' } }, gst: { $sum: { $toDecimal: { $ifNull: ['$received.gst', 0] } } },
          entries: { $sum: 1 }, original: { $first: '$received.orderTotal' },
        },
      },
      {
        $group: {
          _id: null, extra: { $sum: '$extra' }, gst: { $sum: '$gst' }, entries: { $sum: '$entries' }, orders: { $sum: 1 },
          original: { $sum: { $toDecimal: '$original' } },
        },
      },
    ]).option({ maxTimeMS: 5000 });
    const num = (d) => Math.round(Number(d ? d.toString() : 0) * 100) / 100;
    const extra = num(t?.extra);
    const original = num(t?.original);
    totals = {
      entries: t?.entries || 0, orders: t?.orders || 0, originalTotal: original, extraReceived: extra,
      extraGst: num(t?.gst), newTotal: Math.round((original + extra) * 100) / 100,
    };
  }
  return { entries: rows, nextCursor, totals };
}

export default { recordReceived, editReceived, voidReceived, receivedProof, listReceived };

// ── Turn a paid extra charge into a price change (Admin / Marketing head / Accounts) ──

/**
 * The customer had already paid, but the money was entered with "Add extra charge"
 * (owner, 2026-12-05: "it should update the original amount"). This gives that paid
 * charge the same details a price change recorded as "money already received" has —
 * product money, GST inside, on one product line — so every screen shows the product
 * at its new price instead of an extra on top.
 *
 * Nothing else moves: the amount, how it was paid (bank transfer / Razorpay — a refund
 * still goes back that way), its receipt, and the customer's lifetime spend (already
 * counted when it was paid). The order itself is never written. Opened a second time it
 * only changes WHICH product the price change is on.
 *
 * @param {{ item? }} input — the product line; may be left out when the order has one product
 */
export async function makePriceChange(actor, id, input = {}, req) {
  if (!mayRecordReceived(actor)) throw fail('Only the admin, the Marketing head and Accounts can change this.', 403);
  if (!mongoose.isValidObjectId(id)) throw fail('Extra charge not found.', 404);
  const extra = await orderExtraChargeRepository.findById(id);
  if (!extra) throw fail('Extra charge not found.', 404);
  if (isReceivedOutside(extra)) throw fail('This entry is already money received — use Edit to change it.', 409);
  if (extra.productChange) throw fail('This is already the price difference for a changed product.', 409);
  if (extra.status !== 'paid') throw fail('Only a paid extra charge can become a price change.', 409);
  if (extra.refund) throw fail('This extra is being refunded or has been refunded, so it cannot become a price change.', 409);
  const order = await orderRepository.findById(extra.order);
  if (!order) throw fail('Order not found.', 404);
  const item = cleanItem(order, 'product', input.item);
  const again = !!extra.received;
  if (again && idOf(extra.received.item?.lineId) === idOf(item.lineId)) return shape(extra, actor); // nothing changed / a second click

  const { gstRate } = RECEIVED_PURPOSES.product;
  const split = gstSplitPaise(toPaise(extra.amount), gstRate);
  const note = again
    ? `Price change moved to ${item.name || 'another product'}`
    : `Turned into a price change${item.name ? ` on ${item.name}` : ''} (${inr(extra.amount)} incl. GST ${inr(split.gst / 100)})`;
  const update = again
    ? { $set: { 'received.item': item }, $push: { history: entry(actor, 'price_change', note) } }
    : {
      $set: {
        received: {
          on: extra.paidAt || new Date(), purpose: 'product', gstRate, taxable: split.taxable / 100, gst: split.gst / 100,
          reference: '', proof: [], orderTotal: order.totalAmount, item,
        },
      },
      $push: { history: entry(actor, 'price_change', note) },
    };
  // Compare-and-set: still paid, no refund started, and in the state it was read in.
  const saved = await orderExtraChargeRepository.model.findOneAndUpdate(
    {
      _id: extra._id, status: 'paid', paidVia: { $ne: 'received_outside' }, refund: { $exists: false },
      ...(again ? { 'received.item.lineId': extra.received.item?.lineId ?? null } : { received: { $exists: false } }),
    },
    update,
    { new: true },
  ).lean();
  if (!saved) throw fail('This extra changed just now — reload it.', 409);

  auditLogger.logAction(req, 'UPDATE', 'OrderExtraCharge', extra._id, {
    change: 'price_change', amount: extra.amount, gst: split.gst / 100, lineId: idOf(item.lineId), moved: again || undefined,
  });
  await tellExtraChat(saved, again ? `price-change-moved-${Date.now()}` : 'price-change',
    `🏷️ ${saved.orderNumber} — ${actor.name}: Extra ${saved.sequence} (${inr(saved.amount)}) ${again ? 'now counts on' : 'is now a price change on'} ${item.name || 'the product'}, not an extra.`);
  await nudgePoints(saved.order);
  await refreshMargins(saved.order);
  return shape(saved, actor);
}
