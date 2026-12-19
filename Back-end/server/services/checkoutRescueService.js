/**
 * Checkout rescue (owner-approved 2026-12-19): the customers whose WEBSITE payment
 * failed, expired or was cancelled and who have not paid since — one row per phone,
 * biggest attempt first — and a one-click "send a fresh payment link on WhatsApp".
 *
 * Nothing new is invented for the money; every step reuses an existing path:
 *   the list      Lead signals payment_failed / payment_pending / payment_cancelled
 *                 (leadSyncService, hourly leadSweepService)
 *   the order     a NEW sales order (salesOrderService.createSalesOrder) priced from
 *                 TODAY's catalogue by priceSalesLines — the old order's numbers and
 *                 anything the client sends are never used. The old web order is left
 *                 as it is (it is expired or failed; reviving it would fight the sweep).
 *                 The salesperson who sends is `salesUser`, so a paid rescue counts for
 *                 them exactly like any sales order (owner: yes, credit the sender).
 *   the payment   that order's Razorpay payment link. It is paid only by the verified
 *                 `payment_link.paid` webhook, which also marks the lead won (crmLeadId).
 *   the message   the order's `checkout_rescue` WhatsApp event
 *                 (orderWhatsAppService.sendOrderWhatsApp): an approved TEMPLATE, never
 *                 free text and never AI — so the 24-hour window does not matter — with
 *                 its checks: consent, STOP, practice mode, test numbers, daily cap, and
 *                 a claim-first key so a retry sends once.
 *
 * At most one send per customer per RESCUE_GAP_DAYS: models/CheckoutRescue.js, keyed
 * by phone on `_id`, claimed atomically before anything is created.
 *
 * Who: everyone who sees GTM leads sees the queue (phone numbers only for the person
 * following up, the GTM head and admin — as on the leads sheet). Sending makes an
 * order, so it needs a GTM seller (config/staff.js canSell). Sending takes the lead
 * for the sender if nobody has it; somebody else's lead is theirs to send.
 */

import AppError from '../utils/AppError.js';
import checkoutRescueRepository from '../repositories/checkoutRescueRepository.js';
import leadRepository from '../repositories/leadRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import salesRepRepository from '../repositories/salesRepRepository.js';
import notificationLogRepository from '../repositories/notificationLogRepository.js';
import auditLogger from './auditLogger.js';
import { canViewLeads } from './teamLeadService.js';
import { priceSalesLines, createSalesOrder } from './salesOrderService.js';
import { sendOrderWhatsApp, enqueueOrderWhatsApp } from './whatsapp/orderWhatsAppService.js';
import { isOptedOut, optedOutAmong } from './whatsapp/optOutService.js';
import { recordLeadTaken, recordMessageSent } from './salesActivityService.js';
import { getWhatsAppConfig } from '../config/whatsapp.js';
import { canSell, gtmRoleOf } from '../config/staff.js';
import { OPEN_LEAD_STATUSES } from '../config/leadConstants.js';
import { isObjectId } from '../utils/listQuery.js';
import { normalizePhone, toE164India } from '../utils/identity.js';
import { phoneVariants } from '../utils/profileUpdate.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const DAY_MS = 24 * 3_600_000;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** The signals that mean "tried to pay on the website and did not". */
export const RESCUE_SOURCES = Object.freeze(['payment_failed', 'payment_pending', 'payment_cancelled']);
/** How far back an attempt counts (owner: 30 days). */
export const RESCUE_LOOKBACK_DAYS = 30;
/** At most one fresh link per customer this often (owner: every 3 days). */
export const RESCUE_GAP_DAYS = 3;
export const RESCUE_PAGE_SIZE = 20;
/** A send that has said "creating" this long died half-way; a new send may look again. */
export const RESCUE_STALE_MS = 15 * 60 * 1000;
/** The WhatsApp event (config/whatsapp.js OPTIONAL_TEMPLATE_ENV). */
export const RESCUE_EVENT = 'checkout_rescue';

const REASON_LABEL = {
  payment_failed: 'Payment failed',
  payment_pending: 'Left at payment',
  payment_cancelled: 'Cancelled the payment',
};

const isAdmin = (u) => u?.role === 'admin';
const isGtmHead = (u) => gtmRoleOf(u) === 'head';

function assertView(actor) {
  if (!canViewLeads(actor)) throw fail('Only the GTM team can see this list.', 403);
}

/** Every way the number may be stored on an order (orders are matched by exact string). */
const spellingsOf = (ten) => [...phoneVariants(ten), `${ten.slice(0, 5)} ${ten.slice(5)}`, `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`];

const formatRupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const istDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

// ── cursor (amount desc, phone asc) ──────────────────────────────────────────

const encodeCursor = (row) => Buffer.from(JSON.stringify([row.amount, row._id])).toString('base64url');
function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const [amount, phone] = JSON.parse(Buffer.from(String(cursor), 'base64url').toString());
    if (!Number.isFinite(amount) || typeof phone !== 'string' || !/^\d{7,10}$/.test(phone)) return null;
    return { amount, phone };
  } catch { return null; }
}

// ── reading rows ─────────────────────────────────────────────────────────────

/**
 * Turn aggregated rows into customers that can actually be rescued: only attempts on a
 * WEBSITE order that is still unpaid count (a sales order made by an earlier rescue is
 * not a new attempt), and a customer who has paid for any order since is dropped.
 * Bounded: one page of rows, three batched reads.
 */
async function judgeRows(rows, now) {
  const refs = [...new Set(rows.flatMap((r) => r.attempts.map((a) => String(a.ref))))];
  const orders = await orderRepository.findRescueSources(refs);
  const kept = [];
  for (const row of rows) {
    const attempts = row.attempts
      .map((a) => ({ ...a, order: orders.get(String(a.ref)) }))
      .filter((a) => a.order && a.order.source === 'web' && !a.order.salesUser
        && a.order.paymentStatus !== 'paid' && a.order.paymentStatus !== 'refunded');
    if (!attempts.length) continue;
    // The attempt the row is about: the biggest, the newest among equals.
    attempts.sort((x, y) => (Number(y.total) || 0) - (Number(x.total) || 0) || new Date(y.at) - new Date(x.at));
    kept.push({ phone: row._id, attempts, best: attempts[0], lastAt: attempts.reduce((m, a) => (a.at > m ? a.at : m), attempts[0].at) });
  }
  if (!kept.length) return [];

  const phones = {};
  const userIds = {};
  for (const k of kept) {
    const since = k.attempts.reduce((m, a) => (a.at < m ? a.at : m), k.attempts[0].at);
    phones[k.phone] = { since, spellings: spellingsOf(k.phone) };
    userIds[k.phone] = [...new Set(k.attempts.map((a) => idOf(a.order.user)).filter(Boolean))];
  }
  const [paid, rescues] = await Promise.all([
    orderRepository.paidSinceByPhone({ phones, userIds }),
    checkoutRescueRepository.findForPhones(kept.map((k) => k.phone)),
  ]);
  const rescueOf = new Map(rescues.map((r) => [r.phone, r]));
  const messages = await messageStatuses(rescues.filter((r) => r.order).map((r) => r.order));
  return kept
    .filter((k) => !paid.has(k.phone))
    .map((k) => ({ ...k, rescue: rescueOf.get(k.phone) || null, message: messages.get(idOf(rescueOf.get(k.phone)?.order)) || null, now }));
}

/** order id → { status, error, at } of its checkout_rescue WhatsApp (NotificationLog). */
async function messageStatuses(orderIds) {
  if (!orderIds.length) return new Map();
  const ids = orderIds.map((id) => `wa:${id}:${RESCUE_EVENT}`);
  const rows = await notificationLogRepository.find({ notificationId: { $in: ids } })
    .select('notificationId status errorMessage deliveryStatus updatedAt').lean();
  return new Map(rows.map((r) => [r.notificationId.split(':')[1], {
    status: r.status, delivery: r.deliveryStatus || null, error: r.errorMessage || null, at: r.updatedAt,
  }]));
}

const MESSAGE_WORDS = {
  success: 'WhatsApp sent',
  shadow: 'Practice mode: WhatsApp not actually sent',
  retrying: 'WhatsApp is being retried',
  failed: 'WhatsApp not sent',
  skipped: 'WhatsApp not sent',
};

/** Why `actor` cannot send to this customer right now, in plain words, or null. */
async function whyBlocked(k, actor, { cfg, owner, now, optedOut = null }) {
  if (!canSell(actor)) return 'Only GTM sellers can send a payment link.';
  if (!cfg) return 'WhatsApp sending is switched off.';
  // Practice mode would still make a real order and Razorpay link: not from this list.
  if (cfg.mode !== 'live') return 'WhatsApp is in practice mode, so nothing can be sent from here.';
  if (!cfg.templates[RESCUE_EVENT]) return 'The WhatsApp template is waiting for Meta approval. Call the customer for now.';
  if (k.best.order.whatsappOptIn !== true) return 'This customer did not tick "updates on WhatsApp" at checkout. Call them instead.';
  const to = toE164India(k.phone);
  if (!to) return 'No valid Indian mobile number. Call or e-mail instead.';
  if (owner && !owner.mine && !isAdmin(actor) && !isGtmHead(actor)) return `${owner.name} is following up on this customer.`;
  const r = k.rescue;
  if (r?.state === 'creating' && now - new Date(r.at) < RESCUE_STALE_MS) return `${r.byName || 'Someone'} is sending a link right now.`;
  if (r?.state === 'ready' && now - new Date(r.at) < RESCUE_GAP_DAYS * DAY_MS) {
    return `${r.byName || 'Someone'} sent a link on ${istDate(r.at)}. The next one is allowed on ${istDate(new Date(r.at).getTime() + RESCUE_GAP_DAYS * DAY_MS)}.`;
  }
  // A list page passes the page's STOP set (one read); a send checks its one number afresh.
  if (optedOut ? optedOut.has(to) : await isOptedOut(to)) return 'This customer replied STOP on WhatsApp. Call them instead.';
  return null;
}

/** Owners (SalesRep) of the rows' primary leads: id → { name, user }. One read. */
async function ownersOf(list) {
  const ids = [...new Set(list.map((k) => idOf(k.best.rep)).filter(Boolean))];
  if (!ids.length) return new Map();
  const reps = await salesRepRepository.find({ _id: { $in: ids } }, { select: 'name user', sort: { _id: 1 } });
  return new Map(reps.map((r) => [idOf(r._id), r]));
}

function ownerView(k, reps, actor) {
  const rep = k.best.rep ? reps.get(idOf(k.best.rep)) : null;
  if (!rep) return null;
  return { name: rep.name, mine: idOf(rep.user) === idOf(actor._id) };
}

async function shapeRow(k, actor, ctx) {
  const owner = ownerView(k, ctx.reps, actor);
  const seesPhone = isAdmin(actor) || isGtmHead(actor) || !!owner?.mine;
  const latest = k.attempts.reduce((m, a) => (new Date(a.at) > new Date(m.at) ? a : m), k.attempts[0]);
  const r = k.rescue;
  const blocked = await whyBlocked(k, actor, { cfg: ctx.cfg, owner, now: ctx.now, optedOut: ctx.optedOut });
  return {
    leadId: idOf(k.best.lead),
    name: k.best.name || k.best.order.shippingAddress?.fullName || 'Customer',
    phoneEnd: k.phone.slice(-4),
    phone: seesPhone ? k.phone : null,
    amount: Number(k.best.total) || 0,
    attempts: k.attempts.length,
    reason: REASON_LABEL[latest.type] || latest.type,
    lastAt: k.lastAt,
    items: (k.best.order.items || []).slice(0, 4).map((i) => ({ name: i.name || 'Item', variant: i.variantLabel || null, quantity: i.quantity })),
    followingUp: owner,
    rescue: r && r.state !== 'failed'
      ? {
        state: r.state, at: r.at, byName: r.byName, total: r.total, sends: r.sends || 0,
        nextAt: r.state === 'ready' ? new Date(new Date(r.at).getTime() + RESCUE_GAP_DAYS * DAY_MS) : null,
        message: k.message ? { ...k.message, words: MESSAGE_WORDS[k.message.status] || k.message.status } : null,
      }
      : r?.state === 'failed' ? { state: 'failed', at: r.at, byName: r.byName, note: r.note } : null,
    canSend: !blocked,
    blocked,
  };
}

/**
 * GET /staff/checkout-rescue?cursor= — one page of the queue, biggest attempt first.
 * Keyset-paged on (amount, phone); never skip. A page can hold fewer than
 * RESCUE_PAGE_SIZE rows when some customers turned out to have paid since.
 */
export async function listRescueQueue(actor, { cursor } = {}, { now = new Date() } = {}) {
  assertView(actor);
  const after = decodeCursor(cursor);
  const raw = await leadRepository.rescueRows({
    types: RESCUE_SOURCES,
    since: new Date(now.getTime() - RESCUE_LOOKBACK_DAYS * DAY_MS),
    openStatuses: OPEN_LEAD_STATUSES,
    after,
    limit: RESCUE_PAGE_SIZE + 1,
  });
  const pageRows = raw.slice(0, RESCUE_PAGE_SIZE);
  const judged = await judgeRows(pageRows, now);
  const cfg = getWhatsAppConfig(toE164India);
  const [reps, optedOut] = await Promise.all([
    ownersOf(judged),
    optedOutAmong(judged.map((k) => toE164India(k.phone))),
  ]);
  const ctx = { cfg, now, reps, optedOut };
  const rows = [];
  for (const k of judged) rows.push(await shapeRow(k, actor, ctx));
  return {
    rows,
    nextCursor: raw.length > RESCUE_PAGE_SIZE ? encodeCursor(pageRows[pageRows.length - 1]) : null,
    templateReady: !!cfg?.templates[RESCUE_EVENT],
    canSend: canSell(actor),
    lookbackDays: RESCUE_LOOKBACK_DAYS,
    gapDays: RESCUE_GAP_DAYS,
  };
}

/** The one customer behind `leadId`, judged afresh — what quote and send act on. */
async function loadCustomer(leadId, now) {
  if (!isObjectId(leadId)) throw fail('Customer not found.', 404);
  const phone = await leadRepository.phoneOf(leadId);
  const ten = normalizePhone(phone);
  if (!ten) throw fail('Customer not found.', 404);
  const raw = await leadRepository.rescueRows({
    types: RESCUE_SOURCES,
    since: new Date(now.getTime() - RESCUE_LOOKBACK_DAYS * DAY_MS),
    openStatuses: OPEN_LEAD_STATUSES,
    phone: ten,
    limit: 1,
  });
  const [k] = await judgeRows(raw, now);
  if (!k) throw fail('This customer is no longer on the list: they have paid since, or their failed payment is too old.', 409);
  return k;
}

/**
 * The fresh order's lines, priced NOW by the catalogue (priceSalesLines — the one
 * authority for sales orders), at full price: no offer, no old coupon. A line the
 * catalogue no longer sells stops the quote with a plain reason.
 */
async function priceFor(k) {
  const lines = (k.best.order.items || []).filter((i) => i.product && !i.custom);
  if (!lines.length) throw fail('This order has no catalogue products to price again. Use "New sales order" instead.', 422);
  try {
    return await priceSalesLines(lines.map((i) => ({ product: idOf(i.product), variantId: i.variantId ? idOf(i.variantId) : null, quantity: i.quantity })));
  } catch (err) {
    if (err?.statusCode === 400) {
      const why = /not found or not available/i.test(err.message) ? 'one of the products is no longer on sale' : err.message;
      throw fail(`No link can be made: ${why}. Call the customer to offer something else.`, 422);
    }
    throw err;
  }
}

const totalOf = (lines) => Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100;

/**
 * GET /staff/checkout-rescue/:leadId/quote — what a fresh link would ask for TODAY,
 * next to what the customer tried to pay. Writes nothing.
 */
export async function quoteRescue(actor, leadId, { now = new Date() } = {}) {
  assertView(actor);
  const k = await loadCustomer(leadId, now);
  const lines = await priceFor(k);
  const total = totalOf(lines);
  const previous = Number(k.best.total) || 0;
  return {
    total,
    previousTotal: previous,
    changed: Math.abs(total - previous) >= 0.01,
    lines: lines.map((l) => ({ name: l.name, variant: l.variantLabel || null, quantity: l.quantity, price: l.price })),
    note: 'Today\'s catalogue price. Delivery is free on sales orders; a coupon from the first try is not carried over.',
  };
}

/**
 * Take this customer's send slot: one at a time, one per RESCUE_GAP_DAYS. A failed
 * send, a send older than the gap, or a send stuck in "creating" past RESCUE_STALE_MS
 * may be taken over; anything else is refused.
 * @returns {Promise<{ claimed: boolean, prior: object|null }>} prior = the record as it was.
 */
function claimSlot(k, actor, now) {
  return checkoutRescueRepository.claim(k.phone, [
    { state: 'failed' },
    { state: 'ready', at: { $lt: new Date(now.getTime() - RESCUE_GAP_DAYS * DAY_MS) } },
    { state: 'creating', at: { $lt: new Date(now.getTime() - RESCUE_STALE_MS) } },
  ], {
    state: 'creating', at: now, by: actor._id, byName: actor.name || '',
    lead: k.best.lead, sourceOrder: k.best.order._id, order: null, total: null, note: '',
  });
}

/**
 * A send that died between "order made" and "recorded" (`prior` still says creating)
 * left an order with that lead on it, made by that salesperson after their claim. Find
 * it (the salesUser + createdAt index bounds the read) instead of making a second
 * payable link for the same customer.
 */
async function orphanOf(prior) {
  if (prior?.state !== 'creating' || !prior.lead) return null;
  const [o] = await orderRepository.find(
    { salesUser: prior.by, crmLeadId: prior.lead, createdAt: { $gte: new Date(prior.at) }, status: 'awaiting_payment', paymentStatus: 'pending' },
    { limit: 1, sort: { createdAt: -1 }, select: '_id paymentLinkUrl' },
  );
  return o?.paymentLinkUrl ? o : null;
}

/** Who follows up on the lead right now, as ownerView sees it. */
async function ownerNow(leadId, actor) {
  const lead = await leadRepository.teamDetail(leadId, 0);
  const rep = lead?.assignedRep;
  if (!rep) return null;
  return { name: rep.name, mine: idOf(rep.user) === idOf(actor._id) };
}

// Razorpay itself texts (and, with a real e-mail, mails) every payment link it makes,
// so a link always reaches the customer even when WhatsApp does not.
const BY_SMS = 'Razorpay has also sent them the link by SMS.';
const SEND_WORDS = {
  sent: { outcome: 'sent', message: 'Sent on WhatsApp with a fresh payment link.' },
  shadow: { outcome: 'not_sent', message: `WhatsApp is in practice mode, so it did not send. ${BY_SMS}` },
  'not-allowlisted': { outcome: 'not_sent', message: `Test mode: only the test numbers get WhatsApp messages. ${BY_SMS}` },
  'daily-limit': { outcome: 'not_sent', message: `Today's WhatsApp limit is used up. ${BY_SMS}` },
  'opted-out': { outcome: 'not_sent', message: `The customer replied STOP on WhatsApp, so it did not send. ${BY_SMS}` },
  'no-consent': { outcome: 'not_sent', message: `The customer did not agree to WhatsApp messages. ${BY_SMS}` },
  failed: { outcome: 'not_sent', message: `WhatsApp refused the message. ${BY_SMS}` },
};

/**
 * POST /staff/checkout-rescue/:leadId/send { expectedTotal }
 * Make the fresh order + link and send the template. `expectedTotal` is the total the
 * salesperson was SHOWN (the quote): the server prices again and, if the catalogue
 * moved in between, sends nothing and returns the new quote (409) — the salesperson
 * never sends a price they did not see. It is never used as a price.
 */
export async function sendRescue(actor, leadId, { expectedTotal } = {}, req = null, { now = new Date(), deps = {} } = {}) {
  assertView(actor);
  if (!canSell(actor)) throw fail('Only GTM sellers can send a payment link.', 403);
  const shown = Number(expectedTotal);
  if (!Number.isFinite(shown) || shown <= 0) throw fail('Check the price first, then send.', 400);

  const k = await loadCustomer(leadId, now);
  const cfg = getWhatsAppConfig(toE164India);
  const reps = await ownersOf([k]);
  const owner = ownerView(k, reps, actor);
  const blocked = await whyBlocked(k, actor, { cfg, owner, now });
  if (blocked) throw fail(blocked, 409);

  const lines = await priceFor(k);
  const total = totalOf(lines);
  if (Math.abs(total - shown) >= 0.01) {
    throw fail(`The price changed to ${formatRupees(total)} since you checked. Check it again before sending.`, 409);
  }

  // Nobody following up → it is the sender's now (the same compare-and-set as "Follow up").
  if (!owner) {
    const rep = await salesRepRepository.findOrCreateForUser(actor);
    const took = await leadRepository.claimForTeam(k.best.lead, { repId: rep._id, actorId: actor._id, openStatuses: OPEN_LEAD_STATUSES });
    if (took) await recordLeadTaken({ user: actor, source: 'lead', subjectId: idOf(k.best.lead), at: now });
    else {
      // Somebody clicked "Follow up" a moment before us.
      const again = await ownerNow(k.best.lead, actor);
      if (again && !again.mine && !isAdmin(actor) && !isGtmHead(actor)) throw fail(`${again.name} has just started following up on this customer.`, 409);
    }
  }

  const { claimed, prior } = await claimSlot(k, actor, now);
  if (!claimed) throw fail('Someone has just sent this customer a link. Refresh the list.', 409);

  let order = await orphanOf(prior);
  try {
    if (!order) {
      const src = k.best.order;
      const a = src.shippingAddress || {};
      const email = String(src.guestEmail || src.user?.email || '').trim();
      ({ order } = await createSalesOrder(actor, {
        customer: { name: a.fullName || k.best.name || '', email, phone: k.phone, whatsappOptIn: true },
        shippingAddress: {
          fullName: a.fullName, phone: a.phone || k.phone, houseNumber: a.houseNumber, landmark: a.landmark,
          addressLine1: a.addressLine1, addressLine2: a.addressLine2, city: a.city, state: a.state,
          postalCode: a.postalCode, country: a.country,
        },
      }, req, {
        leadId: k.best.lead, lineItems: lines, notePrefix: 'Checkout rescue: fresh payment link', landmarkOptional: true,
      }));
    }
  } catch (err) {
    await checkoutRescueRepository.update(k.phone, { state: 'creating', at: now }, { $set: { state: 'failed', note: String(err?.message || 'unknown error').slice(0, 300) } }).catch(() => {});
    if (err?.statusCode === 400) throw fail(`No link was made: ${err.message} Use "New sales order" to fix the details.`, 422);
    throw err;
  }
  const orderId = idOf(order._id ?? order.id);
  await checkoutRescueRepository.update(
    k.phone, { state: 'creating', at: now },
    { $set: { state: 'ready', order: orderId, total }, $inc: { sends: 1 } },
  );
  auditLogger.logAction(req, 'CREATE', 'Order', orderId, { via: 'checkout_rescue', sourceOrder: idOf(k.best.order._id), totalAmount: total, previousTotal: Number(k.best.total) || 0 });

  // The message: sent now so the salesperson sees what happened; a blip goes to the
  // queue, whose retries the claim-first key keeps to one message.
  const send = deps.sendOrderWhatsApp || sendOrderWhatsApp;
  let result;
  try {
    result = await send(orderId, RESCUE_EVENT);
  } catch (err) {
    enqueueOrderWhatsApp(orderId, RESCUE_EVENT);
    console.warn(`[CheckoutRescue] WhatsApp for order ${orderId} will be retried: ${err.message}`);
    return { outcome: 'retrying', message: `WhatsApp did not answer, so it will try again in a minute. ${BY_SMS}`, orderId, total };
  }
  const words = SEND_WORDS[result?.status] || { outcome: 'not_sent', message: `WhatsApp did not send (${result?.status}). ${BY_SMS}` };
  if (result?.status === 'sent') await recordMessageSent({ user: actor, phone: toE164India(k.phone), key: `rescue:${orderId}`, at: now });
  return { ...words, orderId, total };
}

export default { listRescueQueue, quoteRescue, sendRescue, RESCUE_SOURCES };
