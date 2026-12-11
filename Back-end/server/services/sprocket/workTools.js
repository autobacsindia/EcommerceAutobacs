import { listQuotations } from '../salesQuotationService.js';
import { listSalesOrders } from '../salesOrderService.js';
import { listBankTransfers } from '../bankTransferService.js';
import { listPayLater } from '../payLaterService.js';
import { listQueue } from '../teamWorkflowService.js';
import { listReturns, countsFor } from '../returnService.js';
import { pending as gstPending } from '../gstInvoiceService.js';
import { list as listEnquiries } from '../supplierEnquiryService.js';
import { clientErrorAccess, listClientErrors } from '../clientErrorService.js';
import { listMine as myGoogleReviews, listAll as allGoogleReviews } from '../googleReviewService.js';
import { myTotals } from '../incentives/myStatement.js';
import { isMonth, monthOf } from '../incentives/months.js';
import { gtmRoleOf } from '../../config/staff.js';

/**
 * Sprocket's `team_work` tool: the work lists each team's panel shows, read
 * AS the signed-in person through the very service the panel page calls, so
 * the service's own role checks decide what comes back. Where a panel route
 * adds a guard the service does not (site errors, Roav Points), it is
 * repeated here.
 *
 * Results are small: a count, then at most LIST_CAP rows with the fields a
 * person would read out, customer first name only (no phone, email or
 * address), and a ref to the panel page for that row.
 */

const LIST_CAP = 8;

const isAdmin = (u) => u?.role === 'admin';
const teamOf = (u) => (u?.role === 'staff' && u.staff?.active === true ? u.staff.team : null);
const isHead = (u) => teamOf(u) && u.staff.isHead === true;

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const custName = (c) => firstName(typeof c === 'string' ? c : c?.name);
const dateOnly = (d) => {
  if (!d) return null;
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};
const clip = (s, max = 90) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The order page this viewer can open (mirrors Front-end lib/entityLinks.ts orderHref). */
export function orderHref(user, id) {
  if (!id) return null;
  if (isAdmin(user)) return `/admin/orders/${id}`;
  const team = teamOf(user);
  if (team === 'marketing') return `/team/marketing/orders/${id}`;
  if (team === 'sales' && gtmRoleOf(user) !== 'head') return `/team/sales/orders/${id}`;
  return `/team/orders/${id}`;
}

const link = (refs, href, label) => (href ? { ref: refs.add({ href, label }) } : {});
const countOf = (page, rows) => (page?.summary?.count != null
  ? { count: page.summary.count, ...(page.summary.capped ? { atLeast: true } : {}) }
  : { count: rows.length, ...(page?.nextCursor || page?.nextAfter ? { more: true, note: 'More than shown; the panel list has them all.' } : {}) });

// ── GTM ─────────────────────────────────────────────────────────────────────

async function quotations(user, input, { refs }) {
  const status = ['open', 'on_hold', 'accepted', 'cancelled', 'approval'].includes(input.status) ? input.status : 'open';
  const page = await listQuotations(user, { status, ...(input.search ? { q: input.search } : {}) });
  const rows = page.quotations || [];
  return {
    list: 'quotations', status, scope: page.scope === 'team' ? 'whole GTM team' : 'yours',
    ...countOf(page, rows),
    ...(page.summary?.total != null ? { totalRupees: page.summary.total } : {}),
    items: rows.slice(0, LIST_CAP).map((q) => ({
      ...link(refs, `/team/sales/quotations/${q.id}`, `Quotation ${q.number}`),
      number: q.number,
      customer: custName(q.customer),
      amountRupees: q.totalAmount,
      status: q.status,
      validUntil: dateOnly(q.validUntil),
      ...(q.hold?.until ? { onHoldUntil: dateOnly(q.hold.until) } : {}),
      ...(page.scope === 'team' && q.salesPerson ? { seller: firstName(q.salesPerson) } : {}),
    })),
  };
}

async function salesOrders(user, input, { refs }) {
  if (isAdmin(user)) return { notAllowed: true, message: 'The admin sees every order in the admin Orders page; use the orders summary for counts.' };
  const paid = ['paid', 'unpaid'].includes(input.status) ? input.status : 'unpaid';
  const view = input.status === 'on_hold' ? 'on_hold' : 'active';
  const page = await listSalesOrders(user, { view, ...(view === 'active' ? { paid } : {}), ...(input.search ? { q: input.search } : {}) });
  const rows = page.orders || [];
  return {
    list: 'sales orders', status: view === 'on_hold' ? 'on hold' : paid, scope: page.scope === 'team' ? 'whole GTM team' : 'yours',
    ...countOf(page, rows),
    items: rows.slice(0, LIST_CAP).map((o) => ({
      ...link(refs, orderHref(user, o.id), `Order ${o.orderNumber}`),
      order: o.orderNumber,
      customer: custName(o.customer),
      amountRupees: o.totalAmount,
      payment: o.paymentStatus,
      step: o.workflowSummary || o.workflowStage || null,
      ...(o.linkState ? { paymentLink: o.linkState } : {}),
      ...(o.bankTransferPending ? { bankTransferWaitingForAccounts: true } : {}),
      ...(o.hold?.until ? { onHoldUntil: dateOnly(o.hold.until) } : {}),
      created: dateOnly(o.createdAt),
    })),
  };
}

async function bankTransfers(user, input, { refs }) {
  const status = ['pending', 'confirmed', 'rejected', 'withdrawn', 'all'].includes(input.status) ? input.status : 'pending';
  const page = await listBankTransfers(user, { status, ...(input.search ? { q: input.search } : {}) });
  const rows = page.transfers || [];
  return {
    list: 'bank transfers', status: status === 'pending' ? 'waiting for Accounts to confirm' : status,
    ...countOf(page, rows),
    ...(page.summary?.total != null ? { totalRupees: page.summary.total } : {}),
    items: rows.slice(0, LIST_CAP).map((t) => ({
      ...link(refs, `/team/bank-transfers?status=${status}&q=${encodeURIComponent(t.orderNumber || '')}`, `Transfer for ${t.orderNumber}`),
      order: t.orderNumber,
      customer: custName(t.customer),
      amountRupees: t.amount,
      paidOn: dateOnly(t.paidOn),
      status: t.statusLabel || t.status,
      seller: firstName(t.salesPerson),
    })),
  };
}

async function payLater(user, input, { refs }) {
  const view = input.status === 'paid' ? 'paid' : 'due';
  const page = await listPayLater(user, { view });
  const rows = page.orders || [];
  return {
    list: 'pay later', status: view === 'due' ? 'money still owed' : 'paid',
    ...(page.summary ? { count: page.summary.count, owedRupees: page.summary.owed, overdue: page.summary.overdue } : countOf(page, rows)),
    items: rows.slice(0, LIST_CAP).map((o) => ({
      ...link(refs, orderHref(user, o.id), `Order ${o.orderNumber}`),
      order: o.orderNumber,
      customer: custName(o.customer),
      amountRupees: o.amount,
      dueOn: dateOnly(o.payLater?.dueAt),
      ...(o.payLater?.overdueDays ? { overdueDays: o.payLater.overdueDays } : {}),
      seller: firstName(o.salesPerson),
    })),
  };
}

async function roavPoints(user, input, { refs }) {
  const month = isMonth(input.month || '') ? input.month : monthOf(new Date());
  // The route always uses the caller's own key: never anyone else's statement.
  const t = await myTotals(month, `u:${user._id}`);
  return {
    list: 'my Roav Points', month,
    ...link(refs, '/team/roav-points', 'My Roav Points'),
    points: t.points,
    bonusPoints: t.bonusPoints,
    reviewPoints: t.reviewPoints,
    reversedPoints: t.reversedPoints,
    countedOrders: t.orders,
    reversedOrders: t.reversedOrders,
    orderValueRupeesExGst: t.orderValue,
    ordersStillPending: t.pendingOrders,
    note: 'The payout slab and money are on the Roav Points page.',
  };
}

async function googleReviews(user, input, { refs }) {
  const status = ['pending', 'verified', 'rejected', 'all'].includes(input.status) ? input.status : 'pending';
  const reviewer = isAdmin(user) || (teamOf(user) === 'marketing' && isHead(user));
  const page = reviewer ? await allGoogleReviews(user, { status, limit: LIST_CAP }) : await myGoogleReviews(user, { status, limit: LIST_CAP });
  const rows = page.reviews || [];
  return {
    list: reviewer ? 'Google reviews to check' : 'my Google reviews', status,
    count: reviewer && page.pendingCount != null && status === 'pending' ? page.pendingCount : rows.length,
    ...(page.nextCursor ? { more: true } : {}),
    ...link(refs, '/team/google-reviews', 'Google reviews'),
    items: rows.map((r) => ({
      customer: firstName(r.customerName),
      order: r.orderNumber || null,
      status: r.status,
      stars: r.stars ?? r.claimedStars ?? null,
      points: r.points || 0,
      ...(reviewer ? { sentBy: firstName(r.submittedBy?.name) } : {}),
      ...(r.status === 'rejected' && r.reason ? { reason: clip(r.reason) } : {}),
      sentOn: dateOnly(r.createdAt),
    })),
  };
}

// ── order work queues (procurement, decisions, refunds, deliveries) ─────────

const QUEUE_PAGE = {
  procurement: '/team/procurement', decisions: '/team/decisions', refunds: '/team/refunds', deliveries: '/team/deliveries',
};

async function workQueue(user, queue, input, { refs }) {
  const eta = ['overdue', 'due_today'].includes(input.status) ? input.status : undefined;
  const page = await listQueue(user, queue, { ...(eta ? { eta } : {}), ...(input.search ? { q: input.search } : {}) });
  const rows = page.orders || [];
  const href = (o) => (isAdmin(user) ? `/admin/orders/${o.id}` : `${QUEUE_PAGE[queue]}?order=${o.id}`);
  return {
    list: `${queue} work list`, ...(eta ? { status: eta.replace('_', ' ') } : {}),
    count: rows.length,
    ...(page.nextCursor ? { more: true, note: 'More than shown; the panel list has them all.' } : {}),
    items: rows.slice(0, LIST_CAP).map((o) => ({
      ...link(refs, href(o), `Order ${o.orderNumber}`),
      order: o.orderNumber,
      customer: custName(o.customer),
      city: o.city || null,
      needs: clip(o.summary || (o.needs || []).join(', '), 80) || null,
      items: (o.lines || []).slice(0, 3).map((l) => clip(l.name, 50)),
      ...(o.eta ? { parcelDue: dateOnly(o.eta.earliest), ...(o.eta.overdue ? { parcelOverdue: true } : {}), ...(o.eta.missing ? { noDeliveryDate: true } : {}) } : {}),
      waitingSince: dateOnly(o.enteredAt || o.listDate),
    })),
  };
}

// ── returns ─────────────────────────────────────────────────────────────────

async function returns(user, input, { refs }) {
  const counts = await countsFor(user);
  const queue = input.queue && /^[a-z_]{2,20}$/.test(input.queue) ? input.queue : null;
  if (!queue) {
    return {
      list: 'returns',
      queues: counts.map((c) => ({ ...link(refs, c.href, c.label), name: c.label, count: c.count })),
      note: 'Ask for one queue to see its returns.',
    };
  }
  const page = await listReturns(user, { queue, ...(input.search ? { q: input.search } : {}) });
  const rows = page.returns || [];
  const base = isAdmin(user) ? '/admin/returns-workflow' : '/team/returns';
  return {
    list: `returns: ${queue}`,
    ...countOf(page, rows),
    items: rows.slice(0, LIST_CAP).map((r) => ({
      ...link(refs, `${base}?tab=${queue}&q=${r.ref}`, `Return ${r.ref}`),
      return: r.ref,
      order: r.orderNumber,
      customer: custName(r.customer),
      step: r.stage || r.status,
      ...(r.refund?.amount != null ? { refundRupees: r.refund.amount, refund: r.refund.status } : {}),
      ageDays: r.ageDays,
    })),
  };
}

// ── accounts ────────────────────────────────────────────────────────────────

async function gstInvoices(user, input, { refs }) {
  const show = input.status === 'unsent' ? 'unsent' : 'missing';
  const page = await gstPending(user, { show });
  const rows = page.orders || [];
  return {
    list: show === 'missing' ? 'dispatched orders with no GST invoice yet' : 'GST invoices uploaded but not sent',
    ...countOf(page, rows),
    items: rows.slice(0, LIST_CAP).map((o) => ({
      ...link(refs, `/team/gst-invoices?show=${show}&focus=${o.orderId}`, `Order ${o.orderRef}`),
      order: o.orderRef,
      customer: custName(o.customer),
      amountRupees: o.total,
      dispatched: dateOnly(o.dispatchedAt),
      ...(o.lastSendFailed ? { lastSendFailed: true } : {}),
    })),
  };
}

// ── procurement ─────────────────────────────────────────────────────────────

async function supplierEnquiries(user, input, { refs }) {
  const status = ['open', 'sent', 'replied', 'closed'].includes(input.status) ? input.status : 'open';
  const page = await listEnquiries(user, { status, ...(input.search ? { q: input.search } : {}) });
  const rows = page.enquiries || [];
  return {
    list: 'supplier enquiries', status,
    ...countOf(page, rows),
    items: rows.slice(0, LIST_CAP).map((e) => ({
      ...link(refs, `/team/supplier-enquiries/${e.id}`, `Enquiry ${e.ref}`),
      enquiry: e.ref,
      items: (e.items || []).map((i) => clip(i.name, 50)),
      suppliersAsked: e.supplierCount,
      suppliersReplied: e.repliedCount,
      neededBy: dateOnly(e.neededBy),
      status: e.status,
    })),
  };
}

// ── developer (and marketing, read only) ────────────────────────────────────

async function siteErrors(user, input, { refs }) {
  // The route's own guard (routes/clientErrors.js withAccess), repeated: the service trusts `access`.
  const access = clientErrorAccess(user);
  if (!access) return { notAllowed: true, message: 'Website errors are for the Developer team (and Marketing for payment and checkout).' };
  const status = ['open', 'resolved', 'noise'].includes(input.status) ? input.status : 'open';
  const page = await listClientErrors({ status, ...(input.search ? { q: input.search } : {}) }, access);
  const rows = page.errors || [];
  const href = isAdmin(user) || teamOf(user) === 'developer' ? '/team/site-errors' : '/team/marketing/site-errors';
  return {
    list: 'website errors', status,
    count: rows.length,
    ...(page.nextCursor ? { more: true } : {}),
    ...link(refs, isAdmin(user) ? '/admin/site-errors' : href, 'Website errors'),
    items: rows.slice(0, LIST_CAP).map((e) => ({
      where: clip(`${e.feature || ''}${e.step ? ` / ${e.step}` : ''}`, 60),
      message: clip(e.message, 120),
      page: clip(e.path, 80),
      timesSeen: e.count,
      lastSeen: dateOnly(e.lastSeenAt),
    })),
  };
}

// ── registry ────────────────────────────────────────────────────────────────

const LISTS = {
  quotations,
  sales_orders: salesOrders,
  bank_transfers: bankTransfers,
  pay_later: payLater,
  roav_points: roavPoints,
  google_reviews: googleReviews,
  procurement: (u, i, c) => workQueue(u, 'procurement', i, c),
  customer_decisions: (u, i, c) => workQueue(u, 'decisions', i, c),
  refunds: (u, i, c) => workQueue(u, 'refunds', i, c),
  deliveries: (u, i, c) => workQueue(u, 'deliveries', i, c),
  returns,
  gst_invoices: gstInvoices,
  supplier_enquiries: supplierEnquiries,
  site_errors: siteErrors,
};
export const TEAM_WORK_LISTS = Object.freeze(Object.keys(LISTS));

/** A service said no (403/404/400) — a normal answer the model explains kindly. */
function refusal(err) {
  const code = err?.statusCode;
  if (code === 403) return { notAllowed: true, message: 'This list is outside your access in the panel.' };
  if (code === 404) return { notFound: true };
  if (code === 400) return { badInput: true, message: err.message };
  throw err;
}

export async function teamWork(user, input, ctx) {
  const run = LISTS[input.list];
  if (!run) return { badInput: true, message: 'Unknown list.' };
  try { return await run(user, input, ctx); } catch (err) { return refusal(err); }
}
