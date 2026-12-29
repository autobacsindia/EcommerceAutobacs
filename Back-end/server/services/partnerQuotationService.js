/**
 * Carkart orders from the Partner app: request → quotation → order.
 *
 *   send    → the buyer's server cart becomes ONE SalesQuotation, priced here from
 *             today's trade price and quantity prices. It has no seller: leads are not
 *             handed out, sellers pick their own (owner, 2026-12-21).
 *   claim   → a GTM seller takes it. From here it is an ordinary quotation: same
 *             edits, same above-10% approval, same PDF.
 *   share   → the seller lets the buyer see this version. An edit after that hides
 *             the new version until it is shared too.
 *   accept  → the buyer accepts the version they were shown. Same code as "accept" in
 *             the team panel (salesQuotationService.acceptLoaded): prices and stock are
 *             re-checked and one B2B order is made. Payment is then asked for as today.
 *
 * Nothing the app sends is ever a price.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import salesQuotationRepository from '../repositories/salesQuotationRepository.js';
import salesRepRepository from '../repositories/salesRepRepository.js';
import userRepository from '../repositories/userRepository.js';
import accounts from '../repositories/supplierAccountRepository.js';
import { sendToUsers } from './pushService.js';
import { notifyWorkspace } from './workspacePush/index.js';
import { ensureBuyerUser } from './supplierPortal/shop/buyerUser.js';
import * as cart from './supplierPortal/shop/cart.js';
import { isId } from './supplierPortal/shop/catalogue.js';
import { fail as partnerFail, notFound } from './supplierPortal/errors.js';
import * as validate from './supplierPortal/validate.js';
import {
  acceptLoaded, cleanAddress, isUnclaimed, loadActionable, printedNumber, priceQuotation,
  quotationNumberFor, shapeQuotation, storeLines,
} from './salesQuotationService.js';
import { QUOTATION_VALID_DAYS } from '../config/quotation.js';
import { STAFF_TEAMS, canSell } from '../config/staff.js';
import { deliveryAddressProblems } from '../utils/deliveryAddress.js';
import { isBlocked } from '../utils/discountApproval.js';
import { validateGstin } from '../utils/gstin.js';
import { keysetPage } from '../utils/listQuery.js';
import { toPaise, fromPaise } from '../utils/money.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const DAY = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 20;
const model = () => salesQuotationRepository.model;
/** `$type` lets the planner use the partial index quotation_partner_key. */
const ofAccount = (accountId) => ({ 'partner.account': { $eq: accountId, $type: 'objectId' } });
const validFrom = (now) => new Date(now.getTime() + QUOTATION_VALID_DAYS * DAY);

// ── Sending an order ─────────────────────────────────────────────────────────

const ADDRESS_KEYS = ['fullName', 'phone', 'houseNumber', 'addressLine1', 'addressLine2', 'landmark', 'city', 'state', 'postalCode'];
const BILLING_KEYS = ['addressLine1', 'addressLine2', 'city', 'postalCode'];
const MOBILE = /^[6-9]\d{9}$/;
const bad = (field, message) => partnerFail(400, 'INVALID_FIELD', message, { field });

function readAddress(input, account) {
  validate.onlyKeys(input, ADDRESS_KEYS, 'shippingAddress');
  const text = (k, label, min, max) => validate.str(input[k] ?? '', label, { min, max });
  const phone = validate.phone(input.phone || account.phone);
  // The same rule the quotation form has: couriers and staff call this number.
  if (!MOBILE.test(phone)) throw bad('shippingAddress.phone', 'Enter a 10-digit mobile number for the delivery.');
  const a = {
    fullName: text('fullName', 'Name', 0, 100) || account.contactName,
    phone,
    houseNumber: text('houseNumber', 'Shop or building number', 0, 100),
    addressLine1: text('addressLine1', 'Street and area', 0, 200),
    addressLine2: text('addressLine2', 'Address line 2', 0, 200),
    landmark: text('landmark', 'Landmark', 0, 100),
    city: text('city', 'City', 2, 80),
    state: text('state', 'State', 2, 80),
    postalCode: text('postalCode', 'PIN code', 1, 10),
  };
  if (!/^\d{6}$/.test(a.postalCode)) throw bad('shippingAddress.postalCode', 'Enter a valid 6-digit PIN code.');
  const [field, message] = Object.entries(deliveryAddressProblems(a, { landmarkOptional: true }))[0] || [];
  if (field) throw bad(`shippingAddress.${field}`, message);
  return a;
}

function readBilling(input, shipping) {
  if (input == null) {
    return { addressLine1: `${shipping.houseNumber}, ${shipping.addressLine1}`, addressLine2: shipping.addressLine2, city: shipping.city, postalCode: shipping.postalCode };
  }
  validate.onlyKeys(input, BILLING_KEYS, 'billingAddress');
  const b = {
    addressLine1: validate.str(input.addressLine1 ?? '', 'Billing address', { min: 3, max: 300 }),
    addressLine2: validate.str(input.addressLine2 ?? '', 'Billing address line 2', { max: 200 }),
    city: validate.str(input.city ?? '', 'Billing city', { min: 2, max: 80 }),
    postalCode: validate.str(input.postalCode ?? '', 'Billing PIN code', { min: 1, max: 10 }),
  };
  if (!/^\d{6}$/.test(b.postalCode)) throw bad('billingAddress.postalCode', 'Enter a valid 6-digit billing PIN code.');
  return b;
}

const findByKey = (accountId, clientKey) => model().findOne({ ...ofAccount(accountId), 'partner.clientKey': clientKey }).lean();

/** Company details and the last delivery address, to fill the "send order" screen. */
export async function sendDetails(accountId) {
  const [account, last] = await Promise.all([
    accounts.findById(accountId),
    model().findOne(ofAccount(accountId)).sort({ _id: -1 }).select('shippingAddress buyer.billingAddress').lean(),
  ]);
  if (!account) throw notFound();
  const a = last?.shippingAddress;
  const b = last?.buyer?.billingAddress;
  return {
    company: { legalName: account.companyName, gstin: account.gstin || '', gstinOk: validateGstin(account.gstin).valid },
    contact: { name: account.contactName, phone: account.phone },
    lastShippingAddress: a ? Object.fromEntries(ADDRESS_KEYS.map((k) => [k, a[k] || ''])) : null,
    lastBillingAddress: b ? Object.fromEntries(BILLING_KEYS.map((k) => [k, b[k] || ''])) : null,
  };
}

/**
 * POST /shop/send. The cart on the server is what is ordered; the body only
 * says where to and carries the app's key for this tap.
 * @returns {Promise<{ quote: object, replayed: boolean }>}
 */
export async function sendOrder(accountId, body, req) {
  validate.onlyKeys(body, ['clientKey', 'shippingAddress', 'billingAddress', 'note']);
  if (typeof body.clientKey !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.clientKey)) throw bad('clientKey', 'Send a clientKey of 8 to 64 letters, digits, - or _.');
  const { clientKey } = body;

  const replay = async (q) => {
    // The first try may have stopped before the cart was emptied. A cart changed since is left alone.
    await cart.clear(accountId, { rev: q.partner.cartRev });
    return { quote: shapeForBuyer(q), replayed: true };
  };
  const earlier = await findByKey(accountId, clientKey);
  if (earlier) return replay(earlier);

  const account = await accounts.findById(accountId);
  if (!account) throw notFound();
  if (!validateGstin(account.gstin).valid) {
    throw partnerFail(409, 'GSTIN_REQUIRED', 'Your company needs a valid GST number before you can order. Add it in your profile or ask our team.');
  }
  const shippingAddress = readAddress(body.shippingAddress, account);
  const billingAddress = readBilling(body.billingAddress, shippingAddress);
  const note = validate.str(body.note ?? '', 'Note', { max: 1000 });

  const current = await cart.load(accountId);
  if (!current.items.length) {
    // The same tap may have just finished on another connection and emptied the cart.
    const done = await findByKey(accountId, clientKey);
    if (done) return replay(done);
    throw partnerFail(409, 'CART_EMPTY', 'Your cart is empty.');
  }
  const lines = await cart.priceCart(current);
  const problems = lines.filter((l) => l.state !== 'ok').map(({ productId, variantId, name, model: m, state }) => ({ productId, variantId, name, model: m, state }));
  if (problems.length) throw partnerFail(409, 'CART_PROBLEMS', 'Some products in your cart cannot be ordered right now. Remove them and send again.', { lines: problems });

  let priced;
  try {
    priced = await priceQuotation(null, {
      buyer: { type: 'enterprise', legalName: account.companyName, gstin: account.gstin, billingAddress },
      items: lines.map((l) => ({ product: l.productId, variantId: l.variantId, quantity: l.quantity, offerPrice: fromPaise(l.unitPricePaise) })),
    });
  } catch (err) {
    // The catalogue moved between reading the cart and pricing it.
    if (err instanceof AppError && err.statusCode < 500) throw partnerFail(409, 'CART_CHANGED', 'Prices or stock changed just now. Check your cart and send again.');
    throw err;
  }

  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  const customer = { name: account.contactName, email: account.emailVerifiedAt ? account.email.toLowerCase() : '', phone: shippingAddress.phone, alternatePhone: '' };
  let created;
  try {
    created = await salesQuotationRepository.create({
      _id,
      number: quotationNumberFor(_id),
      version: 1,
      status: 'open',
      customer,
      shippingAddress: cleanAddress(shippingAddress, customer),
      items: storeLines(priced.lines),
      subtotal: priced.subtotal,
      totalAmount: priced.totalAmount,
      buyer: priced.buyer,
      notes: note,
      salesUser: null,
      validUntil: validFrom(now),
      partner: { account: account._id, clientKey, companyName: account.companyName, note, cartRev: current.rev, requestedAt: now },
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const winner = await findByKey(accountId, clientKey);
    if (!winner) throw err;
    return replay(winner);
  }
  await cart.clear(accountId, { rev: current.rev });
  auditLogger.logAction(req, 'CREATE', 'SalesQuotation', _id, { via: 'partner_app', partnerAccount: idOf(account._id), totalAmount: priced.totalAmount, lines: priced.lines.length });
  tellSellers(created);
  return { quote: shapeForBuyer(created.toObject()), replayed: false };
}

/** A pop-up for every seller. Best effort: the request is on their list either way. */
async function tellSellers(q) {
  try {
    const sellers = (await userRepository.findActiveStaff(STAFF_TEAMS.SALES)).filter(canSell);
    const products = `${q.items.length} product${q.items.length === 1 ? '' : 's'}`;
    // The phone line shows on a lock screen: no buyer, no amount. Never throws.
    void notifyWorkspace(sellers.map((u) => ({
      user: u._id, key: `carkart:${idOf(q._id)}:new`, kind: 'carkart_request', ref: q._id,
      text: `${products}. Open it to take the request.`,
    })));
    await sendToUsers(sellers.map((u) => ({ userId: idOf(u), url: `/team/sales/quotations/${idOf(q._id)}` })), {
      title: 'New Carkart order request',
      body: `${q.partner.companyName}: ${products}, ₹${q.totalAmount.toLocaleString('en-IN')}`,
      tag: `carkart-${idOf(q._id)}`,
    });
  } catch (err) {
    console.error('[Carkart] push to sellers failed (ignored):', err.message);
  }
}

async function tellSeller(q, title, body) {
  if (!q.salesUser) return;
  await sendToUsers([{ userId: idOf(q.salesUser), url: `/team/sales/quotations/${idOf(q._id)}` }], { title, body, tag: `carkart-${idOf(q._id)}` });
}

// ── Sellers ──────────────────────────────────────────────────────────────────

/** Take a request nobody has. Two sellers at once: one gets it, the other is told who did. */
export async function claimQuotation(actor, id, req) {
  if (!canSell(actor)) throw fail('Only GTM sellers can take a request.', 403);
  if (!mongoose.isValidObjectId(id)) throw fail('Quotation not found.', 404);
  const rep = await salesRepRepository.findOrCreateForUser(actor);
  const taken = await model().findOneAndUpdate(
    { _id: id, status: 'open', 'partner.account': { $type: 'objectId' }, salesUser: null },
    { $set: { salesUser: actor._id, salesRep: rep._id } },
    { new: true },
  ).populate('salesUser', 'name').lean();
  if (taken) {
    auditLogger.logAction(req, 'UPDATE', 'SalesQuotation', taken._id, { change: 'carkart_claimed' });
    return shapeQuotation(taken);
  }
  const q = await model().findById(id).populate('salesUser', 'name').lean();
  if (!q?.partner?.account) throw fail('Quotation not found.', 404);
  if (idOf(q.salesUser) === idOf(actor._id)) return shapeQuotation(q); // a second tap
  throw fail(isUnclaimed(q) ? `This request is already ${q.status}.` : `${q.salesUser?.name || 'Someone else'} has already taken this request.`, 409);
}

/** Let the buyer see, and accept, the current version. Sharing it again changes nothing. */
export async function shareQuotation(actor, id, req) {
  const q = await loadActionable(actor, id);
  if (!q.partner?.account) throw fail('Only a Carkart quotation is shared in the app. Send the PDF instead.', 409);
  if (q.partner.sharedVersion === q.version) return shapeQuotation(q);
  if (isBlocked(q)) throw fail('This quotation needs a discount approval before it can be shared. Use "Request approval".', 409);
  const now = new Date();
  if (new Date(q.validUntil) < now) throw fail('This quotation has expired. Edit it to re-check prices and stock, then share it.', 409);
  const shared = await model().findOneAndUpdate(
    { _id: q._id, status: 'open', version: q.version },
    {
      $set: {
        'partner.sharedVersion': q.version, 'partner.sharedAt': now, 'partner.sharedBy': actor._id, 'partner.sharedByName': actor.name || '',
        // The buyer gets the full validity from the day they are shown it.
        validUntil: validFrom(now),
      },
      $unset: { expiredAt: '' },
    },
    { new: true },
  ).populate('salesUser', 'name').lean();
  if (!shared) throw fail('Someone else changed this quotation just now — reload it and try again.', 409);
  auditLogger.logAction(req, 'UPDATE', 'SalesQuotation', q._id, { change: 'shared_with_partner', version: q.version, totalAmount: q.totalAmount });
  return shapeQuotation(shared);
}

// ── The buyer's side ─────────────────────────────────────────────────────────

/**
 * Where a quote stands for the buyer:
 *   requested → sent, sales has not answered yet (lines as they were sent)
 *   ready     → sales shared it: it can be accepted
 *   updating  → sales is changing it; the last shared version is shown, not acceptable
 *   expired | accepted | cancelled
 */
function stateOf(q, now) {
  if (q.status !== 'open') return q.status;
  if (q.partner.sharedVersion == null) return 'requested';
  if (q.partner.sharedVersion !== q.version) return 'updating';
  return new Date(q.validUntil) < now ? 'expired' : 'ready';
}

/** The version the buyer may see: the shared one, or the one they sent. Never an unshared edit. */
function visibleVersion(q) {
  const v = q.partner.sharedVersion ?? 1;
  if (v === q.version || q.status === 'accepted') return { version: q.version, items: q.items, totalAmount: q.totalAmount };
  return (q.revisions || []).find((r) => r.version === v) || { version: v, items: [], totalAmount: 0 };
}

export function shapeForBuyer(q, now = new Date()) {
  const state = stateOf(q, now);
  const seen = visibleVersion(q);
  return {
    id: idOf(q._id),
    number: printedNumber({ number: q.number, version: seen.version }),
    version: seen.version,
    state,
    canAccept: state === 'ready',
    lines: seen.items.map((l) => ({
      productId: l.product ? idOf(l.product) : null,
      variantId: l.variantId ? idOf(l.variantId) : null,
      name: l.name,
      model: l.variantLabel || null,
      image: l.image || null,
      quantity: l.quantity,
      unitPricePaise: toPaise(l.price),
      linePaise: toPaise(l.price) * l.quantity,
    })),
    totalPaise: toPaise(seen.totalAmount),
    // Prices sent with a request are today's trade prices; sales confirms them.
    isEstimate: state === 'requested',
    note: q.partner.note || '',
    shippingAddress: Object.fromEntries(ADDRESS_KEYS.map((k) => [k, q.shippingAddress?.[k] || ''])),
    requestedAt: q.partner.requestedAt,
    sharedAt: q.partner.sharedAt || null,
    validUntil: state === 'ready' || state === 'expired' ? q.validUntil : null,
    orderId: q.order ? idOf(q.order) : null,
  };
}

const BUYER_SORT = { recent: { field: '_id', dir: -1, type: 'objectId', unique: true } };

export async function listForBuyer(accountId, { cursor } = {}) {
  const { items, nextCursor } = await keysetPage({
    query: ofAccount(accountId),
    sorts: BUYER_SORT,
    sortName: 'recent',
    cursor: typeof cursor === 'string' ? cursor : undefined,
    pageSize: PAGE_SIZE,
    find: (query, { sort, limit }) => model().find(query).sort(sort).limit(limit).lean(),
  });
  return {
    quotes: items.map((q) => {
      const { id, number, version, state, canAccept, lines, totalPaise, isEstimate, requestedAt, validUntil, orderId } = shapeForBuyer(q);
      return { id, number, version, state, canAccept, lineCount: lines.length, firstLine: lines[0]?.name || '', totalPaise, isEstimate, requestedAt, validUntil, orderId };
    }),
    nextCursor,
  };
}

/** Theirs or nothing: another buyer's quote is the same 404 as a missing one. */
async function loadForBuyer(accountId, id) {
  const q = isId(id) ? await model().findOne({ _id: id, 'partner.account': accountId }).lean() : null;
  if (!q) throw notFound();
  return q;
}
export const getForBuyer = async (accountId, id) => shapeForBuyer(await loadForBuyer(accountId, id));

const accepted = (q, replayed) => ({ quote: shapeForBuyer(q), orderId: idOf(q.order), replayed });

/**
 * POST /shop/quotes/:id/accept { version }. `version` is the one on the buyer's
 * screen: if sales changed it meanwhile, nothing is accepted.
 */
export async function acceptForBuyer(accountId, id, body, req) {
  validate.onlyKeys(body, ['version']);
  const version = validate.int(body.version, 'version', { min: 1, max: 100000 });
  const q = await loadForBuyer(accountId, id);
  const state = stateOf(q, new Date());
  const inProgress = () => partnerFail(409, 'ACCEPT_IN_PROGRESS', 'Your order is being made. Check again in a moment.');
  if (state === 'accepted') {
    if (q.version !== version) throw partnerFail(409, 'QUOTE_CHANGED', 'This quote was changed. Open it again to see the new one.');
    if (!q.order) throw inProgress();
    return accepted(q, true);
  }
  if (state === 'cancelled') throw partnerFail(409, 'QUOTE_CANCELLED', 'This quote was cancelled.');
  if (state === 'requested') throw partnerFail(409, 'QUOTE_NOT_READY', 'Our sales team has not sent the final quote yet.');
  if (state === 'updating' || q.version !== version) throw partnerFail(409, 'QUOTE_CHANGED', 'This quote was changed. Open it again to see the new one.');
  if (state === 'expired') throw partnerFail(409, 'QUOTE_EXPIRED', 'This quote has expired. Our sales team can send you a new one.');

  const { userId } = await ensureBuyerUser(accountId);
  try {
    await acceptLoaded({ _id: new mongoose.Types.ObjectId(userId), name: q.partner.companyName }, q, req, { where: 'in the Partner app' });
  } catch (err) {
    if (!(err instanceof AppError) || err.statusCode >= 500) throw err;
    // Two taps at once: the other one has it.
    const latest = await loadForBuyer(accountId, id);
    if (latest.status === 'accepted' && latest.version === version) {
      if (latest.order) return accepted(latest, true);
      throw inProgress();
    }
    // Prices or stock moved. The seller's message says how to fix it; the buyer's does not need to.
    console.warn(`[Carkart] ${printedNumber(q)} could not be accepted: ${err.message}`);
    tellSeller(q, `Quote needs an update: ${printedNumber(q)}`, `${q.partner.companyName} tried to accept. ${err.message}`);
    throw partnerFail(409, 'QUOTE_NEEDS_UPDATE', 'A price or stock changed since this quote. Our sales team has been told and will send you a new one.');
  }
  const done = await loadForBuyer(accountId, id);
  tellSeller(q, `Carkart quote accepted: ${printedNumber(q)}`, `${q.partner.companyName} accepted ₹${q.totalAmount.toLocaleString('en-IN')}. Ask for the payment now.`);
  return accepted(done, false);
}

/** Quotes shared since `since`, for the Updates feed (supplierPortal/notifications.js). */
export const sharedSince = (accountId, since, limit) => model()
  .find({ ...ofAccount(accountId), 'partner.sharedAt': { $gte: since } })
  .sort({ 'partner.sharedAt': -1 }).limit(limit).select('number status version totalAmount partner').lean();

