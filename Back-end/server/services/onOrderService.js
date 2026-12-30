/**
 * On-order bookings: GTM sells an item that is coming later (owner, 2026-12-30).
 *
 *   1. The seller makes a normal quotation (a custom item is fine) and sends it as on-order,
 *      with the date we expect the item.
 *   2. Procurement approves, then Accounts (cash flow). Each decision is recorded with who,
 *      when and why, and covers this version of the quotation only.
 *   3. The customer gets a private link: the price, the 50/50 rule and the Pre-Order Terms.
 *      They give the vehicle, tick the box and pay 50%.
 *   4. The VERIFIED webhook confirms the booking (razorpayService.processPaymentPart). From
 *      there it is an ordinary pre-order: balance, dispatch block, refunds.
 *
 * Nothing is charged before both approvals, so a rejection never needs a refund. There is no
 * order, and so nothing for Procurement to buy, until the customer accepts.
 */
import crypto from 'crypto';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import salesQuotationRepository from '../repositories/salesQuotationRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import orderStatusService from './orderStatusService.js';
import razorpayService from './razorpayService.js';
import { sendToUsers } from './pushService.js';
import { createOfflineOrderRecord } from './offlineOrderService.js';
import { approvalForOrder, loadActionable, printedNumber, shapeQuotation } from './salesQuotationService.js';
import { isPreOrderOpen } from './preOrderService.js';
import { cancelByCustomer } from './preOrderRefundService.js';
import { cleanNote } from './preOrderStaffService.js';
import { CURRENT_PREORDER_TERMS_VERSION } from '../config/legalDocuments.js';
import { PRE_ORDER } from '../config/preOrder.js';
import { QUOTATION_VALID_DAYS } from '../config/quotation.js';
import { STAFF_TEAMS } from '../config/staff.js';
import { customerLink, customerPage, shapeOnOrder, stepsFor } from '../utils/onOrder.js';
import { bookingIdFor, cleanVehicle, customerPreOrder, isLongDated, refundByExpected, splitPrice } from '../utils/preOrder.js';
import { isBlocked } from '../utils/discountApproval.js';
import { firstAddressProblem } from '../utils/deliveryAddress.js';
import { pendingCheckFor } from '../utils/salesType.js';
import { phoneOnlyEmailFor, publicEmail } from '../utils/customerContact.js';
import { toPaise } from '../utils/money.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const Quotation = () => salesQuotationRepository.model;
const PAGE_SIZE = 25;
const LINK_CLAIM_MS = 60 * 1000;
const LATE_PAYMENT_MS = 60 * 60 * 1000;

async function assertOpen() {
  if (!(await isPreOrderOpen())) throw fail('Pre-orders are not switched on yet.', 409);
}

/** 'YYYY-MM-DD', from today on. More than 120 days away is fine: that date is then the refund date. */
function cleanExpectedBy(value, now) {
  const day = String(value ?? '').trim();
  const at = new Date(`${day}T18:29:59.000Z`); // the end of that day in India
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) {
    throw fail('Choose the date you expect the item.');
  }
  if (at < now) throw fail('The expected date cannot be in the past.');
  if (at.getTime() > now.getTime() + PRE_ORDER.MAX_EXPECTED_DAYS * PRE_ORDER.DAY_MS) {
    throw fail('That date is more than two years away. Please check the year.');
  }
  return at;
}

/** Tell the people who act next. Best effort: the Approvals page is the real list. */
async function tell(filter, url, title, body, tag) {
  try {
    const people = await userRepository.model.find(filter).select('_id role').lean();
    if (people.length) await sendToUsers(people.map((u) => ({ userId: idOf(u), url: url(u) })), { title, body, tag });
  } catch (err) {
    console.error('[OnOrder] push failed (ignored):', err.message);
  }
}
const askStep = (q) => {
  const at = q.onOrder.status;
  const team = at === 'procurement'
    ? { 'staff.team': STAFF_TEAMS.PROCUREMENT, 'staff.isHead': true }
    : { 'staff.team': STAFF_TEAMS.ACCOUNTS };
  return tell(
    { $or: [{ role: 'admin' }, { role: 'staff', 'staff.active': true, ...team }] },
    (u) => (u.role === 'admin' ? '/admin/pre-orders?view=approve' : '/team/pre-orders?view=approve'),
    `On-order booking to approve: ${printedNumber(q)}`,
    `${q.onOrder.sentByName || 'GTM'}: ${q.items[0].name}`,
    `on-order-${idOf(q)}`,
  );
};
const tellSeller = (q, text) => tell(
  { _id: { $in: [q.salesUser, q.onOrder.sentBy].map(idOf) } },
  () => `/team/sales/quotations/${idOf(q)}`, `On-order ${printedNumber(q)}`, text, `on-order-${idOf(q)}`,
);

/** The seller sends an open quotation for approval. Sending it twice changes nothing. */
export async function sendOnOrder(actor, id, input = {}, req) {
  await assertOpen();
  const q = await loadActionable(actor, id);
  if (q.onOrder && q.onOrder.status !== 'rejected') return shapeQuotation(q);
  const now = new Date();
  if (new Date(q.validUntil) < now) throw fail('This quotation has expired. Edit it first, then send it as on-order.', 409);
  if (q.partner?.account) throw fail('A Carkart request cannot be sent as on-order.', 409);
  if (q.items.length !== 1 || q.items[0].quantity !== 1) {
    throw fail('An on-order booking is for one item, quantity 1. Make a separate quotation for each.');
  }
  if (isBlocked(q)) throw fail('Get the discount approved first, then send it as on-order.', 409);
  const problem = firstAddressProblem(q.shippingAddress, { landmarkOptional: true });
  if (problem) throw fail(`Delivery address: ${problem}`);
  const onOrder = {
    status: 'procurement', version: q.version,
    expectedBy: cleanExpectedBy(input.expectedBy, now),
    note: cleanNote(input.note, { required: false }),
    sentAt: now, sentBy: actor._id, sentByName: actor.name || '',
  };
  const saved = await Quotation().findOneAndUpdate(
    { _id: q._id, status: 'open', version: q.version, $or: [{ onOrder: null }, { 'onOrder.status': 'rejected' }] },
    { $set: { onOrder } }, { new: true },
  ).populate('salesUser', 'name').lean();
  if (!saved) {
    const latest = await Quotation().findById(q._id).populate('salesUser', 'name').lean();
    if (latest?.version === q.version && latest.onOrder && latest.onOrder.status !== 'rejected') return shapeQuotation(latest);
    throw fail('This quotation was changed just now. Reload it and try again.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'SalesQuotation', q._id, {
    change: 'on_order_sent', version: q.version, totalAmount: q.totalAmount, expectedBy: onOrder.expectedBy,
  });
  await askStep(saved);
  return shapeQuotation(saved);
}

/** What an approver sees: enough to decide, without opening GTM's quotations to them. */
function shapeForApprover(q, actor) {
  const { link: _link, ...onOrder } = shapeOnOrder(q);
  const [item] = q.items;
  return {
    id: idOf(q), number: printedNumber(q), version: q.version,
    item: item.name, model: item.variantLabel || null, custom: !!item.custom,
    customer: q.customer.name, seller: q.salesUser?.name || '',
    ...splitPrice(q.totalAmount), listPrice: item.listPrice ?? null, quoteNotes: q.notes || '',
    onOrder,
    canDecide: whyCannotDecide(actor, q) === null,
    cannotDecideWhy: whyCannotDecide(actor, q),
  };
}

function whyCannotDecide(actor, q) {
  const at = q.onOrder.status;
  if (!stepsFor(actor).includes(at)) {
    return at === 'procurement' ? 'Waiting for the Procurement head.' : 'Waiting for Accounts.';
  }
  const me = idOf(actor);
  if ([q.salesUser, q.onOrder.sentBy].map(idOf).includes(me)) return 'You sent this booking, so someone else must approve it.';
  if (at === 'accounts' && idOf(q.onOrder.procurement?.by) === me) return 'You approved it for Procurement, so someone else must approve it for Accounts.';
  return null;
}

/** Bookings waiting for the viewer's step, oldest first. */
export async function listOnOrderApprovals(actor, { cursor } = {}) {
  const steps = stepsFor(actor);
  if (!steps.length) throw fail('Only the Procurement head, Accounts or the admin approve on-order bookings.', 403);
  const rows = await Quotation().find({
    status: 'open', 'onOrder.status': { $in: steps },
    ...(mongoose.isValidObjectId(cursor) && { _id: { $gt: cursor } }),
  }).sort({ _id: 1 }).limit(PAGE_SIZE + 1).populate('salesUser', 'name').lean();
  const page = rows.slice(0, PAGE_SIZE);
  return {
    bookings: page.map((q) => shapeForApprover(q, actor)),
    nextCursor: rows.length > PAGE_SIZE ? idOf(page.at(-1)) : null,
  };
}

/**
 * Approve or reject the step it is on. `step` and `version` say what the approver was looking
 * at, so a click on a page that is out of date decides nothing. The same click twice is one decision.
 */
export async function decideOnOrder(actor, id, input = {}, req) {
  const decision = { approve: 'approved', reject: 'rejected' }[input.decision];
  if (!decision) throw fail('Choose approve or reject.');
  const note = cleanNote(input.note, { required: decision === 'rejected' });
  if (!stepsFor(actor).length) throw fail('Only the Procurement head, Accounts or the admin approve on-order bookings.', 403);
  const q = mongoose.isValidObjectId(id) ? await Quotation().findById(id).populate('salesUser', 'name').lean() : null;
  if (!q?.onOrder) throw fail('This booking is not waiting for approval any more.', 404);
  const { step } = input;
  if (!stepsFor(actor).includes(step)) throw fail('This approval belongs to another team.', 403);
  const before = q.onOrder[step];
  if (Number(input.version) === q.version && before?.decision === decision && idOf(before.by) === idOf(actor)) return shapeForApprover(q, actor);
  if (q.status !== 'open' || q.onOrder.status !== step || Number(input.version) !== q.version) {
    throw fail('This booking changed since you opened it. Reload the page and look again.', 409);
  }
  const why = whyCannotDecide(actor, q);
  if (why) throw fail(why, 403);

  const now = new Date();
  const next = decision === 'rejected' ? 'rejected' : step === 'procurement' ? 'accounts' : 'approved';
  const saved = await Quotation().findOneAndUpdate(
    { _id: q._id, status: 'open', version: q.version, 'onOrder.status': step },
    {
      $set: {
        'onOrder.status': next,
        [`onOrder.${step}`]: { decision, by: actor._id, byName: actor.name || '', at: now, note },
        // The customer's days to accept start now, not while we were deciding.
        ...(next === 'approved' && {
          'onOrder.token': crypto.randomBytes(24).toString('hex'),
          validUntil: new Date(now.getTime() + QUOTATION_VALID_DAYS * PRE_ORDER.DAY_MS),
        }),
      },
      ...(next === 'approved' && { $unset: { expiredAt: '' } }),
    },
    { new: true },
  ).populate('salesUser', 'name').lean();
  if (!saved) throw fail('Someone else decided this booking just now. Reload the page.', 409);
  auditLogger.logAction(req, 'UPDATE', 'SalesQuotation', q._id, {
    change: `on_order_${step}_${decision}`, version: q.version, totalAmount: q.totalAmount, note,
  });
  if (next === 'accounts') await askStep(saved);
  else await tellSeller(saved, next === 'approved' ? 'Approved. Send the customer their link.' : `Rejected by ${actor.name || step}: ${note}`);
  return shapeForApprover(saved, actor);
}

// ── The customer's link ────────────────────────────────────────────────────────

const GONE = 'This link is no longer valid. Please ask our sales team for a new one.';

async function loadByKey(key) {
  const [id, token, extra] = String(key ?? '').split('-');
  if (!mongoose.isValidObjectId(id) || !/^[a-f\d]{48}$/.test(token || '') || extra !== undefined) throw fail(GONE, 404);
  const q = await Quotation().findById(id).lean();
  const real = q?.onOrder?.token;
  if (!real || !crypto.timingSafeEqual(Buffer.from(real), Buffer.from(token)) || q.status === 'cancelled') throw fail(GONE, 404);
  return q;
}

const liveLink = (order, now) => (order.paymentParts || []).find((p) => p.status === 'pending' && p.expiresAt > now);
const loadOrder = (q) => (q.order ? orderRepository.model.findById(q.order) : null);

function shapeForCustomer(q, order, now = new Date()) {
  const [item] = q.items;
  const preOrder = order ? customerPreOrder(order, now) : null;
  return {
    item: item.name, model: item.variantLabel || null, image: item.image || null,
    ...splitPrice(q.totalAmount),
    tokenPercent: PRE_ORDER.TOKEN_PERCENT,
    termsVersion: CURRENT_PREORDER_TERMS_VERSION,
    expectedBy: q.onOrder.expectedBy,
    // The refund date is that date itself when it is more than 120 days away; else day 120.
    refundByExpected: order ? isLongDated(order.preOrder) : refundByExpected(q.onOrder.expectedBy, now),
    acceptBy: q.validUntil,
    customer: { name: q.customer.name, business: q.buyer?.type === 'enterprise' ? q.buyer.legalName : null },
    address: q.shippingAddress,
    // Unpaid with no live link: the same button opens a new one while the offer is open.
    expired: new Date(q.validUntil) < now && (!order || (!order.preOrder.confirmedAt && !liveLink(order, now))),
    preOrder,
  };
}

/** What the customer's page shows, before and after they book. */
export async function getForCustomer(key) {
  const q = await loadByKey(key);
  const order = await loadOrder(q);
  // Somebody who has booked always sees their booking, whatever the switch says.
  if (!order) await assertOpen();
  return shapeForCustomer(q, order);
}

/** Open the 50% link, or return the one that is still payable. */
async function openTokenLink(order, q) {
  const now = new Date();
  const live = liveLink(order, now);
  if (live) return live.linkUrl;
  if (new Date(q.validUntil) < now) throw fail('This offer has ended. Please ask our sales team to renew it.', 409);
  const claimed = await orderRepository.model.findOneAndUpdate(
    {
      _id: order._id, status: 'awaiting_payment', 'preOrder.confirmedAt': null,
      paymentParts: { $not: { $elemMatch: { status: 'pending', expiresAt: { $gt: now } } } },
      $or: [{ 'preOrder.linkClaimedAt': null }, { 'preOrder.linkClaimedAt': { $lt: new Date(now - LINK_CLAIM_MS) } }],
    },
    { $set: { 'preOrder.linkClaimedAt': now } }, { new: true },
  );
  if (!claimed) throw fail('Your payment page is being opened. Please try again in a minute.', 409);
  const release = () => orderRepository.model.updateOne({ _id: order._id }, { $unset: { 'preOrder.linkClaimedAt': '' } });

  const { token, bookingId, tokenPercent } = claimed.preOrder;
  let link;
  try {
    link = await razorpayService.createPaymentLink(claimed, {
      name: claimed.shippingAddress.fullName, email: publicEmail(q.customer.email) || undefined, phone: q.customer.phone,
    }, {
      part: { amount: token, ref: (claimed.paymentParts || []).length + 1, index: 1, of: 2, label: `pre-order ${bookingId}, ${tokenPercent}% token` },
      ttlSeconds: PRE_ORDER.TOKEN_LINK_TTL_MS / 1000,
      notify: false, // the customer is on the page and goes straight to it
      callbackUrl: customerLink(q),
    });
  } catch (err) {
    await release();
    console.error(`[OnOrder] token link failed for ${order._id}:`, err.message);
    if (/maximum amount/i.test(err.message || '')) throw fail('This amount is more than we can take in one online payment. Please contact our sales team.', 422);
    throw fail('We could not open the payment page. Nothing was charged. Please try again.', 502);
  }
  try {
    await orderRepository.model.updateOne({ _id: order._id }, {
      $push: { paymentParts: { amount: token, linkId: link.id, linkUrl: link.shortUrl, expiresAt: new Date(now.getTime() + PRE_ORDER.TOKEN_LINK_TTL_MS), createdBy: claimed.user, createdAt: now } },
      $unset: { 'preOrder.linkClaimedAt': '' },
    });
  } catch (err) {
    // A link we could not record must not stay payable.
    await razorpayService.cancelPaymentLink(link.id).catch(() => {});
    await release().catch(() => {});
    throw err;
  }
  return link.shortUrl;
}

async function createOrder(q, { vehicle, ipHash, now }) {
  const money = splitPrice(q.totalAmount);
  const approvals = ['procurement', 'accounts'].map((step) => {
    const { by, byName, at, note } = q.onOrder[step];
    return { step, by, byName, at, note };
  });
  const { order } = await createOfflineOrderRecord({
    body: q.buyer?.type ? { buyer: q.buyer } : {},
    buyerTypeCheck: pendingCheckFor(q),
    email: q.customer.email || phoneOnlyEmailFor(q.customer.phone),
    phone: q.customer.phone,
    alternatePhone: q.customer.alternatePhone || '',
    name: q.customer.name,
    lineItems: q.items.map(({ _id, ...line }) => line),
    shippingAddress: q.shippingAddress,
    landmarkOptional: true,
    discount: q.discount?.amount || 0,
    salesDiscount: q.discount?.percent ? q.discount : null,
    discountApproval: approvalForOrder(q),
    paymentMode: 'later',
    salesRepId: q.salesRep,
    salesUserId: idOf(q.salesUser),
    actorId: idOf(q.salesUser),
    notes: q.notes || undefined,
    defaultNote: `On-order booking from quotation ${printedNumber(q)}, accepted by the customer on their link`,
    whatsappOptIn: q.customer.whatsappOptIn,
    preOrder: {
      orderId: q.order, acceptedAt: now, ipHash,
      details: {
        bookingId: bookingIdFor(q.order), termsVersion: CURRENT_PREORDER_TERMS_VERSION, acceptedAt: now,
        ...(ipHash && { ipHash }), vehicle,
        lockedPrice: money.price, token: money.token, tokenPercent: PRE_ORDER.TOKEN_PERCENT,
        quotation: q._id, page: customerPage(q), expectedBy: q.onOrder.expectedBy, refundByExpected: refundByExpected(q.onOrder.expectedBy, now), approvals,
      },
    },
  });
  return order;
}

/**
 * The customer accepts and goes to pay. The order's id is fixed when the quotation is
 * claimed, so two clicks, a retry or a crash half way can only ever make that one order.
 * @param {object} body  vehicle, acceptPreOrderTerms, termsVersion, shownPrice (compared, never used)
 */
export async function acceptByCustomer(key, body = {}, { ipHash, req } = {}) {
  let q = await loadByKey(key);
  let order = await loadOrder(q);
  if (!order) {
    let mine = false; // did THIS request claim the quotation?
    await assertOpen();
    if (body.acceptPreOrderTerms !== true) throw fail('Please read and accept the Pre-Order Terms to book.');
    if (body.termsVersion !== CURRENT_PREORDER_TERMS_VERSION) {
      throw fail('The Pre-Order Terms have been updated. Please reload the page and read them again before booking.', 409);
    }
    if (toPaise(body.shownPrice) !== toPaise(q.totalAmount)) throw fail('The price on this page is out of date. Please reload it.', 409);
    const now = new Date();
    if (new Date(q.validUntil) < now) throw fail('This offer has ended. Please ask our sales team to renew it.', 409);
    const vehicle = cleanVehicle(body.vehicle, now);

    if (q.status === 'open') {
      const claimed = await Quotation().findOneAndUpdate(
        { _id: q._id, status: 'open', version: q.version, 'onOrder.status': 'approved', 'onOrder.token': q.onOrder.token },
        { $set: { status: 'accepted', acceptedAt: now, order: new mongoose.Types.ObjectId() } }, { new: true },
      ).lean();
      mine = !!claimed;
      q = claimed || await loadByKey(key);
      order = claimed ? null : await loadOrder(q);
    }
    if (!order) {
      if (q.status !== 'accepted' || !q.order) throw fail('This offer was changed just now. Please reload the page.', 409);
      try {
        order = await createOrder(q, { vehicle, ipHash, now });
      } catch (err) {
        order = await loadOrder(q); // the other click made it
        if (!order && !mine) throw fail('Your booking is still being made. Please try again in a minute.', 409);
        if (!order) {
          await Quotation().updateOne({ _id: q._id, order: q.order, status: 'accepted' }, { $set: { status: 'open', order: null, acceptedAt: null } });
          throw err;
        }
      }
      auditLogger.logAction(req, 'UPDATE', 'SalesQuotation', q._id, { change: 'on_order_accepted', order: idOf(order), totalAmount: q.totalAmount });
    }
  }
  if (order.status !== 'awaiting_payment' || order.preOrder.confirmedAt) return { payUrl: null, booking: shapeForCustomer(q, order) };
  const payUrl = await openTokenLink(order, q);
  return { payUrl, booking: shapeForCustomer(q, await loadOrder(q)) };
}

/**
 * Bookings the customer never paid for: once the offer and every payment link have ended,
 * close the unpaid order and mark the quotation as ended, so the seller can edit it and offer
 * it again. No money was taken. Run hourly; safe to repeat.
 */
export async function closeUnpaidOnOrders({ now = new Date(), limit = 100 } = {}) {
  const settled = new Date(now.getTime() - LATE_PAYMENT_MS); // a last-minute payment reaches us first
  const unpaid = {
    status: 'awaiting_payment',
    'preOrder.confirmedAt': null,
    paymentParts: { $not: { $elemMatch: { $or: [{ status: 'paid' }, { status: 'pending', expiresAt: { $gt: settled } }] } } },
  };
  const orders = await orderRepository.model.find({ ...unpaid, 'preOrder.quotation': { $type: 'objectId' } })
    .sort({ _id: 1 }).limit(limit).select('preOrder.quotation').lean();
  let closed = 0;
  for (const { _id, preOrder } of orders) {
    try {
      const done = await salesQuotationRepository.inTransaction(async (session) => {
        const q = await Quotation().findOneAndUpdate(
          { _id: preOrder.quotation, status: 'accepted', order: _id, validUntil: { $lt: settled } },
          // An ended quotation is stored as 'open' with expiredAt (salesQuotationService expireStaleQuotations).
          { $set: { status: 'open', expiredAt: now, order: null, acceptedAt: null } }, { new: true, session },
        ).lean();
        if (!q) return null;
        if (!(await orderRepository.model.findOne({ ...unpaid, _id }).session(session).select('_id').lean())) throw fail('It was paid just now.', 409);
        const result = await orderStatusService.updateOrderStatus(String(_id), 'cancelled', {
          userId: null, isAdmin: true, cancelledBy: 'system', reason: 'payment_failed',
          notes: 'On-order booking not paid before the offer ended', suppressStatusEmail: true, session, deferSpinVoid: true,
        });
        if (!result?.success) throw new Error(result?.message || 'could not close the order');
        return q;
      });
      if (!done) continue;
      closed += 1;
      await tellSeller(done, 'The customer did not pay in time, so the booking has closed. Edit the quotation to offer it again.');
    } catch (err) {
      console.error(`[OnOrder] could not close unpaid booking ${_id}:`, err.message);
    }
  }
  return closed;
}

/** The customer's own cancel, for people who booked by link and have no password. */
export async function cancelByKey(key, body, req) {
  const order = await loadOrder(await loadByKey(key));
  if (!order) throw fail('Booking not found.', 404);
  return cancelByCustomer({ _id: order.user }, idOf(order), body, req);
}

export default { sendOnOrder, listOnOrderApprovals, decideOnOrder, getForCustomer, acceptByCustomer, cancelByKey, closeUnpaidOnOrders };
