/**
 * Sales-panel orders — a customer who calls or WhatsApps the sales team.
 *
 * The sales member enters the customer, picks products and gives an offer price;
 * the server prices every line from the catalogue (pricingService, the same
 * authority as website checkout), checks each offer is between ₹1 and that
 * price, then creates the order through the shared offline-order path and sends
 * a Razorpay payment link tied to the order. Payment is confirmed only by the
 * verified `payment_link.paid` webhook — nobody in the panel can mark it paid.
 *
 * Who sees what (enforced here, not in the UI):
 *   - GTM lead      → creates orders; sees, re-links and cancels their OWN
 *   - GTM head      → the same, for every sales-panel order
 *   - customer support → none of this (config/staff.js canSell; executives = leads for now)
 *   - accounts / procurement (any member) → read-only list of PAID sales orders
 */

import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import { isPreOrder } from '../utils/preOrder.js';
import auditLogger from './auditLogger.js';
import razorpayService from './razorpayService.js';
import orderStatusService from './orderStatusService.js';
import pricingService from './pricingService.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import salesQuotationRepository, { byOrderFilter } from '../repositories/salesQuotationRepository.js';
import salesRepRepository from '../repositories/salesRepRepository.js';
import { createOfflineOrderRecord, PAYMENT_LINK_TTL_MS } from './offlineOrderService.js';
import SearchService from './searchService.js';
import productRepository from '../repositories/productRepository.js';
import { effectivePrice } from '../utils/productPrice.js';
import { isPurchasable } from '../utils/stockStatus.js';
import { STAFF_TEAMS, canSell } from '../config/staff.js';
import { buildHold, shapeHold, heldFilter } from '../utils/salesHold.js';
import { workflowView } from '../utils/teamWorkflow.js';
import { returnRefundByOrder, viewOptions } from './returnRefundStateService.js';
import { shapeSalesType, salesTypeOf } from '../utils/salesType.js';
import { readListFilters, orderQueryFor, withCustomerIds } from '../utils/orderListFilters.js';
import { and, findEachBranch, isObjectId, keysetPage, plainQuery } from '../utils/listQuery.js';
import { phoneOnlyEmailFor, publicEmail } from '../utils/customerContact.js';
import { paymentSummary, retireAllParts } from './salesPaymentService.js';
import { pinnedIds, withoutPinned, inPinOrder } from './orderPinService.js';
import orderExtraChargeRepository from '../repositories/orderExtraChargeRepository.js';
import { groupByOrder, orderCollection, productReceivedPaise, rowExtras } from '../utils/extraCharge.js';
import { orderNet } from '../utils/orderNet.js';
import { shapePayDetails } from '../utils/salesPayDetails.js';
import { isPayLaterDue } from '../config/payLater.js';
import { shapePayLater } from '../utils/payLater.js';
import { updateShippingAddress } from './orderAddressService.js';
import { salesOrderEditState } from './salesOrderEditState.js';
import { installerMarks } from './orderInstallerMarks.js';
import { followsPayLater, paidOrdersFilter, payLaterOrdersFilter, paymentGroupFor, withoutPayLaterDetails } from '../utils/teamOrderPayment.js';

const fail = (message, status) => new AppError(message, status, { expose: true });

export const BANK_TRANSFER_WAITING = 'A bank transfer is waiting for accounts to check on this order. Wait until they confirm or reject it.';

const PAGE_SIZE = 25;

const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const onTeam = (u, team) => isActiveStaff(u) && u.staff.team === team;
const isSalesHead = (u) => onTeam(u, STAFF_TEAMS.SALES) && u.staff.isHead === true;

/** Paise-safe rupee value with at most two decimals, or NaN. */
const toRupees = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/*
  Keyset pages for the sales and paid-order lists. The cursor names its sort
  (utils/listQuery.js), so a cursor from another sort starts the list over.
  The first page also says how many match and what they add up to.
*/
export const ORDER_LIST_SORTS = Object.freeze({
  // The list date: when the order was paid, or created while unpaid (utils/orderListDate.js).
  // fallback: orders written before listDate existed have none until
  // scripts/backfill-order-list-date.js has run. utils/listQuery.js reads these
  // in turn so such a row still gets a cursor instead of a RangeError, and the
  // descending page keeps chasing the rows that have no listDate at all.
  newest: { field: 'listDate', dir: -1, type: 'date', fallback: ['paidAt', 'createdAt'] },
  oldest: { field: 'listDate', dir: 1, type: 'date', fallback: ['paidAt', 'createdAt'] },
  amount_desc: { field: 'totalAmount', dir: -1, type: 'number' },
  amount_asc: { field: 'totalAmount', dir: 1, type: 'number' },
});
const SUMMARY_CAP = 1000;

/*
  Pinned orders (services/orderPinService.js) come first on page 1, newest pin
  first, read with the list's own query so a pin never shows what the list would
  not. Every page leaves them out of the keyset read, so none repeats further down.
*/
async function page(query, { cursor, sortName = 'newest', includePayment = false, actor = null, hints = [], summary = null }) {
  const pins = await pinnedIds(actor);
  const populate = [
    { path: 'user', select: 'name email phone' },
    { path: 'salesUser', select: 'name' },
  ];
  if (includePayment) populate.push({ path: 'payment', select: 'gatewayPaymentId method status amount createdAt' });
  const result = await keysetPage({
    query,
    sorts: ORDER_LIST_SORTS,
    sortName: ORDER_LIST_SORTS[sortName] ? sortName : 'newest',
    cursor,
    pageSize: PAGE_SIZE,
    // A list whose query is an $or of index-backed branches (the paid list, date
    // sorts) reads each branch on its own, in order, and merges the two.
    find: (q, opts) => findEachBranch(unpinned(q, query, pins), query, opts, (one, { sort, limit, branch }) => findHinted(one, {
      limit,
      sort,
      select: LIST_SELECT,
      populate,
    }, ORDER_LIST_SORTS[sortName]?.field === 'listDate' ? hints[branch] : null)),
    count: summary || ((q) => orderRepository.listSummary(q, SUMMARY_CAP)),
  });
  if (cursor || !pins.length) return result;
  const pinnedRows = await orderRepository.find(and(query, { _id: { $in: pins } }), {
    limit: pins.length, select: LIST_SELECT, populate,
  });
  return { ...result, pinned: inPinOrder(pinnedRows, pins) };
}

/*
  The list-date indexes, named. Each has a createdAt twin with the same equality
  prefix (still used by the admin seller filter and team activity), and on a small
  result set MongoDB's trial run can pick the twin and sort in memory, so date
  sorts name theirs. If one is not built yet (the migration has not run) the read
  goes ahead unhinted rather than failing: slower, never wrong.
*/
const LIST_DATE_INDEX = Object.freeze({
  sales: 'staff_sales_by_list_date',
  salesPaid: 'staff_sales_by_payment_list_date',
  workflowPaid: 'team_workflow_paid_list_date',
  // Not in list-date order, but it holds only the few pay-later orders: a tiny sort.
  payLater: 'order_pay_later',
});

async function findHinted(query, options, hint) {
  if (!hint) return orderRepository.find(query, options);
  try {
    return await orderRepository.find(query, { ...options, hint });
  } catch (err) {
    if (!/hint/i.test(String(err?.message))) throw err;
    console.warn(`[orders] index ${hint} missing — run scripts/backfill-order-list-date.js --apply`);
    return orderRepository.find(query, options);
  }
}

const LIST_SELECT = 'orderNumber createdAt paidAt listDate status paymentStatus totalAmount items shippingAddress user salesUser guestEmail '
  + 'paymentLinkId paymentLinkUrl paymentLinkExpiresAt paymentParts payment workflow shipments cancellations '
  + 'bankTransferPendingAt offlinePayment salesHold subtotal salesDiscount payLater buyer buyerTypeCheck gatewayOffer';

/**
 * keysetPage's read `q` with the pinned orders left out, keeping `query` as
 * `$and[0]` so findEachBranch still splits an $or list into its index branches.
 */
function unpinned(q, query, pins) {
  if (!pins.length) return q;
  const notPinned = { _id: { $nin: pins } };
  if (q === query) return { $and: [query, notPinned] };
  if (Array.isArray(q?.$and) && q.$and[0] === query) return { $and: [...q.$and, notPinned] };
  return withoutPinned(q, pins);
}

const linkState = (o, now = Date.now()) => {
  // A "Ship before payment" order keeps its after-dispatch link while it is owed.
  if (o.paymentStatus === 'paid' || (o.status !== 'awaiting_payment' && !isPayLaterDue(o))) return null;
  // Quotation-first orders are paid in parts (paymentParts), never by this link.
  if (!o.paymentLinkId && !o.paymentLinkUrl) return null;
  const exp = o.paymentLinkExpiresAt ? new Date(o.paymentLinkExpiresAt).getTime() : null;
  return exp && exp > now ? 'active' : 'expired';
};

/**
 * The fields a panel row shows. Customer contact is only for people who need it.
 * `extras`: this order's extra-charge rows when the caller loaded them (a list page
 * in one read); without them the row carries no extras figures.
 */
function shape(o, extras = null, refunds = null) {
  // Returned orders: "Returned — refund pending / refunded" needs the return's refund.
  const view = workflowView(o, viewOptions(refunds, o));
  const payment = o.payment && typeof o.payment === 'object' ? o.payment : null;
  return {
    id: String(o._id),
    orderNumber: o.orderNumber || String(o._id).slice(-8).toUpperCase(),
    createdAt: o.createdAt,
    paidAt: o.paidAt || null,
    status: o.status,
    paymentStatus: o.paymentStatus,
    totalAmount: o.totalAmount,
    subtotal: o.subtotal ?? o.totalAmount,
    // The accepted quotation's % discount (staff view: who gave it and why).
    discount: o.salesDiscount?.percent
      ? { percent: o.salesDiscount.percent, amount: o.salesDiscount.amount, reason: o.salesDiscount.reason || '', byName: o.salesDiscount.byName || null, at: o.salesDiscount.at || null }
      : null,
    items: (o.items || []).map((i) => ({
      // For the panel's "open on the website" link; null on a custom item.
      productId: i.product ? String(i.product._id ?? i.product) : null,
      variantId: i.variantId ? String(i.variantId) : null,
      name: i.name,
      variantLabel: i.variantLabel || null,
      quantity: i.quantity,
      price: i.price,
      listPrice: i.listPrice ?? null,
      custom: !!i.custom,
    })),
    customer: {
      name: o.user?.name || o.shippingAddress?.fullName || '',
      email: publicEmail(o.user?.email || o.guestEmail || ''),
      phone: o.shippingAddress?.phone || o.user?.phone || '',
      alternatePhone: o.shippingAddress?.alternatePhone || '',
    },
    shippingAddress: o.shippingAddress || null,
    salesPerson: o.salesUser?.name || '',
    source: o.salesUser ? 'sales' : 'website',
    // Where the team workflow has got to (null for orders paid before it existed).
    workflowSummary: view?.summary || null,
    // The stage key behind that label, so the panel colours it like the stage it is.
    workflowStage: view?.summaryStage || null,
    linkState: linkState(o),
    // "Ship before payment" (services/payLaterService.js): null on an ordinary order.
    payLater: shapePayLater(o),
    // B2B / B2C badge + reason + accounts' check (utils/salesType.js); sales-panel orders only.
    salesType: o.salesUser ? shapeSalesType(o) : null,
    // B2B / B2C for EVERY order, website ones included (Accounts, 2026-12-11).
    // The same rule as the badge above: B2B is an enterprise buyer, nothing else.
    buyerType: salesTypeOf(o),
    // The customer's GSTIN, from the order's own buyer snapshot (B2B orders only).
    gstNumber: o.buyer?.gstin || null,
    paymentLinkUrl: linkState(o) === 'active' ? o.paymentLinkUrl : null,
    paymentLinkExpiresAt: o.paymentLinkExpiresAt || null,
    razorpayPaymentId: payment?.gatewayPaymentId || null,
    paymentMethod: payment?.method || null,
    // Quotation-first orders: the payment parts and how much is in / still to ask.
    paymentFlow: o.paymentLinkId || o.paymentLinkUrl ? 'link' : 'parts',
    payment: paymentSummary(o),
    // Extra charges (PR #477) on top of the original total: null when none.
    extras: extras ? rowExtras(o, extras) : null,
    // After money sent back (price corrections, refunds): null when none (utils/orderNet.js).
    net: orderNet(o, { priceChange: productReceivedPaise(extras || []) / 100 }),
    // Recorded and waiting for accounts (services/bankTransferService.js).
    bankTransferPending: !!o.bankTransferPendingAt,
    // Paid by bank transfer: what accounts confirmed.
    offlinePayment: o.offlinePayment ? { method: o.offlinePayment.method, reference: o.offlinePayment.reference, confirmedBy: o.offlinePayment.confirmedByName || '' } : null,
    // Bank / GPay QR / other payment details shown to the customer (salesPayDetailsService).
    payDetails: shapePayDetails(o.salesPayDetails),
    // "On hold — customer thinking": only meaningful while the order is unpaid.
    hold: o.status === 'awaiting_payment' && o.paymentStatus === 'pending' ? shapeHold(o.salesHold) : null,
  };
}

/**
 * Product picker for the sales form: the storefront search, then each hit's CURRENT
 * charge price for the product and every variant — computed with the same
 * effectivePrice() checkout uses, so the price a rep sees is exactly the ceiling
 * createSalesOrder enforces. Out-of-stock items are returned but flagged, so the
 * rep can tell the customer instead of guessing.
 */
export async function searchSalesProducts(actor, q) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  return findSalesProducts(q);
}

/** The search itself, for callers that have already decided who may use it (past sales). */
export async function findSalesProducts(q) {
  const term = String(q || '').trim();
  if (term.length < 2) return [];
  const { products = [] } = await SearchService.searchProducts({ search: term, limit: 8, page: 1 });
  const ids = products.map((p) => p._id).filter(Boolean);
  if (ids.length === 0) return [];
  const docs = await productRepository.find({ _id: { $in: ids }, isActive: true }, { limit: 8 });
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const now = new Date();
  return ids
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map((d) => ({
      id: String(d._id),
      name: d.name,
      sku: d.sku || '',
      image: d.images?.[0]?.url || '',
      price: toRupees(effectivePrice(d, now)),
      available: (d.variants || []).length ? true : isPurchasable(d.stock),
      variants: (d.variants || []).map((v) => ({
        id: String(v._id),
        label: v.label,
        price: toRupees(effectivePrice(v, now)),
        available: isPurchasable(v.stock),
      })),
    }));
}

/**
 * Price the lines of a sales quotation / order — the ONE place they are priced.
 *   catalogue line { product, variantId?, quantity, offerPrice? } → priced from the
 *     catalogue (inactive / out-of-stock refused); the offer must be ₹1 … list price
 *   custom line { custom: true, name, quantity, price } → not in the catalogue,
 *     named and priced by the seller, bounded here
 * Returns order-shaped lines in the order they were entered.
 */
export async function priceSalesLines(inputItems) {
  const items = Array.isArray(inputItems) ? inputItems : [];
  if (items.length === 0) throw fail('Add at least one product.', 400);

  const isCustom = (i) => i?.custom === true || i?.custom === 'true';
  const catalogueItems = items.filter((i) => !isCustom(i));

  // Price every CATALOGUE line from the catalogue — the ONLY source of its list price.
  // priceItems also refuses inactive products, missing variants and out-of-stock items.
  const { orderItems } = catalogueItems.length
    ? await pricingService.priceItems(
      catalogueItems.map((i) => ({ product: i.product, variantId: i.variantId || null, quantity: Number(i.quantity) })),
    )
    : { orderItems: [] };

  const catalogueLines = orderItems.map((line, idx) => {
    const listPrice = toRupees(line.price);
    const requested = catalogueItems[idx].offerPrice;
    const offer = requested === undefined || requested === null || requested === ''
      ? listPrice
      : toRupees(requested);
    if (!Number.isFinite(offer) || offer < 1) {
      throw fail(`Enter a valid offer price for ${line.name} (at least ₹1).`, 400);
    }
    if (offer > listPrice) {
      throw fail(`The offer price for ${line.name} can't be higher than its price (₹${listPrice}).`, 400);
    }
    return {
      product: line.product,
      variantId: line.variantId || null,
      variantLabel: line.variantLabel || null,
      quantity: line.quantity,
      price: offer,
      // Snapshot the catalogue price only for a genuine markdown (same convention
      // as the admin offline path): null means "sold at the full price".
      listPrice: listPrice > offer ? listPrice : null,
      name: line.name,
      image: line.image || '',
    };
  });

  // Custom lines: there is no catalogue price to check against — the agreed price
  // IS the price. Still bounded and validated here, never trusted blindly.
  const customLine = (i) => {
    const name = String(i.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 150);
    const quantity = Number(i.quantity);
    const price = toRupees(i.price);
    if (name.length < 2) throw fail('Name each custom item.', 400);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw fail(`Quantity for "${name}" must be 1–100.`, 400);
    if (!Number.isFinite(price) || price < 1 || price > 10000000) throw fail(`Enter a valid price for "${name}" (at least ₹1).`, 400);
    return { custom: true, quantity, price, listPrice: null, name, image: '' };
  };

  // Keep the order the seller entered the lines in.
  let next = 0;
  const lineItems = items.map((i) => (isCustom(i) ? customLine(i) : catalogueLines[next++]));

  return lineItems;
}

/**
 * Create a sales order and its payment link.
 * @param {Object} actor  req.user (active sales staff)
 * @param {Object} input  { customer:{name,email,phone}, shippingAddress:{…}, items:[…], notes? }
 *   items: a catalogue line { product, variantId?, quantity, offerPrice? }
 *          or a CUSTOM line { custom: true, name, quantity, price } — an item that
 *          is not in the catalogue, named and priced by the seller.
 */
export async function createSalesOrder(actor, input, req, { leadId = null, lineItems: priced = null, notePrefix = null, landmarkOptional = false } = {}) {
  if (!canSell(actor)) throw fail('Only GTM sellers can create orders here.', 403);

  // `priced` = lines this server priced a moment ago through priceSalesLines (the
  // checkout-rescue send). Never anything a client sent.
  const lineItems = priced || await priceSalesLines(input.items);

  const rep = await salesRepRepository.findOrCreateForUser(actor);
  const customer = input.customer || {};

  const { order, customer: buyer, paymentLink } = await createOfflineOrderRecord({
    body: {}, // retail buyer: no GSTIN block from the panel
    // No email → an internal one from the mobile number, so a repeat order finds
    // the same customer and no mail is ever attempted (utils/customerContact.js).
    email: String(customer.email ?? '').trim() || phoneOnlyEmailFor(String(customer.phone ?? '').trim()),
    phone: String(customer.phone).trim(),
    name: String(customer.name || '').trim(),
    lineItems,
    shippingAddress: input.shippingAddress,
    paymentMode: 'link',
    salesRepId: rep._id,
    salesUserId: actor._id,
    actorId: actor._id,
    // A lead this order is for (checkout rescue): paying the link marks that lead won.
    leadId,
    // Checkout rescue copies the customer's own website address, which may predate the
    // landmark rule (the same exception as a staff quotation).
    landmarkOptional,
    notes: input.notes ? String(input.notes).slice(0, 1000) : undefined,
    defaultNote: `${notePrefix || 'Sales order created in the team panel'} by ${actor.name}`,
    whatsappOptIn: customer.whatsappOptIn,
  });

  auditLogger.logAction(req, 'CREATE', 'Order', order._id, {
    via: 'sales_panel', totalAmount: order.totalAmount, lines: lineItems.length,
    customLines: lineItems.filter((l) => l.custom).length,
    discounted: lineItems.some((l) => l.listPrice),
    // Sold under half the catalogue price. Allowed — the call agreed the number
    // and the panel already asked the seller to confirm — but it is the shape a
    // dropped zero takes, so it must be findable without diffing every order.
    deepDiscount: lineItems.some((l) => l.listPrice && l.price < l.listPrice * 0.5),
  });

  const populated = await orderRepository.findById(order._id, [
    { path: 'user', select: 'name email phone' },
    { path: 'salesUser', select: 'name' },
  ]);
  return { order: shape(populated), paymentLink, customerIsNew: buyer.isNewUser };
}

const UNPAID = { status: 'awaiting_payment', paymentStatus: 'pending' };

/** A list page's rows: pinned orders (page 1 only) on top, marked, then the page. */
async function listRows(items, pinned) {
  const all = [...pinned, ...items];
  const ids = all.map((o) => o._id);
  const [extras, refunds, marks] = await Promise.all([
    orderExtraChargeRepository.findMoneyForOrders(ids),
    returnRefundByOrder(all),
    installerMarks(ids), // "Installer needed / found / done", null when nobody marked it
  ]);
  const byOrder = groupByOrder(extras);
  const rowOf = (o) => ({ ...shape(o, byOrder.get(String(o._id)) || [], refunds), installer: marks.get(String(o._id)) || null });
  return [...pinned.map((o) => ({ ...rowOf(o), pinned: true })), ...items.map(rowOf)];
}

/**
 * Sales: own orders (member) or every sales-panel order (head).
 *
 * `view`: 'active' (default) leaves out unpaid orders parked "On hold — customer
 * thinking" until their follow-up date; 'on_hold' lists only those.
 */
export async function listSalesOrders(actor, params = {}) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  const { cursor, view = 'active', seller, paid, ...filters } = plainQuery(params);
  // `$type` alongside the id is what lets MongoDB use the partial index on
  // salesUser — `{ salesUser: id }` alone does not imply the index's filter, so
  // the planner would scan every order instead.
  const ownId = (id) => ({ salesUser: { $eq: id, $type: 'objectId' } });
  const owner = isSalesHead(actor)
    ? (isObjectId(seller) ? ownId(new mongoose.Types.ObjectId(seller)) : { salesUser: { $type: 'objectId' } })
    : ownId(actor._id);
  const now = new Date();
  // A search also matches the customer's account (email on the user, not the order).
  const f = await withCustomerIds(readListFilters(filters), findCustomerIds);
  const query = and(
    owner,
    view === 'on_hold'
      ? { ...UNPAID, ...heldFilter('salesHold', now) }
      // Anything not unpaid-and-held: never held, follow-up due, or paid / closed.
      : {
        $or: [
          { salesHold: null },
          { 'salesHold.until': { $lte: now } },
          { status: { $ne: 'awaiting_payment' } },
          { paymentStatus: { $ne: 'pending' } },
        ],
      },
    PAID_FILTER[paid] ?? null,
    orderQueryFor(f),
  );
  const { items, pinned = [], ...rest } = await page(query, { cursor, sortName: f.sort, actor, hints: [LIST_DATE_INDEX.sales] });
  return { ...rest, orders: await listRows(items, pinned), scope: isSalesHead(actor) ? 'team' : 'mine' };
}

/** Account ids for a search word (bounded; the word is regex-escaped there). */
const findCustomerIds = (word, opts) => userRepository.findIdsByNameOrEmail(word, opts);

/** "Paid" / "Not paid yet" on a seller's list. Cancelled and refunded orders are in neither. */
const PAID_FILTER = Object.freeze({
  paid: { paymentStatus: 'paid' },
  unpaid: { paymentStatus: { $in: ['pending', 'failed', 'expired'] } },
});

/** The sales lists' "Salesman" choices: the head (and admin) only; a seller gets none. */
export async function salesListFilterOptions(actor) {
  if (!canSell(actor) && actor?.role !== 'admin') throw fail('Not authorized.', 403);
  if (!isSalesHead(actor) && actor?.role !== 'admin') return { sellers: [] };
  const team = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
  return { sellers: team.filter(canSell).map((u) => ({ id: String(u._id), name: u.name || '' })) };
}

/**
 * Every paid order the teams handle: sales-panel orders, plus every order (website
 * included) paid since the team workflow started. Accounts, Procurement, Operations,
 * the sales head — and admin, who can see everything anyway. `payment` (all / paid /
 * pay_later) adds unpaid ship-before-payment orders, marked as not paid.
 */
/**
 * Fulfilment stages the paid-order list can be split by.
 *
 * Listed with `$in` rather than `{ $ne: 'delivered' }` on purpose: an inequality
 * cannot use `{ status: 1, createdAt: -1 }` as anything better than a scan,
 * and this list is short and closed (it is the Order `status` enum minus the
 * one stage it names). A status added to the model without being added here
 * would silently vanish from BOTH lists, which is why the two are asserted
 * against each other in tests.
 */
export const PAID_ORDER_STAGES = Object.freeze({
  // Everything still being worked: paid but not yet handed over.
  processing: ['awaiting_payment', 'processing', 'shipped', 'returned', 'cancelled'],
  delivered: ['delivered'],
});

export async function listPaidSalesOrders(actor, params = {}) {
  const { cursor, stage, payment, ...filters } = plainQuery(params);
  const allowed = actor?.role === 'admin'
    || onTeam(actor, STAFF_TEAMS.ACCOUNTS)
    || onTeam(actor, STAFF_TEAMS.PROCUREMENT)
    || onTeam(actor, STAFF_TEAMS.OPERATIONS)
    || isSalesHead(actor);
  if (!allowed) throw fail('Not authorized.', 403);
  // No stage (or an unknown one) keeps the old behaviour: every paid order.
  const stageStatuses = PAID_ORDER_STAGES[stage];
  // A search also matches the customer's account (email on the user, not the order).
  const f = await withCustomerIds(readListFilters(filters), findCustomerIds);
  const narrowed = [stageStatuses ? { status: { $in: stageStatuses } } : null, orderQueryFor(f)];
  // Which orders by payment, and what each group means: utils/teamOrderPayment.js.
  const group = paymentGroupFor(actor, payment);
  const common = and(paidOrdersFilter(), ...narrowed);
  const later = and(payLaterOrdersFilter(), ...narrowed);
  // Date sorts put the $or at the top, each branch carrying every condition, and
  // page() reads each branch on its own partial index, in date order, merging the
  // two. With the $or nested under the other conditions MongoDB can use neither,
  // and sorts every paid order in memory.
  const branches = [
    { salesUser: { $type: 'objectId' } },              // staff_sales_by_payment
    { 'workflow.enteredAt': { $type: 'date' } },       // team_workflow_paid
  ];
  // Amount sorts have no index either way and sort in memory; for them the nested
  // shape measured about twice as fast (one index read, no merging of branches).
  const byAmount = ORDER_LIST_SORTS[f.sort]?.field === 'totalAmount';
  const paidBranches = byAmount ? [and(common, { $or: branches })] : branches.map((b) => and(b, common));
  const paidQuery = byAmount ? paidBranches[0] : { $or: paidBranches };
  // Hints follow the branches: sales-panel orders, workflow orders, pay later.
  const paidHints = [LIST_DATE_INDEX.salesPaid, LIST_DATE_INDEX.workflowPaid];
  const { query, hints } = {
    paid: { query: paidQuery, hints: paidHints },
    pay_later: { query: later, hints: [LIST_DATE_INDEX.payLater] },
    all: { query: { $or: [...paidBranches, later] }, hints: [...paidHints, LIST_DATE_INDEX.payLater] },
  }[group];
  const { items, pinned = [], ...rest } = await page(
    query,
    { cursor, sortName: f.sort, includePayment: true, actor, hints, summary: () => paymentSummaryOf(group, paidQuery, later) },
  );
  const all = await listRows(items, pinned);
  const rows = followsPayLater(actor) ? all : all.map(withoutPayLaterDetails);
  // The GSTIN on this list goes to the people who already see it on the order:
  // Accounts (GST invoices), the GTM head (their team's B2B orders) and the admin.
  const seesGst = actor?.role === 'admin' || onTeam(actor, STAFF_TEAMS.ACCOUNTS) || isSalesHead(actor);
  return { ...rest, orders: seesGst ? rows : rows.map((r) => ({ ...r, gstNumber: null })) };
}

/**
 * The first page's count and money. `total` is ONLY orders whose money arrived;
 * what pay-later customers still owe is `notPaid`, never added into it.
 */
async function paymentSummaryOf(group, paidQuery, laterQuery) {
  const none = { count: 0, capped: false, total: 0 };
  const [paid, later] = await Promise.all([
    group === 'pay_later' ? none : orderRepository.listSummary(paidQuery, SUMMARY_CAP),
    group === 'paid' ? none : orderRepository.listSummary(laterQuery, SUMMARY_CAP),
  ]);
  if (group === 'paid') return paid;
  return {
    count: paid.count + later.count,
    capped: paid.capped || later.capped,
    total: paid.total,
    notPaid: { count: later.count, total: later.total },
  };
}

/**
 * One sales order, for "New order for this customer": the seller sees their own,
 * a sales head any sales-panel order. Same scope as listSalesOrders.
 */
export async function getSalesOrder(actor, orderId) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  const order = await orderRepository.findById(orderId, [
    { path: 'user', select: 'name email phone' },
    { path: 'salesUser', select: 'name' },
  ]);
  if (!order || !order.salesUser) throw fail('Order not found.', 404);
  if (!isSalesHead(actor) && String(order.salesUser._id ?? order.salesUser) !== String(actor._id)) {
    throw fail('Order not found.', 404);
  }
  // The quotation it came from (index quotation_order), for "Edit quotation".
  const [from, extras, refunds] = await Promise.all([
    salesQuotationRepository.findByOrder(order._id),
    orderExtraChargeRepository.findMoneyForOrders([order._id]), // only the 4 fields the money sum reads
    returnRefundByOrder([order]),
  ]);
  return {
    ...shape(order, extras, refunds),
    // The header: original + extras = total to collect, paid so far, balance due.
    collection: orderCollection(order, extras),
    quotation: from ? { id: String(from._id), number: from.version > 1 ? `${from.number}-v${from.version}` : from.number } : null,
    // What the "Edit" window offers, and why the rest is locked.
    edit: salesOrderEditState(order, from),
  };
}

/**
 * A seller corrects the delivery details on their OWN order; the GTM head on any
 * sales-panel order (the same reach as hold, cancel and re-link). Name, numbers,
 * street and city only, until a parcel leaves: no money, product or PIN code. The
 * lock, the reason and the kept history are orderAddressService's.
 */
export async function editSalesOrderDelivery(actor, orderId, body, req) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  const order = await orderRepository.findById(orderId);
  if (!order || !order.salesUser) throw fail('Order not found.', 404);
  const own = String(order.salesUser) === String(actor._id);
  if (!own && !isSalesHead(actor)) throw fail('You can only manage your own orders.', 403);

  // The seller is pinned into the write too: an order credited to someone else
  // between this check and the save is refused.
  const saved = await updateShippingAddress(req, orderId, body, {
    ownerId: isSalesHead(actor) ? null : actor._id, team: STAFF_TEAMS.SALES,
  });
  // The quotation behind an unpaid order is what "edit the products" opens, and its
  // address becomes the next order's: without this an edit would bring the old one back.
  const mirrored = await salesQuotationRepository.model.updateOne(
    { ...byOrderFilter(order._id), status: 'accepted' },
    {
      $set: {
        ...Object.fromEntries(QUOTATION_STREET_FIELDS.map((f) => [`shippingAddress.${f}`, saved.shippingAddress[f] || ''])),
        'customer.alternatePhone': saved.shippingAddress.alternatePhone || '',
      },
    },
  ).catch((err) => err);
  if (mirrored instanceof Error) console.error(`[sales] quotation address not updated for order ${orderId}:`, mirrored.message);
  return getSalesOrder(actor, String(order._id));
}
/** Name and mobile stay the quotation's own: they decide whose account the order joins. */
const QUOTATION_STREET_FIELDS = Object.freeze(['houseNumber', 'addressLine1', 'addressLine2', 'landmark', 'city']);

/**
 * "On hold — customer thinking" for an unpaid sales order. Changes nothing about
 * price or payment — links stay live, so a customer who decides early can still
 * pay — it only parks the order until the follow-up date. The update is guarded
 * on the order still being unpaid, so a payment landing at the same moment wins.
 */
export async function holdSalesOrder(actor, orderId, input = {}, req) {
  const order = await loadOwnUnpaid(actor, orderId);
  const hold = buildHold(actor, input);
  const updated = await orderRepository.model.findOneAndUpdate(
    { _id: order._id, ...UNPAID },
    { $set: { salesHold: hold } },
    { new: true },
  );
  if (!updated) throw fail('This order was paid or changed just now — reload it.', 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'sales_on_hold', until: hold.until });
  return getSalesOrder(actor, String(order._id));
}

/** Back to the active list. Allowed on a paid order too (it just clears the note). */
export async function resumeSalesOrder(actor, orderId, req) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  const order = await orderRepository.findById(orderId);
  if (!order || !order.salesUser) throw fail('Order not found.', 404);
  if (!isSalesHead(actor) && String(order.salesUser) !== String(actor._id)) {
    throw fail('You can only manage your own orders.', 403);
  }
  if (order.salesHold) {
    await orderRepository.model.updateOne({ _id: order._id }, { $unset: { salesHold: '' } });
    auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'sales_resumed' });
  }
  return getSalesOrder(actor, String(order._id));
}

/** Load an unpaid sales order the actor may act on. */
export async function loadOwnUnpaid(actor, orderId) {
  if (!canSell(actor)) throw fail('Not authorized.', 403);
  const order = await orderRepository.findById(orderId);
  if (!order || !order.salesUser) throw fail('Order not found.', 404);
  if (!isSalesHead(actor) && String(order.salesUser) !== String(actor._id)) {
    throw fail('You can only manage your own orders.', 403);
  }
  if (order.paymentStatus === 'paid' || order.status !== 'awaiting_payment') {
    throw fail('This order is already paid or closed.', 409);
  }
  // The customer may already have paid by bank transfer: no second link, no cancel.
  if (order.bankTransferPendingAt) throw fail(BANK_TRANSFER_WAITING, 409);
  return order;
}

/**
 * Make sure the order's current link can no longer be paid. An expired link is
 * already dead; a live one is cancelled at Razorpay. If Razorpay refuses (most
 * likely because the customer has just paid), stop — never issue a second link
 * or cancel an order whose money may already be taken.
 */
export async function retireCurrentLink(order) {
  if (!order.paymentLinkId) return;
  const live = order.paymentLinkExpiresAt && new Date(order.paymentLinkExpiresAt).getTime() > Date.now();
  if (!live) return;
  try {
    await razorpayService.cancelPaymentLink(order.paymentLinkId);
  } catch {
    let status = 'unknown';
    try { ({ status } = await razorpayService.fetchPaymentLinkStatus(order.paymentLinkId)); } catch { /* keep unknown */ }
    if (status === 'cancelled' || status === 'expired') return;
    throw fail('The current payment link could not be cancelled — the customer may have just paid. Refresh in a minute before trying again.', 409);
  }
}

/** Issue a fresh payment link (old one expired or is cancelled first). */
export async function reissuePaymentLink(actor, orderId, req) {
  const order = await loadOwnUnpaid(actor, orderId);
  if (isPreOrder(order)) throw fail('This is an on-order booking. The customer pays the 50% from their own link.', 409);
  await retireCurrentLink(order);

  const populated = await orderRepository.findById(order._id, [{ path: 'user', select: 'name email phone' }]);
  const attempt = (order.paymentLinkAttempts || 1) + 1;
  const link = await razorpayService.createPaymentLink(order, {
    name: order.shippingAddress?.fullName || populated.user?.name,
    // Never an internal (phone-only) address — that link goes by SMS only.
    email: publicEmail(populated.user?.email || order.guestEmail) || undefined,
    phone: order.shippingAddress?.phone,
  }, { attempt });

  // Conditional on still being unpaid, so a payment that lands meanwhile wins.
  const updated = await orderRepository.setPaymentLinkIfUnpaid(order._id, {
    linkId: link.id,
    url: link.shortUrl,
    expiresAt: new Date(Date.now() + PAYMENT_LINK_TTL_MS),
    attempt,
  });
  if (!updated) {
    // Paid while we were issuing: retire the link we just made so it can't be paid too.
    await razorpayService.cancelPaymentLink(link.id).catch(() => {});
    throw fail('This order was paid while the new link was being created — no new link is needed.', 409);
  }
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'payment_link_reissued', attempt });
  const fresh = await orderRepository.findById(updated._id, [
    { path: 'user', select: 'name email phone' },
    { path: 'salesUser', select: 'name' },
  ]);
  return { order: shape(fresh), paymentLink: link };
}

/** Cancel an unpaid sales order (customer changed their mind). */
export async function cancelUnpaidSalesOrder(actor, orderId, req) {
  const order = await loadOwnUnpaid(actor, orderId);
  // A part-paid order is refused there (money taken); waiting parts are cancelled.
  if ((order.paymentParts || []).length) await retireAllParts(order);
  else await retireCurrentLink(order);
  const result = await orderStatusService.updateOrderStatus(order._id.toString(), 'cancelled', {
    userId: actor._id,
    isAdmin: false,
    cancelledBy: 'admin',
    reason: 'customer_request',
    notes: `Cancelled before payment in the team panel by ${actor.name}`,
  });
  if (!result?.success) throw fail(result?.message || 'Could not cancel this order.', 409);
  auditLogger.logAction(req, 'UPDATE', 'Order', order._id, { change: 'sales_order_cancelled_unpaid' });
  const fresh = await orderRepository.findById(order._id, [
    { path: 'user', select: 'name email phone' },
    { path: 'salesUser', select: 'name' },
  ]);
  return shape(fresh);
}
