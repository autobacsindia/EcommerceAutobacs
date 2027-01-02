/**
 * "Supplier ships now, we pay later" (owner, 2027-01-02).
 *
 * A supplier payment normally holds its items until the admin has paid it. When the
 * supplier agrees to send the goods first, procurement says so on the payment request,
 * and its items move from "Payment Pending" to "Ordered From Supplier — not paid yet"
 * and dispatch as usual.
 *
 * What does NOT change: the payment request. It IS the debt — same number, same amount,
 * still approved, still in the admin's "To pay" list until it is paid, exactly once. No
 * bill and no second record is made, and nothing here counts as paid.
 *
 *   - Accounts must have approved the payment first (approved, or approved and on hold).
 *   - Procurement (who spoke to the supplier) or the admin decides.
 *   - It can be taken back until the goods leave.
 *   - Made-to-order items paid in parts go through their deal, never through here.
 *
 * The request and the order lines are written in one transaction, each a compare-and-set,
 * so a double click or two people at once change them once.
 */
import AppError from '../utils/AppError.js';
import auditLogger from './auditLogger.js';
import paymentRequestRepository from '../repositories/paymentRequestRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import {
  revIs, entry, tellChat, what, get as getRequest, awaitsOnlyPayment, linesOf, mayChoosePayLater, PAY_LATER_STATUSES,
} from './paymentRequestService.js';
import { refreshWorkflowOpen, workflowEvent, writeLineParts, WORKFLOW_RACE } from './teamWorkflowService.js';
import { workflowView, goodsLeft } from '../utils/teamWorkflow.js';
import { partPayLater } from '../utils/supplierParts.js';
import { istDay, parseEtaDay, addDays, formatEtaDay } from '../utils/parcelEta.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const MAX_NOTE = 300;
const MAX_PAY_BY_DAYS = 365; // a typo guard on the year

/** The agreed day, or '' when none was given. */
function cleanPayBy(value) {
  if (value == null || String(value).trim() === '') return '';
  const day = parseEtaDay(value);
  if (!day) throw fail('Enter the pay-by date as a real date, or leave it empty.', 400);
  const today = istDay();
  if (day < today) throw fail('The pay-by date is already past.', 400);
  if (day > addDays(today, MAX_PAY_BY_DAYS)) throw fail('The pay-by date is more than a year away — check the year.', 400);
  return day;
}

/** The request and its order, after the checks both directions share. */
async function load(actor, id) {
  await getRequest(actor, id); // 404s a request this person may not see
  if (!mayChoosePayLater(actor)) throw fail('Only procurement (or the admin) decides this with the supplier.', 403);
  const r = await paymentRequestRepository.findById(id);
  if (r.kind !== 'supplier' || !r.order) throw fail('This is only for a supplier payment on an order.', 400);
  const order = await orderRepository.findForWorkflow(idOf(r.order));
  const view = order && workflowView(order);
  if (!view) throw fail('Order not found in the team workflow.', 404);
  return { r, order, view };
}

/** Write the choice on the request and on every line (or part) it pays for: all or nothing. */
async function write(actor, r, view, { from, filter, payLater, history, action, lineNote }) {
  const on = Boolean(payLater);
  const at = payLater?.at ?? null;
  const updated = await paymentRequestRepository.inTransaction(async (session) => {
    const next = await paymentRequestRepository.transitionInSession(r._id, from, filter, { payLater }, history, {}, session);
    if (!next) throw fail('This payment just changed. Refresh and look again.', 409);
    for (const line of linesOf(view, r)) {
      const evt = workflowEvent(actor, action, { itemId: line.itemId, note: lineNote });
      let order;
      if (line.split) {
        const parts = partPayLater(line.parts, { partId: r.partId, ref: r.number, on }, at ?? undefined);
        order = parts && await writeLineParts(idOf(r.order), line.itemId, line, parts, {}, evt, session);
      } else {
        order = await orderRepository.updateWorkflowLineIf(
          idOf(r.order), line.itemId,
          { supplierPaymentAt: line.supplierPaymentAt, supplierPaymentRef: r.number, supplierPayLaterAt: line.supplierPayLaterAt || null },
          on ? { set: { supplierPayLaterAt: at } } : { unset: ['supplierPayLaterAt'] },
          evt, session,
        );
      }
      if (!order) throw fail(WORKFLOW_RACE, 409);
    }
    return next;
  });
  await refreshWorkflowOpen(idOf(r.order)).catch((err) => console.error('[PayLater] could not refresh the order queue:', err.message));
  return updated;
}

/** The supplier ships first: its items may be dispatched, and the payment stays owed. */
export async function choose(actor, id, { note, payBy } = {}, req) {
  const { r, order, view } = await load(actor, id);
  const day = cleanPayBy(payBy);
  const said = String(note || '').trim().replace(/\s+/g, ' ').slice(0, MAX_NOTE);
  if (r.deal) throw fail('This item is made to order and paid in parts, so its payments follow the supplier deal.', 409);
  if (r.payLater?.at) throw fail(`${r.number} is already marked "ships now, we pay later".`, 409);
  if (r.status === 'submitted') throw fail(`Accounts must approve ${r.number} first. Then the supplier can ship before it is paid.`, 409);
  if (!PAY_LATER_STATUSES.includes(r.status)) throw fail(`${r.number} is ${r.status} — there is nothing left to pay later.`, 409);
  if (goodsLeft(order, r.itemIds, r.partId) || !awaitsOnlyPayment(view, r, { payLater: false })) {
    throw fail('These items are not waiting for this payment any more. Refresh the order.', 409);
  }

  const words = [day && `pay by ${formatEtaDay(day)}`, said].filter(Boolean).join(' — ');
  const updated = await write(actor, r, view, {
    from: PAY_LATER_STATUSES, filter: { payLater: null, ...revIs(r.rev) },
    payLater: { at: new Date(), by: actor._id, byName: actor.name || '', note: said, payBy: day },
    history: entry(actor, 'pay_later', words), action: 'pay_later', lineNote: [r.number, words].filter(Boolean).join(' · '),
  });
  auditLogger.logAction(req, 'UPDATE', 'PaymentRequest', idOf(r._id), { change: 'supplier ships before payment', payBy: day });
  await tellChat(updated, 'pay_later', `🚚 ${updated.payee?.name || 'The supplier'} ships before we pay: ${what(updated)}. Still to be paid${day ? ` by ${formatEtaDay(day)}` : ''} — ${actor.name || 'Procurement'} agreed it with the supplier.${said ? ` “${said}”` : ''}`, { mentionAdmins: true });
  return getRequest(actor, id);
}

/** Taken back before the goods leave: the items wait for the payment again. */
export async function undo(actor, id, req) {
  const { r, order, view } = await load(actor, id);
  if (!r.payLater?.at) throw fail(`${r.number} is not marked "ships now, we pay later".`, 409);
  if (goodsLeft(order, r.itemIds, r.partId)) throw fail('The supplier has already shipped this, so it can no longer be taken back. The payment is still to be paid.', 409);
  if (!awaitsOnlyPayment(view, r, { payLater: true })) throw fail('These items have moved on. Refresh the order.', 409);

  const updated = await write(actor, r, view, {
    from: ['submitted', ...PAY_LATER_STATUSES], filter: { 'payLater.at': r.payLater.at },
    payLater: null,
    history: entry(actor, 'pay_later_undone'), action: 'pay_later_undone', lineNote: r.number,
  });
  auditLogger.logAction(req, 'UPDATE', 'PaymentRequest', idOf(r._id), { change: 'supplier ships before payment: taken back' });
  await tellChat(updated, 'pay_later_undone', `↩️ ${actor.name || 'Procurement'} took back "ships now, we pay later" on ${what(updated)}. The items wait for the payment again.`);
  return getRequest(actor, id);
}
