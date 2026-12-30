/**
 * "Transfer to another order": money a customer paid on one order (A), owed back to
 * them as a refund, is moved to another unpaid order of the SAME customer (B) instead.
 * The customer then pays only B's balance.
 *
 *   A ₹1,85,000 paid, cancelled → refund due ₹1,85,000
 *   B ₹2,50,000                 → transfer ₹1,85,000 → A refund due ₹0, B to pay ₹65,000
 *
 * ── What must hold ──────────────────────────────────────────────────────────
 *   - no money made or lost: A's refund due falls by exactly what B gains. A's side is
 *     `cancellations[].refund.transferredPaise`, which every refund path reads through
 *     utils/orderTransfer.js and refundMathService.remainingRefundable counts as gone,
 *     so the same rupee can never be both refunded and moved;
 *   - one transfer per click: the form's `clientKey` is stored on A; a double-click or a
 *     retry finds it and returns the first result;
 *   - both orders change together or not at all (one MongoDB transaction). A's write is
 *     fenced on `refundSeq` and advances it, so a refund on A racing this one refuses;
 *   - the server computes every amount; the client's figure is a request, checked
 *     against A's refund due and B's unpaid balance, refused (never trimmed) if over;
 *   - no Razorpay call: nothing is refunded and no link is created here;
 *   - admin only; same customer only (owner decision 2026-12-17).
 *
 * B's balance is collected by payment parts (salesPaymentService), which count the
 * moved money as paid; razorpayService.processPaymentPart does the same, so B becomes
 * paid once the parts and the moved money reach its total. If the transfer covers B in
 * full, B is paid right here, in the same transaction.
 *
 * Undo (owner decision 2026-12-17): only while B is not paid and has not gone to the
 * teams — then the money is back as refund due on A, exactly as it was taken.
 */

import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import orderRepository from '../repositories/orderRepository.js';
import paymentRepository from '../repositories/paymentRepository.js';
import returnRequestRepository from '../repositories/returnRequestRepository.js';
import userRepository from '../repositories/userRepository.js';
import orderStatusService from './orderStatusService.js';
import razorpayService from './razorpayService.js';
import cancellationService, { needsRefundRepair } from './cancellationService.js';
import { remainingCancellable } from '../utils/orderCancellation.js';
import { remainingRefundable } from './refundMathService.js';
import { postSystemMessage } from './chatService.js';
import { orderNumber } from './invoiceService.js';
import { refundableValuePaise, transfersInPaise } from '../utils/orderTransfer.js';
import { toPaise, fromPaise } from '../utils/money.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const inr = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isAdmin = (u) => u?.role === 'admin';

/** Statuses of a cancellation refund that is still owed (the Refund button's set). */
const DUE = new Set(['pending', 'failed']);
export const MAX_TARGETS = 20;
const CLIENT_KEY = /^[A-Za-z0-9_-]{8,80}$/;

// ── Pure money helpers (unit-tested) ─────────────────────────────────────────

/** Cancellations on A still owing a refund, oldest first — the order money is taken in. */
export const dueCancellations = (order) => (order?.cancellations || [])
  .filter((c) => DUE.has(c.refund?.status) && refundableValuePaise(c) > 0)
  .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

/**
 * What can leave A right now: the refund still owed, capped by what A's capture has
 * left (a return or price correction may have drawn part of it).
 */
export function movablePaise(order, headroomRupees) {
  const owed = dueCancellations(order).reduce((n, c) => n + refundableValuePaise(c), 0);
  return Math.max(0, Math.min(owed, toPaise(headroomRupees)));
}

/** Payment-part money on B that is paid or still payable (a live link). */
const partsPaise = (order, now = Date.now()) => (order?.paymentParts || [])
  .filter((p) => p.status === 'paid' || (p.status === 'pending' && new Date(p.expiresAt).getTime() > now))
  .reduce((n, p) => n + toPaise(p.amount), 0);

/** How much more B can take: its total less parts paid or payable and money already moved in. */
export const roomPaise = (order, now = Date.now()) =>
  Math.max(0, toPaise(order?.totalAmount) - partsPaise(order, now) - transfersInPaise(order));

/** Can B's balance be asked for after a transfer? Only by payment parts on a GTM order. */
export const balanceCollectable = (order) => Boolean(order?.salesUser) && !order?.paymentLinkId;

/** Why B cannot receive a transfer from A, or '' when it can. */
export function targetProblem(from, to, now = Date.now()) {
  if (!to) return 'Order not found.';
  if (idOf(to._id) === idOf(from._id)) return 'Money cannot be moved to the same order.';
  if (!from.user || idOf(to.user) !== idOf(from.user)) return 'That order belongs to a different customer. Money can only move between orders of the same customer.';
  if (to.status !== 'awaiting_payment' || to.paymentStatus !== 'pending') return 'That order is already paid, cancelled or closed. Money can only move to an unpaid order.';
  if (to.preOrder?.bookingId) return 'That is a pre-order. Its token and balance are paid through their own links.';
  if (to.bankTransferPendingAt) return 'A bank transfer is waiting for Accounts on that order. Wait until they confirm or reject it.';
  if (to.paymentLinkId && to.paymentLinkExpiresAt && new Date(to.paymentLinkExpiresAt).getTime() > now) {
    return 'That order has a live payment link for its full amount. Cancel the link first, so the customer cannot pay the full amount as well.';
  }
  if (roomPaise(to, now) <= 0) return 'That order has nothing left to pay.';
  return '';
}

/**
 * Split `amount` over A's due cancellations, oldest first. A record wholly covered is
 * closed (`not_applicable`: nothing left to send back); a part-covered one stays due
 * for the rest.
 */
export function allocate(order, amount) {
  let left = amount;
  const out = [];
  for (const c of dueCancellations(order)) {
    if (left <= 0) break;
    const take = Math.min(left, refundableValuePaise(c));
    out.push({
      cancellationId: c._id,
      paise: take,
      closed: take === refundableValuePaise(c),
      priorStatus: c.refund.status,
    });
    left -= take;
  }
  return out;
}

// ── Input ────────────────────────────────────────────────────────────────────

function cleanInput(input = {}) {
  const clientKey = String(input.clientKey || '');
  if (!CLIENT_KEY.test(clientKey)) throw fail('Missing form key — reload the page and try again.', 400);
  if (!mongoose.isValidObjectId(input.targetOrderId)) throw fail('Choose the order to move the money to.', 400);
  const reason = String(input.reason || '').trim();
  if (reason.length < 3) throw fail('Write the reason for moving the money.', 400);
  if (reason.length > 300) throw fail('Keep the reason under 300 characters.', 400);
  const note = String(input.note || '').trim().slice(0, 1000);
  let amountPaise = null;
  if (input.amount != null && input.amount !== '') {
    const n = Number(input.amount);
    if (!Number.isFinite(n) || n <= 0) throw fail('The amount must be more than ₹0.', 400);
    if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail('The amount can have at most 2 decimals (paise).', 400);
    amountPaise = toPaise(n);
  }
  return { clientKey, targetOrderId: String(input.targetOrderId), reason, note, amountPaise };
}

// ── Reads ────────────────────────────────────────────────────────────────────

async function headroomOf(order, session = null) {
  const returnsQ = returnRequestRepository.find({ order: order._id }).select('refund');
  const siblingReturns = await (session ? returnsQ.session(session) : returnsQ).lean();
  const payment = order.payment ? await paymentRepository.findById(order.payment, [], session) : null;
  return remainingRefundable(order, siblingReturns, null, payment);
}

const shapeTransfer = (t, dir) => ({
  transferId: idOf(t.transferId),
  direction: dir,
  otherOrderId: idOf(t.otherOrder),
  otherOrderNumber: t.otherOrderNumber || '',
  amount: fromPaise(t.amountPaise),
  reason: t.reason,
  note: t.note || '',
  status: t.status,
  createdAt: t.createdAt,
  createdByName: t.createdByName || '',
  undoneAt: t.undoneAt || null,
  undoneByName: t.undoneByName || '',
  undoReason: t.undoReason || '',
});

/** Everything the order page shows about transfers on this order. */
export function transferView(order) {
  const out = (order.transfersOut || []).map((t) => shapeTransfer(t, 'out'));
  const inn = (order.transfersIn || []).map((t) => shapeTransfer(t, 'in'));
  const movedIn = transfersInPaise(order);
  return {
    transfers: [...out, ...inn].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)),
    movedIn: fromPaise(movedIn),
    // B's picture: total, moved in, and what is still to pay.
    balanceDue: order.paymentStatus === 'paid' ? 0 : fromPaise(Math.max(0, toPaise(order.totalAmount) - movedIn
      - (order.paymentParts || []).filter((p) => p.status === 'paid').reduce((n, p) => n + toPaise(p.amount), 0))),
    canUndo: undoProblemsForView(order),
  };
}

/** transferId → true when the undo button is worth showing (the server re-checks). */
function undoProblemsForView(order) {
  const map = {};
  for (const t of order.transfersIn || []) {
    map[idOf(t.transferId)] = t.status === 'active' && order.paymentStatus !== 'paid'
      && ['awaiting_payment', 'cancelled'].includes(order.status);
  }
  return map;
}

/**
 * The popup's data: what A can move, and the same customer's unpaid orders.
 * Bounded (MAX_TARGETS) and on the { user, status } index.
 */
export async function transferOptions(actor, orderId) {
  if (!isAdmin(actor)) throw fail('Only the admin can move money between orders.', 403);
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const order = await orderRepository.findById(orderId);
  if (!order) throw fail('Order not found.', 404);
  const headroom = await headroomOf(order);
  const movable = order.paymentStatus === 'paid' ? movablePaise(order, headroom.remainingRupees) : 0;
  const rows = order.user ? await orderRepository.model.find({
    user: order.user,
    status: 'awaiting_payment',
    paymentStatus: 'pending',
    _id: { $ne: order._id },
  })
    .select('_id wpId createdAt totalAmount user status paymentStatus paymentParts transfersIn salesUser paymentLinkId paymentLinkExpiresAt bankTransferPendingAt preOrder.bookingId items.name items.quantity')
    .sort({ createdAt: -1 })
    .limit(MAX_TARGETS)
    .lean() : [];
  const now = Date.now();
  return {
    movable: fromPaise(movable),
    targets: rows.map((o) => {
      const problem = targetProblem(order, o, now);
      const room = roomPaise(o, now);
      return {
        id: idOf(o._id),
        number: orderNumber(o),
        createdAt: o.createdAt,
        total: o.totalAmount,
        movedIn: fromPaise(transfersInPaise(o)),
        room: fromPaise(room),
        items: (o.items || []).slice(0, 3).map((i) => `${i.name} × ${i.quantity}`),
        // A part transfer leaves a balance; only a GTM order can ask for it by link.
        fullOnly: !balanceCollectable(o),
        problem,
      };
    }),
  };
}

// ── Chat ─────────────────────────────────────────────────────────────────────

async function tellAccounts(key, text, orderIds) {
  try {
    const admins = (await userRepository.findChatUsers()).filter((u) => u.role === 'admin').map((u) => idOf(u));
    await postSystemMessage('team:accounts', text, {
      key, mentions: admins, threadOrder: orderIds[0], orderIds,
    });
  } catch (err) {
    console.error('[OrderTransfer] chat update failed (ignored):', err.message);
  }
}

// ── Transfer ─────────────────────────────────────────────────────────────────

const existingResult = (from, clientKey) => {
  const t = (from.transfersOut || []).find((x) => x.clientKey === clientKey);
  return t ? { transfer: shapeTransfer(t, 'out'), alreadyDone: true, targetPaid: false } : null;
};

/**
 * Move money from order `orderId` (A) to `input.targetOrderId` (B).
 * @param {{ targetOrderId, amount?, reason, note?, clientKey }} input - amount in rupees
 */
export async function transferToOrder(actor, orderId, input, req) {
  if (!isAdmin(actor)) throw fail('Only the admin can move money between orders.', 403);
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const clean = cleanInput(input);

  let from = await orderRepository.findById(orderId);
  if (!from) throw fail('Order not found.', 404);
  const done = existingResult(from, clean.clientKey);
  if (done) return done;

  // The old whole-order cancel left some lines without a refund record: record them
  // first, exactly as the Refund button does (it records only; nothing is sent).
  if (needsRefundRepair(from)) {
    const live = remainingCancellable(from);
    const res = await cancellationService.cancelLines(String(orderId), {
      lines: live.map((l) => ({ itemId: l.itemId, quantity: l.quantity })),
      reason: 'refund_repair',
      notes: 'Recorded by Transfer to another order: these lines were cancelled with the order but had no refund record',
    }, { userId: actor._id, repairCancelledOrder: true });
    if (!res.success) throw fail(res.message, 400);
    from = res.order;
  }

  const now = new Date();
  const transferId = new mongoose.Types.ObjectId();
  let result = null;
  let bPaidHere = false;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      result = null; // re-run on a transient write conflict
      bPaidHere = false;
      const a = await orderRepository.findById(orderId, [], session);
      if (!a) throw fail('Order not found.', 404);
      const again = existingResult(a, clean.clientKey);
      if (again) { result = again; return; }

      if (a.paymentStatus !== 'paid') {
        throw fail(`This order is not paid (payment status "${a.paymentStatus || 'pending'}"), so there is no money to move.`, 422);
      }
      if ((a.cancellations || []).some((c) => c.refund?.status === 'processing')) {
        throw fail('A refund on this order is being sent to Razorpay right now. Wait until it settles, then try again.', 409);
      }
      const headroom = await headroomOf(a, session);
      const movable = movablePaise(a, headroom.remainingRupees);
      if (movable <= 0) throw fail('Nothing is left to refund on this order, so there is no money to move.', 422);

      const b = await orderRepository.findById(clean.targetOrderId, [], session);
      const problem = targetProblem(a, b);
      if (problem) throw fail(problem, b ? 409 : 404);

      const room = roomPaise(b);
      const amount = clean.amountPaise ?? Math.min(movable, room);
      if (amount <= 0) throw fail('The amount must be more than ₹0.', 400);
      if (amount > movable) {
        throw fail(`${inr(amount)} is more than the ${inr(movable)} still to refund on this order.`, 422);
      }
      if (amount > room) {
        throw fail(`${inr(amount)} is more than the ${inr(room)} order ${orderNumber(b)} still has to pay. `
          + 'Move at most that; the rest stays as refund due here.', 422);
      }
      if (amount < room && !balanceCollectable(b)) {
        throw fail(`After this, order ${orderNumber(b)} would still have ${inr(room - amount)} to pay, and it has `
          + 'no way to ask for it by payment link (it is not a GTM order, or it already used the old full-amount link). '
          + `Move its full ${inr(room)}, or choose another order.`, 422);
      }

      const allocations = allocate(a, amount);
      const byId = new Map((a.cancellations || []).map((c, i) => [idOf(c._id), i]));
      const set = {};
      for (const al of allocations) {
        const i = byId.get(idOf(al.cancellationId));
        const c = a.cancellations[i];
        set[`cancellations.${i}.refund.transferredPaise`] = (Math.floor(Number(c.refund.transferredPaise) || 0)) + al.paise;
        if (al.closed) set[`cancellations.${i}.refund.status`] = 'not_applicable';
      }
      const actorName = actor.name || '';
      const base = {
        transferId, clientKey: clean.clientKey, amountPaise: amount, reason: clean.reason, note: clean.note || undefined,
        status: 'active', createdBy: actor._id, createdByName: actorName, createdAt: now,
      };
      const aNumber = orderNumber(a);
      const bNumber = orderNumber(b);

      // A: fenced on refundSeq (a refund committed since our read refuses this) and on
      // the key being new; advancing refundSeq refuses any refund that read A before.
      const seq = Number(a.refundSeq) || 0;
      const aRes = await orderRepository.model.updateOne(
        {
          _id: a._id,
          ...(seq === 0 ? { refundSeq: { $in: [0, null] } } : { refundSeq: seq }),
          'transfersOut.clientKey': { $ne: clean.clientKey },
        },
        {
          $set: { ...set, refundSeq: seq + 1 },
          $push: {
            transfersOut: { ...base, otherOrder: b._id, otherOrderNumber: bNumber, allocations },
            statusHistory: {
              status: a.status, timestamp: now, updatedBy: actor._id, reason: 'money_transferred_out',
              notes: `${inr(amount)} of the refund due moved to order ${bNumber} by ${actorName}: ${clean.reason}`,
              metadata: { transferId: idOf(transferId), toOrder: idOf(b._id), amountPaise: amount },
            },
          },
        },
        { session },
      );
      if (aRes.matchedCount !== 1) throw fail('This order changed just now (another refund or transfer). Reload and try again.', 409);

      const bRes = await orderRepository.model.updateOne(
        { _id: b._id, status: 'awaiting_payment', paymentStatus: 'pending', 'transfersIn.transferId': { $ne: transferId } },
        {
          $push: {
            transfersIn: { ...base, otherOrder: a._id, otherOrderNumber: aNumber },
            statusHistory: {
              status: b.status, timestamp: now, updatedBy: actor._id, reason: 'money_transferred_in',
              notes: `${inr(amount)} moved in from order ${aNumber} by ${actorName}: ${clean.reason}`,
              metadata: { transferId: idOf(transferId), fromOrder: idOf(a._id), amountPaise: amount },
            },
          },
        },
        { session },
      );
      if (bRes.matchedCount !== 1) throw fail(`Order ${bNumber} changed just now. Reload and try again.`, 409);

      // Covered in full: B is paid now, in this same transaction.
      // Only PAID parts count here: a link still waiting is not money.
      const paidParts = (b.paymentParts || []).filter((p) => p.status === 'paid').reduce((n, p) => n + toPaise(p.amount), 0);
      {
        if (amount + transfersInPaise(b) + paidParts >= toPaise(b.totalAmount)) {
          const st = await orderStatusService.updateOrderStatus(idOf(b._id), 'processing', {
            userId: actor._id,
            isAdmin: true,
            reason: 'manual_confirmation',
            notes: `Paid in full by ${inr(amount)} moved from order ${aNumber}${transfersInPaise(b) + paidParts > 0 ? ' and earlier payments' : ''}`,
            metadata: { transferId: idOf(transferId) },
            // The money was real on A; B carries A's verification when A had one.
            ...(a.paymentVerification?.source
              ? { paymentVerification: { source: a.paymentVerification.source, reference: a.paymentVerification.reference, by: actor._id } }
              : { recordedPayment: true }),
            session,
          });
          if (!st?.success) throw new Error(`Failed to mark order ${bNumber} paid: ${st?.message}`);
          bPaidHere = true;
        }
      }

      result = {
        transfer: shapeTransfer({ ...base, otherOrder: b._id, otherOrderNumber: bNumber }, 'out'),
        alreadyDone: false,
        targetPaid: bPaidHere,
        fromNumber: aNumber,
        toNumber: bNumber,
        toOrderId: idOf(b._id),
      };
    });
  } catch (err) {
    if (err?.code === 11000) throw fail('This transfer was just recorded. Reload the order.', 409);
    throw err;
  } finally {
    await session.endSession();
  }

  if (result.alreadyDone) return result;

  if (bPaidHere) razorpayService._afterOrderPaid(result.toOrderId);
  auditLogger.logAction(req, 'ORDER_MONEY_TRANSFERRED', 'Order', orderId, {
    transferId: result.transfer.transferId, toOrderId: result.toOrderId, amount: result.transfer.amount,
    reason: clean.reason, targetPaid: bPaidHere,
  });
  await tellAccounts(`order-transfer-${result.transfer.transferId}`,
    `🔁 ${result.fromNumber} → ${result.toNumber}: ${inr(toPaise(result.transfer.amount))} the customer paid on ${result.fromNumber} `
    + `was moved to ${result.toNumber} instead of refunded, by ${actor.name}. Reason: ${clean.reason}. No money left the bank.`
    + (bPaidHere ? ` ${result.toNumber} is now paid in full.` : ` ${result.toNumber} still has its balance to pay.`),
    [idOf(orderId), result.toOrderId]);
  return result;
}

// ── Undo ─────────────────────────────────────────────────────────────────────

/** Undo transfer `transferId`, from either order's page. */
export async function undoTransfer(actor, orderId, transferId, input = {}, req) {
  if (!isAdmin(actor)) throw fail('Only the admin can undo a transfer.', 403);
  if (!mongoose.isValidObjectId(orderId) || !mongoose.isValidObjectId(transferId)) throw fail('Transfer not found.', 404);
  const reason = String(input.reason || '').trim();
  if (reason.length < 3) throw fail('Write why the transfer is being undone.', 400);
  if (reason.length > 300) throw fail('Keep the reason under 300 characters.', 400);

  const now = new Date();
  let out = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      out = null;
      const here = await orderRepository.findById(orderId, [], session);
      if (!here) throw fail('Order not found.', 404);
      const tid = String(transferId);
      const asOut = (here.transfersOut || []).find((t) => idOf(t.transferId) === tid);
      const asIn = (here.transfersIn || []).find((t) => idOf(t.transferId) === tid);
      if (!asOut && !asIn) throw fail('Transfer not found on this order.', 404);
      const a = asOut ? here : await orderRepository.findById(asIn.otherOrder, [], session);
      const b = asIn ? here : await orderRepository.findById(asOut.otherOrder, [], session);
      if (!a || !b) throw fail('The other order of this transfer is missing.', 404);
      const tOut = (a.transfersOut || []).find((t) => idOf(t.transferId) === tid);
      const tIn = (b.transfersIn || []).find((t) => idOf(t.transferId) === tid);
      if (!tOut || !tIn) throw fail('This transfer is incomplete — ask devops to look at it.', 409);
      if (tOut.status === 'undone' && tIn.status === 'undone') {
        out = { alreadyDone: true, amount: fromPaise(tOut.amountPaise) };
        return;
      }
      const bNumber = orderNumber(b);
      if (b.paymentStatus === 'paid' || !['awaiting_payment', 'cancelled'].includes(b.status)) {
        throw fail(`Order ${bNumber} is already paid or with the teams, so this transfer cannot be undone. `
          + 'If the money has to go back, cancel that order and refund it from there.', 409);
      }

      // A: put back on each cancellation exactly what this transfer took from it. Refuse
      // if a refund has since settled a record (the money would then be owed twice).
      const byId = new Map((a.cancellations || []).map((c, i) => [idOf(c._id), i]));
      const set = {};
      for (const al of tOut.allocations || []) {
        const i = byId.get(idOf(al.cancellationId));
        const c = i == null ? null : a.cancellations[i];
        const moved = Math.floor(Number(c?.refund?.transferredPaise) || 0);
        const st = c?.refund?.status;
        const reopenable = DUE.has(st) || (st === 'not_applicable' && moved > 0);
        if (!c || moved < al.paise || !reopenable) {
          throw fail('Part of this refund was settled after the transfer, so it cannot be undone here. Ask devops.', 409);
        }
        set[`cancellations.${i}.refund.transferredPaise`] = moved - al.paise;
        if (st === 'not_applicable') set[`cancellations.${i}.refund.status`] = al.priorStatus === 'failed' ? 'failed' : 'pending';
      }
      const actorName = actor.name || '';
      const aNumber = orderNumber(a);
      const amount = tOut.amountPaise;
      const seq = Number(a.refundSeq) || 0;
      const aRes = await orderRepository.model.updateOne(
        {
          _id: a._id,
          ...(seq === 0 ? { refundSeq: { $in: [0, null] } } : { refundSeq: seq }),
          transfersOut: { $elemMatch: { transferId: tOut.transferId, status: 'active' } },
        },
        {
          $set: {
            ...set,
            refundSeq: seq + 1,
            'transfersOut.$[t].status': 'undone',
            'transfersOut.$[t].undoneAt': now,
            'transfersOut.$[t].undoneBy': actor._id,
            'transfersOut.$[t].undoneByName': actorName,
            'transfersOut.$[t].undoReason': reason,
          },
          $push: {
            statusHistory: {
              status: a.status, timestamp: now, updatedBy: actor._id, reason: 'money_transfer_undone',
              notes: `Transfer of ${inr(amount)} to order ${bNumber} undone by ${actorName}: ${reason}. It is refund due here again.`,
              metadata: { transferId: tid },
            },
          },
        },
        { session, arrayFilters: [{ 't.transferId': tOut.transferId }] },
      );
      if (aRes.matchedCount !== 1) throw fail('This order changed just now. Reload and try again.', 409);

      const bRes = await orderRepository.model.updateOne(
        {
          _id: b._id,
          paymentStatus: { $ne: 'paid' },
          transfersIn: { $elemMatch: { transferId: tIn.transferId, status: 'active' } },
        },
        {
          $set: {
            'transfersIn.$[t].status': 'undone',
            'transfersIn.$[t].undoneAt': now,
            'transfersIn.$[t].undoneBy': actor._id,
            'transfersIn.$[t].undoneByName': actorName,
            'transfersIn.$[t].undoReason': reason,
          },
          $push: {
            statusHistory: {
              status: b.status, timestamp: now, updatedBy: actor._id, reason: 'money_transfer_undone',
              notes: `${inr(amount)} moved in from order ${aNumber} was undone by ${actorName}: ${reason}. It is no longer paid on this order.`,
              metadata: { transferId: tid },
            },
          },
        },
        { session, arrayFilters: [{ 't.transferId': tIn.transferId }] },
      );
      if (bRes.matchedCount !== 1) throw fail(`Order ${bNumber} changed just now. Reload and try again.`, 409);
      out = { alreadyDone: false, amount: fromPaise(amount), fromNumber: aNumber, toNumber: bNumber, aId: idOf(a._id), bId: idOf(b._id) };
    });
  } finally {
    await session.endSession();
  }

  if (out.alreadyDone) return out;
  auditLogger.logAction(req, 'ORDER_MONEY_TRANSFER_UNDONE', 'Order', out.aId, {
    transferId: String(transferId), toOrderId: out.bId, amount: out.amount, reason,
  });
  await tellAccounts(`order-transfer-${transferId}-undone`,
    `↩️ ${out.fromNumber} → ${out.toNumber}: the move of ${inr(toPaise(out.amount))} was undone by ${actor.name}. `
    + `Reason: ${reason}. It is refund due on ${out.fromNumber} again.`,
    [out.aId, out.bId]);
  return out;
}

export default { transferOptions, transferToOrder, undoTransfer, transferView };
