/**
 * A Carkart buyer's own orders: what was ordered, where it is, how to pay, and the GST
 * invoice Accounts uploaded. Read only. Everything comes from the order's own snapshot,
 * and paying is the same as any B2B order (links, bank transfer, pay later).
 *
 * Allow-list views: nothing about staff, suppliers, margins or other customers.
 */
import accounts from '../../../repositories/supplierAccountRepository.js';
import orderRepository from '../../../repositories/orderRepository.js';
import * as gstInvoices from '../../gstInvoiceService.js';
import { paymentSummary } from '../../salesPaymentService.js';
import { customerOrderProgress } from '../../../utils/customerOrderProgress.js';
import { shapePayDetails } from '../../../utils/salesPayDetails.js';
import { shapePayLater } from '../../../utils/payLater.js';
import { shipmentsForViewer } from '../../../utils/shipmentView.js';
import { keysetPage } from '../../../utils/listQuery.js';
import { toPaise } from '../../../utils/money.js';
import AppError from '../../../utils/AppError.js';
import { fail, notFound } from '../errors.js';
import { isId } from './catalogue.js';
import * as cart from './cart.js';

const PAGE_SIZE = 20;
const SORTS = { recent: { field: 'createdAt', dir: -1, type: 'date' } };
const LIST_FIELDS = 'orderNumber createdAt status paymentStatus totalAmount items.name items.quantity payLater';
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** The customer record their orders belong to, or null before the first order. */
const buyerUserIdOf = async (accountId) => (await accounts.findById(accountId))?.buyerUserId || null;

async function loadMine(accountId, id) {
  const user = isId(id) ? await buyerUserIdOf(accountId) : null;
  const order = user ? await orderRepository.model.findOne({ _id: id, user }).lean() : null;
  if (!order) throw notFound();
  return order;
}

const closed = (o) => ['cancelled', 'returned', 'refunded'].includes(o.status) || o.paymentStatus === 'refunded';

function paymentOf(o) {
  const sum = paymentSummary(o);
  const paid = o.paymentStatus === 'paid';
  const total = toPaise(o.totalAmount);
  const paidPaise = paid ? total : toPaise(sum.amountPaid);
  const open = !paid && !closed(o);
  const bank = open ? shapePayDetails(o.salesPayDetails) : null;
  const later = shapePayLater(o);
  return {
    status: o.paymentStatus,
    totalPaise: total,
    paidPaise,
    duePaise: open ? Math.max(0, total - paidPaise) : 0,
    links: open ? sum.parts.filter((p) => p.url).map((p) => ({ amountPaise: toPaise(p.amount), url: p.url, expiresAt: p.expiresAt })) : [],
    // The bank / UPI details sales gave for this order.
    payTo: bank && { method: bank.method, bank: bank.bank, upiId: bank.upiId, note: bank.note },
    // A bank slip is with Accounts.
    bankSlipBeingChecked: open && !!o.bankTransferPendingAt,
    payLater: later && { dueAt: later.dueAt, overdueDays: later.overdueDays, url: later.payUrl, urlExpiresAt: later.payUrlExpiresAt },
  };
}

function parcelsOf(o) {
  const names = new Map((o.items || []).map((i) => [idOf(i), i.name]));
  return shipmentsForViewer(o.shipments || []).map((s) => ({
    number: s.sequence,
    status: s.status,
    courier: s.carrier?.name || '',
    trackingNumber: s.trackingNumber || '',
    trackingUrl: s.carrier?.trackingUrl || null,
    shippedAt: s.shippedAt || null,
    deliveredAt: s.deliveredAt || null,
    lines: (s.lines || []).map((l) => ({ name: names.get(idOf(l.itemId)) || '', quantity: l.quantity })),
    steps: (s.trackingSteps || []).map((t) => ({ status: t.status, note: t.note || '', at: t.at })),
  }));
}

const numberOf = (o) => o.orderNumber || gstInvoices.orderRef(o);

export async function list(accountId, { cursor } = {}) {
  const user = await buyerUserIdOf(accountId);
  if (!user) return { orders: [], nextCursor: null };
  const { items, nextCursor } = await keysetPage({
    query: { user },
    sorts: SORTS,
    sortName: 'recent',
    cursor: typeof cursor === 'string' ? cursor : undefined,
    pageSize: PAGE_SIZE,
    find: (query, { sort, limit }) => orderRepository.model.find(query).select(LIST_FIELDS).sort(sort).limit(limit).lean(),
  });
  return {
    orders: items.map((o) => ({
      id: idOf(o),
      number: numberOf(o),
      placedAt: o.createdAt,
      status: o.status,
      paymentStatus: o.paymentStatus,
      totalPaise: toPaise(o.totalAmount),
      lineCount: (o.items || []).length,
      firstLine: o.items?.[0]?.name || '',
    })),
    nextCursor,
  };
}

export async function get(accountId, id) {
  const o = await loadMine(accountId, id);
  const progress = customerOrderProgress(o);
  return {
    id: idOf(o),
    number: numberOf(o),
    placedAt: o.createdAt,
    status: o.status,
    lines: (o.items || []).map((i) => ({
      productId: i.product ? idOf(i.product) : null,
      variantId: i.variantId ? idOf(i.variantId) : null,
      name: i.name,
      model: i.variantLabel || null,
      image: i.image || null,
      quantity: i.quantity,
      unitPricePaise: toPaise(i.price),
      linePaise: toPaise(i.price) * i.quantity,
    })),
    subtotalPaise: toPaise(o.subtotal ?? o.totalAmount),
    shippingPaise: toPaise(o.shippingCost),
    discountPaise: toPaise(o.discount),
    totalPaise: toPaise(o.totalAmount),
    company: { legalName: o.buyer?.legalName || '', gstin: o.buyer?.gstin || '' },
    shippingAddress: Object.fromEntries(['fullName', 'phone', 'houseNumber', 'addressLine1', 'addressLine2', 'landmark', 'city', 'state', 'postalCode'].map((k) => [k, o.shippingAddress?.[k] || ''])),
    payment: paymentOf(o),
    progress: progress && {
      current: progress.current,
      onHold: progress.onHold,
      steps: progress.steps,
      // Only a date the courier gave: the website's delivery promise is not for bulk orders.
      expectedOn: progress.estimate?.kind === 'courier' ? progress.estimate.day : null,
    },
    parcels: parcelsOf(o),
    invoice: gstInvoices.customerSummary(o),
  };
}

/** gstInvoiceService checks the owner again; its errors get the app's shape here. */
async function invoice(accountId, id, read) {
  const user = isId(id) ? await buyerUserIdOf(accountId) : null;
  if (!user) throw notFound();
  try {
    return await read({ _id: user }, id);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    if (err.statusCode === 404) throw fail(404, 'NO_INVOICE', 'The GST invoice is not ready yet.');
    if (err.statusCode === 409) throw fail(409, 'USE_FILE', 'Download this invoice as a file.');
    throw fail(err.statusCode || 503, 'INVOICE_UNAVAILABLE', 'Could not open the invoice. Please try again.');
  }
}
export const invoiceLink = (accountId, id) => invoice(accountId, id, gstInvoices.customerLink);
export const invoiceFile = (accountId, id) => invoice(accountId, id, gstInvoices.customerFile);

/** "Order again": the same products and quantities go into the cart at today's prices. */
export async function again(accountId, id) {
  const o = await loadMine(accountId, id);
  return cart.putBack(accountId, (o.items || []).map(({ product, variantId, name, quantity }) => ({ product, variantId, name, quantity })));
}
