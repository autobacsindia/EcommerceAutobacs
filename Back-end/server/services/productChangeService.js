/**
 * Change an out-of-stock product on an order, after the customer agreed (owner, 2026-12-28).
 *
 * Example: order ₹5,000 for roof rail X, X is out of stock, the customer agrees on the
 * phone to roof rail Y at ₹7,000. The marketing head changes it: the order keeps its
 * number, the line shows Y, "X → Y" stays in the history, an extra charge of ₹2,000 is
 * raised, and nobody buys Y until that ₹2,000 is paid.
 *
 * ── THE RULES ───────────────────────────────────────────────────────────────────────
 *  - Only the marketing head changes a product. The admin and the other teams see it.
 *  - Only a line procurement marked out of stock and nobody has asked a refund for.
 *  - No change without the customer's yes: how, when, optional note and screenshot.
 *  - Every amount is worked out here from the catalogue and the order. The browser sends
 *    back the difference it SHOWED, and a different figure now refuses the change.
 *  - MONEY on a paid order: the order's totals are never rewritten. The line keeps the
 *    amount it was charged at, and the difference is its own record —
 *      dearer    an extra charge (Accounts approves, the customer pays); the line is held
 *                (`customerPaymentAt`) until that payment is verified
 *      absorbed  the new product at the old price, with a written reason
 *      cheaper   a price correction (Accounts approves and pays it back)
 *    Nothing here moves money by itself.
 *  - A ship-before-payment order has not been paid, so there the total itself moves —
 *    refused once a payment link or a bank transfer for the old total exists.
 *  - Coupon rupees and the delivery fee stay as they were.
 *  - A supplier already paid for the old product: that money is recorded as supplier
 *    credit first (a refund claim), so it is never forgotten. A made-to-order advance
 *    blocks the change.
 *
 * ── CONCURRENCY ─────────────────────────────────────────────────────────────────────
 * The order write is one compare-and-set on everything the amounts were worked out from
 * (the line, its workflow stage, the refund fence, the corrections, parcels, payment
 * state), inside one transaction with the extra charge. A double click or a retry
 * returns the change already made (`clientKey`).
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import pricingService from './pricingService.js';
import orderRepository, { refundFence } from '../repositories/orderRepository.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import paymentRequestRepository from '../repositories/paymentRequestRepository.js';
import supplierDealRepository from '../repositories/supplierDealRepository.js';
import supplierLedgerRepository from '../repositories/supplierLedgerRepository.js';
import { orderNumber } from './invoiceService.js';
import { findSalesProducts } from './salesOrderService.js';
import { cancelLoaded } from './orderExtraChargeService.js';
import { lineCeilingPaise } from './priceCorrectionService.js';
import { openSupplierPaymentFor } from './paymentRequestService.js';
import { advanceBlockReason } from './supplierAdvanceGuard.js';
import { canViewWorkflowOrder, refreshWorkflowOpen, workflowCan, workflowEvent, WORKFLOW_RACE } from './teamWorkflowService.js';
import { PRODUCT_CHANGE_EMAIL_JOB } from './productChangeEmailService.js';
import { WORKFLOW_CHAT_JOB } from './chatBusinessUpdates.js';
import { putPrivateAsset, deletePrivateAsset, readPrivateAsset } from './storage/privateUploads.js';
import { checkAttachments } from './storage/attachmentCheck.js';
import { storeAll } from './storage/storeAll.js';
import { STAGE, STAGE_LABELS, STOCK, workflowView } from '../utils/teamWorkflow.js';
import { shippedQuantityByItem } from '../utils/orderFulfilment.js';
import { cancelledQuantityByItem } from '../utils/orderCancellation.js';
import { committedCorrectionsPaise } from '../utils/priceCorrection.js';
import { gstSplitPaise, orderTotalWithPriceChanges } from '../utils/extraCharge.js';
import {
  activeChanges, currentLinePaise, isSupersededFor, lineValuePaise, snapshotName, unitPriceFor,
} from '../utils/productChange.js';
import { toPaise, fromPaise } from '../utils/money.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { isPayLaterDue } from '../config/payLater.js';
import { EXTRA_ELIGIBLE_ORDER_STATUSES, MAX_EXTRA_RUPEES, MAX_LIVE_EXTRAS } from '../config/extraCharges.js';
import {
  CLIENT_KEY_PATTERN, CORRECTION_GST_RATE, CORRECTION_STATUS, MAX_CORRECTIONS_PER_ORDER,
} from '../config/priceCorrection.js';
import {
  AGREEMENT_CHANNELS, AGREEMENT_CHANNEL_VALUES, AGREEMENT_MAX_AGE_DAYS, MAX_CHANGES_PER_ORDER,
  MAX_CHANGE_QUANTITY, MAX_NOTE_CHARS, MIN_DIFFERENCE_PAISE, MIN_REASON_CHARS, PRODUCT_CHANGE_REASON,
  PROOF_FOLDER, SETTLEMENT,
} from '../config/productChange.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const inr = (paise) => `₹${fromPaise(paise).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const clean = (v, max = MAX_NOTE_CHARS) => String(v ?? '').trim().slice(0, max);
const DAY = 24 * 3600 * 1000;
const NOT_ALLOWED = 'Only the Marketing head can change a product on an order.';
const PRICE_MOVED = 'The amounts changed while you were looking at them. Check the new amounts and confirm again.';

// ── Who ──────────────────────────────────────────────────────────────────────────────
const isAdmin = (u) => u?.role === 'admin';
const onTeam = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;
export const mayChange = (u) => workflowCan.changeProduct(u);
/** History is for everyone who may open the order, and the marketing team (they read every order). */
const mayView = (u, order) => canViewWorkflowOrder(u, order) || onTeam(u, STAFF_TEAMS.MARKETING);
/** Money figures: not for procurement and operations, who see no selling prices on an order. */
const seesMoney = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS) || onTeam(u, STAFF_TEAMS.MARKETING) || onTeam(u, STAFF_TEAMS.SALES);
/** The written reason for a price given away, and the proof files: those who answer for the money. */
const seesReasons = (u) => isAdmin(u) || onTeam(u, STAFF_TEAMS.ACCOUNTS) || workflowCan.changeProduct(u);

// ── Reading ──────────────────────────────────────────────────────────────────────────
async function loadOrder(orderId, session = null) {
  if (!mongoose.isValidObjectId(orderId)) throw fail('Order not found.', 404);
  const order = await orderRepository.model.findById(orderId)
    .populate('user', 'name email phone').populate('salesUser', 'name').session(session).lean();
  if (!order) throw fail('Order not found.', 404);
  return order;
}

const findItem = (order, lineId) => (order.items || []).find((i) => idOf(i._id) === String(lineId));
const findChange = (order, changeId) => (order.productChanges || []).find((c) => idOf(c._id) === String(changeId));

/** The line and its workflow record, or the reason this product cannot be changed, in words. */
function changeableLine(order, lineId) {
  const item = findItem(order, lineId);
  if (!item) throw fail('That product is not on this order.', 404);
  if (['cancelled', 'returned'].includes(order.status)) {
    throw fail(`This order is ${order.status}, so its products cannot be changed.`, 409);
  }
  const payLater = isPayLaterDue(order);
  if (order.paymentStatus !== 'paid' && !payLater) {
    throw fail(order.salesUser
      ? 'The customer has not paid for this order in full yet. Edit its quotation instead, or wait for the full payment and change the product after that.'
      : 'This order is not paid yet, so its product cannot be changed. The customer can order the other product instead.', 409);
  }
  if (!EXTRA_ELIGIBLE_ORDER_STATUSES.includes(order.status)) {
    throw fail(`This order is "${order.status}", so its products cannot be changed.`, 409);
  }
  const view = workflowView(order);
  const wfLine = view?.lines.find((l) => l.itemId === idOf(item._id));
  if (!wfLine) throw fail('This order has not reached the teams yet, so there is no out-of-stock product to change.', 409);
  if ((cancelledQuantityByItem(order).get(idOf(item._id)) || 0) > 0) {
    throw fail(`"${item.name}" was cancelled or refunded, fully or partly. It cannot be changed any more.`, 409);
  }
  if ((shippedQuantityByItem(order).get(idOf(item._id)) || 0) > 0) {
    throw fail(`"${item.name}" is already packed or shipped. Use a return instead.`, 409);
  }
  if (wfLine.stage === STAGE.CUSTOMER_PAYMENT) {
    throw fail('This product was already changed and the customer still has to pay the difference. Wait for the payment, or take that change back first.', 409);
  }
  if (wfLine.stage === STAGE.ACCOUNTS_APPROVAL) {
    throw fail('A refund was asked for this product. Undo "Customer wants refund" first, then change it.', 409);
  }
  if (wfLine.stage !== STAGE.CUSTOMER_DECISION) {
    throw fail(`Only an out-of-stock product can be changed. This one is "${STAGE_LABELS[wfLine.stage]}". Ask procurement to mark it out of stock first.`, 409);
  }
  if ((order.priceCorrections || []).some((c) => idOf(c.lineId) === idOf(item._id) && c.status === CORRECTION_STATUS.AWAITING_APPROVAL)) {
    throw fail('A price correction on this product is waiting for Accounts. Change the product after they decide.', 409);
  }
  if ((order.productChanges || []).length >= MAX_CHANGES_PER_ORDER) {
    throw fail(`Products on this order were already changed ${MAX_CHANGES_PER_ORDER} times, which is the most we keep on one order.`, 409);
  }
  if (payLater && ((order.paymentParts || []).length || order.payLater.linkClaimedAt || order.payLater.linkSentAt)) {
    throw fail('A payment link for the old amount was already sent to the customer. Change the product after they have paid it.', 409);
  }
  if (order.bankTransferPendingAt) {
    throw fail('A bank transfer on this order is waiting for Accounts. Change the product after they confirm or reject it.', 409);
  }
  return { item, wfLine, payLater };
}

/**
 * The supplier side: nothing open, no made-to-order advance, and money already paid for
 * the old product recorded as owed back to us. Returns the payments that were for the
 * old product, so they never count as the new one's cost.
 */
async function supplierPayments(order, item) {
  const lineId = idOf(item._id);
  const open = await openSupplierPaymentFor(order._id, [lineId]);
  if (open) throw fail(`Supplier payment ${open.number} for this product is still open. Procurement must cancel it (or Accounts decline it) before the product is changed.`, 409);
  if (await advanceBlockReason(order._id, [lineId])) {
    throw fail('This product is made to order and its supplier was already paid an advance, so it cannot be changed.', 409);
  }
  const [deal] = await supplierDealRepository.findOpenForOrder(order._id, [item._id], 1);
  if (deal) throw fail('This product has an open supplier deal. Procurement must cancel the deal before the product is changed.', 409);
  const line = (order.workflow?.lines || []).find((l) => idOf(l.itemId) === lineId);
  if ((line?.parts || []).some((p) => p.reviewStatus === 'pending')) {
    throw fail('A supplier change on this product is waiting for Accounts to review. Change the product after that.', 409);
  }
  const paid = (await paymentRequestRepository.findForOrder(order._id)).filter((r) => r.kind === 'supplier' && r.status === 'paid'
    && (r.itemIds || []).some((id) => idOf(id) === lineId) && !isSupersededFor(order, r, lineId));
  if (!paid.length) return [];
  const claimed = new Set((await supplierLedgerRepository.claimsFor(paid.map((r) => r._id))).map((c) => idOf(c.paymentRequest)));
  const missing = paid.filter((r) => !claimed.has(idOf(r._id)));
  if (missing.length) {
    throw fail(`The supplier was already paid for this product (${missing.map((r) => r.number).join(', ')}). Procurement must first record that money as supplier credit on this order ("Supplier must refund"). After that you can change the product.`, 409);
  }
  return paid.map((r) => r._id);
}

/** The new product, priced from the catalogue as a customer would pay today. */
async function priceNew(order, { product, variantId, quantity }, session) {
  if (!mongoose.isValidObjectId(product)) throw fail('Choose the new product.', 400);
  if (variantId && !mongoose.isValidObjectId(variantId)) throw fail('Choose the option (size, colour or model) of the new product.', 400);
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_CHANGE_QUANTITY) {
    throw fail(`The quantity must be a whole number from 1 to ${MAX_CHANGE_QUANTITY}.`, 400);
  }
  let priced;
  try {
    priced = await pricingService.priceItems(
      [{ product: String(product), variantId: variantId ? String(variantId) : undefined, quantity: qty }],
      session,
      // A website order pays website prices; a seller's order the catalogue price.
      { festivalOffer: order.source === 'web' && !order.salesUser },
    );
  } catch (err) {
    if (err instanceof AppError && err.statusCode < 500) {
      throw fail(err.expose ? err.message : 'That product is no longer on the website. Choose another one.', 409);
    }
    throw err;
  }
  const [it] = priced.orderItems;
  if (!(it.price > 0)) throw fail('That product has no price on the website, so it cannot be used.', 409);
  return it;
}

/**
 * Everything the change comes to, worked out from the order and the catalogue as they
 * are now. Used by the preview and, again, by the change itself.
 */
async function plan(order, lineId, input) {
  const { item, wfLine, payLater } = changeableLine(order, lineId);
  const supplierRequests = await supplierPayments(order, item);
  const next = await priceNew(order, input);
  if (idOf(next.product) === idOf(item.product) && idOf(next.variantId) === idOf(item.variantId)) {
    throw fail('That is the product already on the order. Choose a different product or option.', 400);
  }
  const extras = await orderExtraChargeRepository.findByOrder(order._id);
  const currentPaise = currentLinePaise(order, item, extras);
  const newPaise = toPaise(next.price) * next.quantity;
  const differencePaise = newPaise - currentPaise;
  const small = Math.abs(differencePaise) < MIN_DIFFERENCE_PAISE;
  const absorb = input.absorb === true || input.absorb === 'true';

  let settlement;
  if (differencePaise > 0 && absorb) settlement = SETTLEMENT.ABSORBED;
  else if (payLater) settlement = differencePaise === 0 ? SETTLEMENT.NONE : SETTLEMENT.REPRICED;
  else if (small) settlement = SETTLEMENT.NONE;
  else settlement = differencePaise > 0 ? SETTLEMENT.EXTRA : SETTLEMENT.CORRECTION;

  if (settlement === SETTLEMENT.EXTRA) {
    if (fromPaise(differencePaise) > MAX_EXTRA_RUPEES) throw fail('The difference is more than one extra charge can carry. Please check the product and the quantity.', 422);
    if (extras.filter((e) => ['awaiting_accounts', 'approved', 'paid'].includes(e.status)).length >= MAX_LIVE_EXTRAS) {
      throw fail(`This order already has ${MAX_LIVE_EXTRAS} extra charges, which is the most one order can have.`, 409);
    }
  }
  if (settlement === SETTLEMENT.CORRECTION) {
    if ((order.priceCorrections || []).length >= MAX_CORRECTIONS_PER_ORDER) {
      throw fail(`This order already has ${MAX_CORRECTIONS_PER_ORDER} price corrections, which is the most one order can have.`, 409);
    }
    const ceiling = await lineCeilingPaise(order, item._id);
    if (-differencePaise > ceiling) {
      throw fail(`${inr(-differencePaise)} has to go back to the customer, but only ${inr(ceiling)} can be sent back on this product. The rest was paid as an extra charge or taken off by a coupon. Ask the admin to refund the paid extra charge first, then change the product.`, 422);
    }
  }
  const reprice = settlement === SETTLEMENT.REPRICED;
  if (reprice && toPaise(order.totalAmount) + differencePaise <= 0) {
    throw fail('With this product the order would come to nothing after its discount. Choose another product.', 422);
  }

  const price = reprice ? next.price
    : next.quantity === item.quantity ? item.price
      : unitPriceFor(lineValuePaise(item), next.quantity);
  const totals = orderTotalWithPriceChanges(order, extras);
  const orderNowPaise = toPaise(totals.total) - committedCorrectionsPaise(order);
  const movesOrder = ![SETTLEMENT.NONE, SETTLEMENT.ABSORBED].includes(settlement);
  return {
    item, wfLine, next, price, supplierRequests, currentPaise, newPaise, differencePaise, settlement,
    orderNowPaise, orderAfterPaise: orderNowPaise + (movesOrder ? differencePaise : 0),
  };
}

// ── Preview ──────────────────────────────────────────────────────────────────────────

/** Old amount, new amount and difference, before anything is changed. Writes nothing. */
export async function preview(actor, orderId, lineId, input = {}) {
  if (!mayChange(actor)) throw fail(NOT_ALLOWED, 403);
  const order = await loadOrder(orderId);
  const p = await plan(order, lineId, input);
  const notes = [];
  if (p.settlement === SETTLEMENT.EXTRA) notes.push(`The customer pays ${inr(p.differencePaise)} more. Accounts approves it first. The new product is not bought until it is paid.`);
  if (p.settlement === SETTLEMENT.CORRECTION) notes.push(`${inr(-p.differencePaise)} goes back to the customer after Accounts approves it.`);
  if (p.settlement === SETTLEMENT.ABSORBED) notes.push(`The customer gets the new product at the old price. We give away ${inr(p.differencePaise)}, and your reason is shown to Accounts and the admin.`);
  if (p.settlement === SETTLEMENT.REPRICED) notes.push('The customer has not paid yet, so the order total changes and they pay the new total.');
  if (p.settlement === SETTLEMENT.NONE) notes.push('The amount stays the same.');
  if (Number(order.discount) > 0) notes.push(`The order's discount of ${inr(toPaise(order.discount))} stays as it is.`);
  if (Number(order.shippingCost) > 0) notes.push('The delivery fee stays as it is.');
  if (order.gstInvoice?.uploadedAt) notes.push('A GST invoice is already uploaded. Accounts will be asked to replace it.');
  return {
    old: { name: snapshotName(p.item), image: p.item.image || '', quantity: p.item.quantity, amount: fromPaise(p.currentPaise) },
    next: {
      product: idOf(p.next.product), variantId: idOf(p.next.variantId) || null, name: snapshotName(p.next), image: p.next.image || '',
      quantity: p.next.quantity, unitPrice: p.next.price, amount: fromPaise(p.newPaise),
    },
    difference: fromPaise(p.differencePaise),
    settlement: p.settlement,
    canAbsorb: p.differencePaise > 0,
    orderTotal: { now: fromPaise(p.orderNowPaise), after: fromPaise(p.orderAfterPaise) },
    notes,
  };
}

// ── The change ───────────────────────────────────────────────────────────────────────

function cleanAgreement(order, input) {
  const how = String(input.agreedHow ?? '');
  if (!AGREEMENT_CHANNEL_VALUES.includes(how)) throw fail('Say how the customer agreed: phone call, WhatsApp or email.', 400);
  const at = new Date(input.agreedAt ?? NaN);
  if (Number.isNaN(at.getTime())) throw fail('Say when the customer agreed.', 400);
  const now = Date.now();
  if (at.getTime() > now + 10 * 60 * 1000) throw fail('The time the customer agreed cannot be in the future.', 400);
  if (at.getTime() < now - AGREEMENT_MAX_AGE_DAYS * DAY) throw fail(`The customer's agreement cannot be older than ${AGREEMENT_MAX_AGE_DAYS} days. Please ask them again.`, 400);
  if (order.createdAt && at.getTime() < new Date(order.createdAt).getTime() - DAY) throw fail('The customer cannot have agreed before the order was placed.', 400);
  return { how, at, note: clean(input.agreedNote) };
}

const resourceTypeOf = (f) => (f.contentType === 'application/pdf' ? 'raw' : 'image');
const removeFiles = (files) => Promise.all((files || []).map((f) =>
  deletePrivateAsset({ publicId: f.publicId, provider: f.provider, resourceType: resourceTypeOf(f) }).catch(() => {})));

const storeFiles = (checked) => storeAll(checked, async ({ file, contentType, ext, name }) => {
  const ref = await putPrivateAsset({
    buffer: file.buffer, folder: PROOF_FOLDER,
    basename: `agreed-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`,
    contentType, cloudinaryPrivate: true,
  });
  return { _id: new mongoose.Types.ObjectId(), publicId: ref.publicId, provider: ref.provider, contentType, bytes: ref.bytes, name };
}, (f) => removeFiles([f]));

const snapshot = (item, over = {}) => ({
  product: item.product ? idOf(item.product) : undefined, ...(item.custom ? { custom: true } : {}),
  variantId: item.variantId || null, variantLabel: item.variantLabel || null, name: item.name || '', image: item.image || '',
  quantity: item.quantity, price: item.price, listPrice: item.listPrice ?? null,
  ...(item.festivalOffer ? { festivalOffer: item.festivalOffer } : {}), ...over,
});

/** `field` is an array still exactly this long — also on documents written before it existed. */
const sameLength = (field, n) => (n === 0 ? { [`${field}.0`]: { $exists: false } } : { [field]: { $size: n } });

/** The order is still what the amounts were worked out from: every input, in one filter. */
function unchangedFilter(order, item, wfLine) {
  return {
    _id: order._id,
    status: order.status,
    paymentStatus: order.paymentStatus,
    totalAmount: order.totalAmount,
    ...refundFence(order.refundSeq),
    items: { $elemMatch: { _id: item._id, product: item.product ?? null, variantId: item.variantId ?? null, quantity: item.quantity, price: item.price } },
    'workflow.lines': {
      $elemMatch: {
        itemId: item._id, stock: STOCK.OUT_OF_STOCK, refundRequestedAt: null, accountsApprovedAt: null,
        customerPaymentAt: null, partsRev: wfLine.partsRev ?? null,
      },
    },
    ...sameLength('productChanges', (order.productChanges || []).length),
    ...sameLength('priceCorrections', (order.priceCorrections || []).length),
    ...sameLength('shipments', (order.shipments || []).length),
    ...sameLength('cancellations', (order.cancellations || []).length),
    ...sameLength('paymentParts', (order.paymentParts || []).length),
    bankTransferPendingAt: null,
    // A payment link for the old total going out at this moment (ship before payment).
    ...(order.paymentStatus === 'paid' ? {} : { 'payLater.linkClaimedAt': null, 'payLater.linkSentAt': null }),
  };
}

const itemSet = (s) => ({
  'items.$[i].product': s.product ? new mongoose.Types.ObjectId(idOf(s.product)) : null,
  'items.$[i].variantId': s.variantId || null,
  'items.$[i].variantLabel': s.variantLabel || null,
  'items.$[i].name': s.name,
  'items.$[i].image': s.image || '',
  'items.$[i].quantity': s.quantity,
  'items.$[i].price': s.price,
  'items.$[i].listPrice': s.listPrice ?? null,
  ...(s.festivalOffer ? { 'items.$[i].festivalOffer': s.festivalOffer } : {}),
  ...(s.custom ? { 'items.$[i].custom': true } : {}),
});
const itemUnset = (s) => ({
  ...(s.festivalOffer ? {} : { 'items.$[i].festivalOffer': '' }),
  ...(s.custom ? {} : { 'items.$[i].custom': '' }),
});

/**
 * Money already sent back on this line is spread over its units (utils/priceCorrection.js),
 * so a new quantity re-spreads the same amount. No amount changes.
 */
async function respreadCorrections(orderId, lineId, quantity, session) {
  await orderRepository.model.updateOne(
    { _id: orderId, 'priceCorrections.lineId': lineId },
    { $set: { 'priceCorrections.$[c].units': quantity } },
    { session, arrayFilters: [{ 'c.lineId': lineId }] },
  );
}

async function inTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let out;
    await session.withTransaction(async () => { out = await work(session); });
    return out;
  } finally {
    await session.endSession();
  }
}

/** The extra charge that carries the difference. Accounts and the customer see its reason. */
function extraDoc(order, change, actor, sequence, now) {
  const amount = fromPaise(change.differencePaise);
  const reason = clean(`Product changed from ${snapshotName(change.from)} to ${snapshotName(change.to)}: price difference`);
  return {
    _id: change.extraCharge,
    order: order._id, orderNumber: orderNumber(order), user: idOf(order.user) || null,
    salesUser: idOf(order.salesUser) || null, salesUserName: order.salesUser?.name || '',
    customer: {
      name: order.shippingAddress?.fullName || order.user?.name || '',
      city: [order.shippingAddress?.city, order.shippingAddress?.state].filter(Boolean).join(', '),
    },
    sequence, clientKey: `product-change-${idOf(change._id)}`,
    amount, reason, customerConfirmed: true,
    productChange: { changeId: change._id, lineId: change.lineId, name: snapshotName(change.to) },
    status: 'awaiting_accounts', requestedBy: actor._id, requestedByName: actor.name || '',
    history: [{ at: now, by: actor._id, byName: actor.name || '', action: 'requested', note: `${inr(change.differencePaise)}: ${reason}`.slice(0, 1000) }],
  };
}

function correctionRecord(order, change, item, actor, now) {
  const amountPaise = -change.differencePaise;
  const split = gstSplitPaise(amountPaise, CORRECTION_GST_RATE);
  return {
    _id: change.correctionId,
    sequence: Math.max(0, ...(order.priceCorrections || []).map((c) => c.sequence || 0)) + 1,
    clientKey: `product-change-${idOf(change._id)}`.slice(0, 64),
    lineId: item._id, lineName: snapshotName(change.to), units: change.to.quantity, amountPaise,
    gstRate: CORRECTION_GST_RATE, taxablePaise: split.taxable, gstPaise: split.gst,
    reason: PRODUCT_CHANGE_REASON,
    note: clean(`Product changed from ${snapshotName(change.from)} (${inr(change.currentPaise)}) to ${snapshotName(change.to)} (${inr(change.newPaise)})`),
    status: CORRECTION_STATUS.AWAITING_APPROVAL,
    raisedBy: actor._id, raisedByName: actor.name || '', raisedAt: now,
  };
}

/** Write one planned change. Null when the order moved since it was read. */
async function write(actor, order, p, { change, now }) {
  const { item, wfLine } = p;
  const held = change.settlement === SETTLEMENT.EXTRA;
  const reprice = change.settlement === SETTLEMENT.REPRICED;
  const words = `${snapshotName(change.from)} → ${snapshotName(change.to)}${change.to.quantity > 1 ? ` ×${change.to.quantity}` : ''}. `
    + `Customer agreed by ${AGREEMENT_CHANNELS[change.agreement.how].toLowerCase()}`;
  const set = {
    ...itemSet(change.to),
    'workflow.lines.$[l]': {
      itemId: item._id, stock: STOCK.PENDING,
      ...(held ? { customerPaymentAt: now, customerPaymentExtra: change.extraCharge } : {}),
    },
  };
  if (reprice) {
    const { gst } = gstSplitPaise(Math.abs(change.differencePaise), CORRECTION_GST_RATE);
    const sign = change.differencePaise > 0 ? 1 : -1;
    set.totalAmount = fromPaise(toPaise(order.totalAmount) + change.differencePaise);
    set.subtotal = fromPaise(toPaise(order.subtotal) + change.differencePaise);
    set.tax = fromPaise(Math.max(0, toPaise(order.tax) + sign * gst));
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const sequence = held ? (await orderExtraChargeRepository.lastSequence(order._id)) + 1 : null;
    try {
      return await inTransaction(async (session) => {
        const record = { ...change, ...(held ? { extraSequence: sequence } : {}) };
        const push = {
          productChanges: record,
          'workflow.history': {
            $each: [workflowEvent(actor, held ? 'product_change_unpaid' : 'product_changed', { itemId: item._id, note: words })],
            $slice: -300,
          },
        };
        if (change.settlement === SETTLEMENT.CORRECTION) push.priceCorrections = correctionRecord(order, change, item, actor, now);
        const updated = await orderRepository.model.findOneAndUpdate(
          unchangedFilter(order, item, wfLine),
          { $set: set, $unset: itemUnset(change.to), $push: push },
          { new: true, session, arrayFilters: [{ 'i._id': item._id }, { 'l.itemId': item._id }] },
        ).lean();
        if (!updated) return null;
        if (held) await orderExtraChargeRepository.model.create([extraDoc(order, change, actor, sequence, now)], { session });
        if (change.to.quantity !== change.from.quantity) await respreadCorrections(order._id, item._id, change.to.quantity, session);
        return updated;
      });
    } catch (err) {
      // Another extra charge took the same number: nothing was written, take the next one.
      if (err?.code !== 11000) throw err;
    }
  }
  throw fail(WORKFLOW_RACE, 409);
}

/**
 * Change the product. Idempotent on `clientKey`.
 * @param {{ product, variantId?, quantity, expectedDifference, absorb?, absorbReason?,
 *           agreedHow, agreedAt, agreedNote?, clientKey }} input
 * @returns {Promise<{ change: object, created: boolean }>}
 */
export async function change(actor, orderId, lineId, input = {}, files = [], req) {
  if (!mayChange(actor)) throw fail(NOT_ALLOWED, 403);
  const clientKey = String(input.clientKey ?? '');
  if (!CLIENT_KEY_PATTERN.test(clientKey)) throw fail('The form key is missing. Reload the page and try again.', 400);

  let order = await loadOrder(orderId);
  const existing = () => (order.productChanges || []).find((c) => c.clientKey === clientKey);
  if (existing()) return { change: await shapeOne(actor, order, existing()), created: false };

  const agreement = cleanAgreement(order, input);
  const absorbReason = clean(input.absorbReason);
  const expectedPaise = input.expectedDifference === '' || input.expectedDifference == null ? NaN : toPaise(input.expectedDifference);
  if (!Number.isFinite(expectedPaise)) throw fail('Check the amounts before you confirm the change.', 400);
  const checked = checkAttachments(files, { noun: 'screenshot' });

  let proof = null;
  let saved = null;
  let record = null;
  try {
    // Two attempts: the second only when something else on the order moved under us.
    for (let attempt = 0; attempt < 2 && !saved; attempt += 1) {
      if (attempt > 0) {
        order = await loadOrder(orderId);
        if (existing()) {
          await removeFiles(proof);
          return { change: await shapeOne(actor, order, existing()), created: false };
        }
      }
      const p = await plan(order, lineId, input);
      if (p.differencePaise !== expectedPaise) throw fail(PRICE_MOVED, 409);
      const absorbed = p.settlement === SETTLEMENT.ABSORBED;
      if (absorbed && absorbReason.length < MIN_REASON_CHARS) throw fail('Write why the customer gets the new product at the old price. Accounts and the admin will see it.', 400);
      proof ??= await storeFiles(checked);

      const now = new Date();
      const reprice = p.settlement === SETTLEMENT.REPRICED;
      record = {
        _id: new mongoose.Types.ObjectId(), clientKey, lineId: p.item._id,
        from: snapshot(p.item),
        fromWorkflow: (order.workflow.lines || []).find((l) => idOf(l.itemId) === idOf(p.item._id)),
        to: snapshot(
          { product: p.next.product, variantId: p.next.variantId, variantLabel: p.next.variantLabel, name: p.next.name, image: p.next.image },
          // The festival offer describes the unit price, so it belongs on the line only when that price does.
          { quantity: p.next.quantity, price: p.price, listPrice: null, ...(reprice && p.next.festivalOffer ? { festivalOffer: p.next.festivalOffer } : {}) },
        ),
        catalogPrice: p.next.price, currentPaise: p.currentPaise, newPaise: p.newPaise, differencePaise: p.differencePaise,
        settlement: p.settlement,
        ...(absorbed ? { absorbReason, absorbedByName: actor.name || '' } : {}),
        ...(p.settlement === SETTLEMENT.EXTRA ? { extraCharge: new mongoose.Types.ObjectId() } : {}),
        ...(p.settlement === SETTLEMENT.CORRECTION ? { correctionId: new mongoose.Types.ObjectId() } : {}),
        agreement: { ...agreement, proof },
        ...(p.supplierRequests.length ? { supplierRequests: p.supplierRequests } : {}),
        ...(order.gstInvoice?.uploadedAt ? { hadGstInvoice: true } : {}),
        by: actor._id, byName: actor.name || '', at: now,
      };
      saved = await write(actor, order, p, { change: record, now });
    }
    if (!saved) throw fail(WORKFLOW_RACE, 409);
  } catch (err) {
    await removeFiles(proof);
    throw err;
  }

  await afterChange(actor, saved, record, req);
  return { change: await shapeOne(actor, saved, findChange(saved, record._id)), created: true };
}

// Loaded on use, like teamWorkflowService: the queue connects to Redis.
const enqueue = async (name, data) => {
  try {
    (await import('../queue/queues.js')).enqueueNotification(name, data);
  } catch (err) {
    console.error(`[ProductChange] could not queue ${name}:`, err.message);
  }
};

const accountsNote = (c) => [
  c.settlement === SETTLEMENT.EXTRA && `please approve the extra ${inr(c.differencePaise)} the customer has to pay.`,
  c.settlement === SETTLEMENT.CORRECTION && `please approve ${inr(-c.differencePaise)} to go back to the customer.`,
  c.settlement === SETTLEMENT.ABSORBED && `the customer gets the new product at the old price (${inr(c.differencePaise)} given away). Reason: “${clean(c.absorbReason, 200)}”.`,
  c.hadGstInvoice && 'The GST invoice already uploaded shows the old product, so please upload a corrected one.',
].filter(Boolean).join(' ');

/** Follow-ups. The change is saved: nothing here may fail it, and the sweeps repair what is missed. */
async function afterChange(actor, order, c, req) {
  const orderId = idOf(order._id);
  const itemId = idOf(c.lineId);
  const swap = `${snapshotName(c.from)} → ${snapshotName(c.to)}`;
  auditLogger.logAction(req, 'UPDATE', 'Order', orderId, {
    change: 'product_changed', itemId, from: snapshotName(c.from), to: snapshotName(c.to), settlement: c.settlement,
    difference: fromPaise(c.differencePaise), agreedBy: c.agreement.how, ...(c.absorbReason ? { reason: c.absorbReason } : {}),
  });
  await enqueue(WORKFLOW_CHAT_JOB, { event: c.settlement === SETTLEMENT.EXTRA ? 'product_change_unpaid' : 'product_changed', orderId, itemId, by: actor.name, note: swap });
  await enqueue(PRODUCT_CHANGE_EMAIL_JOB, { orderId, changeId: idOf(c._id) });
  const note = accountsNote(c);
  if (note) await enqueue(WORKFLOW_CHAT_JOB, { event: 'product_change_accounts', orderId, itemId, by: actor.name, note: `${swap}. ${note}` });
  await refreshDerived(orderId);
}

async function refreshDerived(orderId) {
  try {
    await refreshWorkflowOpen(orderId);
    const { refreshOrder } = await import('./supplierMarginService.js');
    await refreshOrder(orderId);
  } catch (err) {
    console.error(`[ProductChange] follow-up for order ${orderId} failed (ignored):`, err.message);
  }
}

// ── The customer has not paid the difference ─────────────────────────────────────────

/**
 * Settle a change that waits for the customer's money, when they will not pay it:
 *   absorb  give the new product at the old price, with a reason
 *   undo    take the change back: the line is the old, out-of-stock product again
 * The extra charge is cancelled first (with its payment link), so it can never be paid
 * for something that no longer stands. If the second write then fails, the change stays
 * on hold — nothing is bought — and the same request finishes it.
 */
export async function settle(actor, orderId, changeId, { action, reason } = {}, req) {
  if (!mayChange(actor)) throw fail(NOT_ALLOWED, 403);
  if (!['absorb', 'undo'].includes(action)) throw fail('Choose what to do: give it at the old price, or take the change back.', 400);
  const why = clean(reason);
  if (why.length < MIN_REASON_CHARS) throw fail('Write a short reason.', 400);
  const order = await loadOrder(orderId);
  const c = findChange(order, changeId);
  if (!c) throw fail('That change is not on this order.', 404);
  const done = action === 'undo' ? !!c.undoneAt : !c.undoneAt && c.settlement === SETTLEMENT.ABSORBED;
  if (done) return { change: await shapeOne(actor, order, c) }; // a second click
  const wfLine = workflowView(order)?.lines.find((l) => l.itemId === idOf(c.lineId));
  if (c.undoneAt || c.settlement !== SETTLEMENT.EXTRA || wfLine?.stage !== STAGE.CUSTOMER_PAYMENT || idOf(wfLine.customerPaymentExtra) !== idOf(c.extraCharge)) {
    throw fail('This change is no longer waiting for the customer\'s payment. Refresh the order.', 409);
  }
  const extra = await orderExtraChargeRepository.findById(c.extraCharge);
  if (extra?.status === 'paid' && !extra.refund) throw fail('The customer has just paid the difference. Refresh the order.', 409);
  if (extra && ['awaiting_accounts', 'approved'].includes(extra.status)) {
    await cancelLoaded(actor, extra, { note: action === 'undo' ? `Product change taken back: ${why}` : 'New product given at the old price' }, req);
  }

  const now = new Date();
  const undo = action === 'undo';
  const base = {
    _id: order._id,
    'workflow.lines': { $elemMatch: { itemId: c.lineId, customerPaymentExtra: c.extraCharge } },
    productChanges: { $elemMatch: { _id: c._id, settlement: SETTLEMENT.EXTRA, undoneAt: null } },
  };
  const swap = `${snapshotName(c.from)} → ${snapshotName(c.to)}`;
  // Every team reads this history. Why a price was given away is only for those who answer for the
  // money, so it stays on the change itself (`absorbReason`, see seesReasons).
  const evt = workflowEvent(actor, undo ? 'product_change_undone' : 'product_change_absorbed', { itemId: c.lineId, note: undo ? why : swap });
  const history = { 'workflow.history': { $each: [evt], $slice: -300 } };
  const saved = await inTransaction(async (session) => {
    const updated = undo
      ? await orderRepository.model.findOneAndUpdate(base, {
        $set: {
          ...itemSet(c.from),
          'workflow.lines.$[l]': c.fromWorkflow || { itemId: c.lineId, stock: STOCK.OUT_OF_STOCK, stockBy: actor._id, stockAt: now },
          'productChanges.$[p].undoneAt': now, 'productChanges.$[p].undoneBy': actor._id,
          'productChanges.$[p].undoneByName': actor.name || '', 'productChanges.$[p].undoReason': why,
        },
        $unset: itemUnset(c.from),
        $push: history,
      }, { new: true, session, arrayFilters: [{ 'i._id': c.lineId }, { 'l.itemId': c.lineId }, { 'p._id': c._id }] }).lean()
      : await orderRepository.model.findOneAndUpdate(base, {
        $set: {
          'productChanges.$[p].settlement': SETTLEMENT.ABSORBED, 'productChanges.$[p].absorbReason': why,
          'productChanges.$[p].absorbedByName': actor.name || '',
        },
        $unset: { 'workflow.lines.$[l].customerPaymentAt': '', 'workflow.lines.$[l].customerPaymentExtra': '' },
        $push: history,
      }, { new: true, session, arrayFilters: [{ 'l.itemId': c.lineId }, { 'p._id': c._id }] }).lean();
    if (updated && undo && c.from.quantity !== c.to.quantity) await respreadCorrections(order._id, c.lineId, c.from.quantity, session);
    return updated;
  });
  if (!saved) throw fail(WORKFLOW_RACE, 409);

  const orderIdText = idOf(order._id);
  const itemId = idOf(c.lineId);
  const after = findChange(saved, c._id);
  auditLogger.logAction(req, 'UPDATE', 'Order', orderIdText, { change: evt.action, itemId, reason: why });
  if (undo) await enqueue(WORKFLOW_CHAT_JOB, { event: 'product_change_undone', orderId: orderIdText, itemId, by: actor.name, note: why });
  else {
    await enqueue(WORKFLOW_CHAT_JOB, { event: 'product_changed', orderId: orderIdText, itemId, by: actor.name, note: swap });
    await enqueue(WORKFLOW_CHAT_JOB, { event: 'product_change_accounts', orderId: orderIdText, itemId, by: actor.name, note: `${swap}. ${accountsNote(after)}` });
  }
  await refreshDerived(orderIdText);
  return { change: await shapeOne(actor, saved, after) };
}

// ── The record, for staff ────────────────────────────────────────────────────────────

const EXTRA_WAITS = {
  awaiting_accounts: 'Waiting for Accounts to approve the extra charge',
  approved: 'Waiting for the customer to pay',
  rejected: 'Accounts rejected the extra charge',
  cancelled: 'The extra charge was cancelled',
};

function moneyWords(c, extra, correction) {
  switch (c.settlement) {
    case SETTLEMENT.EXTRA:
      if (extra?.status === 'paid') return extra.refund ? 'The customer paid the difference and it is being refunded' : 'The customer paid the difference';
      return EXTRA_WAITS[extra?.status] || 'Waiting for the customer to pay';
    case SETTLEMENT.CORRECTION:
      return {
        [CORRECTION_STATUS.AWAITING_APPROVAL]: 'Waiting for Accounts to approve the money back',
        [CORRECTION_STATUS.APPROVED]: 'Approved. The money still has to be sent to the customer',
        [CORRECTION_STATUS.PAID]: 'The difference was sent back to the customer',
        [CORRECTION_STATUS.REJECTED]: 'Accounts rejected the money back',
        [CORRECTION_STATUS.CANCELLED]: 'The money back was cancelled',
      }[correction?.status] || '';
    case SETTLEMENT.ABSORBED: return 'Given at the old price';
    case SETTLEMENT.REPRICED: return 'The order total was changed, because it was not paid yet';
    default: return 'Same amount';
  }
}

function shape(actor, order, c, extrasById) {
  const extra = c.extraCharge ? extrasById.get(idOf(c.extraCharge)) : null;
  const correction = c.correctionId ? (order.priceCorrections || []).find((x) => idOf(x._id) === idOf(c.correctionId)) : null;
  const wfLine = (order.workflow?.lines || []).find((l) => idOf(l.itemId) === idOf(c.lineId));
  const held = !c.undoneAt && !!wfLine?.customerPaymentAt && idOf(wfLine.customerPaymentExtra) === idOf(c.extraCharge);
  const side = (s) => ({ productId: idOf(s.product) || null, variantId: idOf(s.variantId) || null, name: snapshotName(s), image: s.image || '', quantity: s.quantity });
  return {
    id: idOf(c._id), lineId: idOf(c.lineId),
    from: side(c.from), to: side(c.to),
    by: c.byName || '', at: c.at,
    agreement: {
      how: c.agreement.how, howLabel: AGREEMENT_CHANNELS[c.agreement.how] || c.agreement.how, at: c.agreement.at, note: c.agreement.note || '',
      proof: seesReasons(actor) ? (c.agreement.proof || []).map((f) => ({ id: idOf(f._id), name: f.name || '', contentType: f.contentType })) : [],
    },
    money: seesMoney(actor) ? {
      old: fromPaise(c.currentPaise), new: fromPaise(c.newPaise), difference: fromPaise(c.differencePaise),
      settlement: c.settlement, extraSequence: c.extraSequence || null,
    } : null,
    moneyStatus: seesMoney(actor) ? moneyWords(c, extra, correction) : '',
    absorbReason: seesReasons(actor) ? c.absorbReason || '' : '',
    // Nothing may be bought or shipped for this line yet.
    waitingForPayment: held,
    undone: c.undoneAt ? { by: c.undoneByName || '', at: c.undoneAt, reason: c.undoReason || '' } : null,
    canSettle: held && mayChange(actor) && !extra?.bankTransferPendingAt && extra?.status !== 'paid',
  };
}

async function extrasOf(order) {
  if (!(order.productChanges || []).some((c) => c.extraCharge)) return new Map();
  return new Map((await orderExtraChargeRepository.findByOrder(order._id)).map((e) => [idOf(e._id), e]));
}
const shapeOne = async (actor, order, c) => shape(actor, order, c, await extrasOf(order));

/** Every change on the order, newest first, for anyone who may open it. */
export async function listForOrder(actor, orderId) {
  const order = await loadOrder(orderId);
  if (!mayView(actor, order)) throw fail('Order not found.', 404);
  const extras = await extrasOf(order);
  return {
    changes: (order.productChanges || []).map((c) => shape(actor, order, c, extras)).reverse(),
    // The products this person may change now (out of stock, waiting for the customer's answer).
    changeable: mayChange(actor)
      ? (workflowView(order)?.lines || []).filter((l) => l.stage === STAGE.CUSTOMER_DECISION).map((l) => {
        const item = findItem(order, l.itemId);
        return { lineId: l.itemId, name: snapshotName(item), quantity: item.quantity };
      }) : [],
    // Accounts' reminder: the uploaded GST invoice shows a product that was changed since.
    invoiceNeedsReplacing: activeChanges(order).some((c) => c.hadGstInvoice && order.gstInvoice?.uploadedAt
      && new Date(order.gstInvoice.uploadedAt) <= new Date(c.at)),
    agreementChannels: AGREEMENT_CHANNEL_VALUES.map((value) => ({ value, label: AGREEMENT_CHANNELS[value] })),
  };
}

/** The catalogue search behind "Change product": name or SKU, with today's prices. */
export async function searchProducts(actor, q) {
  if (!mayChange(actor)) throw fail(NOT_ALLOWED, 403);
  return findSalesProducts(q);
}

/** One screenshot of the customer's yes, streamed through us after the permission check. */
export async function proofFile(actor, orderId, changeId, fileId) {
  if (!seesReasons(actor)) throw fail('File not found.', 404);
  const order = await loadOrder(orderId);
  const f = (findChange(order, changeId)?.agreement?.proof || []).find((x) => idOf(x._id) === String(fileId));
  if (!f) throw fail('File not found.', 404);
  const buffer = await readPrivateAsset(f, async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`File fetch failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  });
  return { buffer, contentType: f.contentType, name: f.name || 'agreement' };
}
