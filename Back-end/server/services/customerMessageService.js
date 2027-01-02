/**
 * "Messages sent to customers" — the history page for the admin and the marketing team.
 *
 * Reads NotificationLog: one row per email or WhatsApp message to a customer, with
 * whether it was sent, failed or skipped, and why. Nothing here sends anything.
 *
 * Every read is bounded: the list is a keyset page (never skip), the counts are for
 * the chosen period, and the collection itself only holds 90 days (its TTL index).
 */

import mongoose from 'mongoose';
import notificationLogRepository from '../repositories/notificationLogRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import userRepository from '../repositories/userRepository.js';
import { and, escapeRegex, isObjectId, istDayStart, istRange, keysetPage, plainQuery } from '../utils/listQuery.js';
import { toE164India } from '../utils/identity.js';
import { stripOrderPrefix } from '../utils/orderRef.js';
import { EVENT_LABELS as WHATSAPP_EVENT_LABELS } from './whatsapp/whatsappStatusService.js';
import { orderRefOf } from './customerMessageLog.js';

const PAGE_SIZE = 50;
const MAX_SEARCH = 80;
/** How long the log keeps a row (models/NotificationLog.js TTL index). */
export const HISTORY_DAYS = 90;

export const MESSAGE_CHANNELS = Object.freeze(['email', 'whatsapp']);

/** Plain words for each kind of message, for the filter and the table. */
export const MESSAGE_TYPE_LABELS = Object.freeze({
  ...WHATSAPP_EVENT_LABELS,
  order_placed: 'Order placed',
  order_confirmed: 'Order confirmed',
  order_on_the_road: 'On the road',
  return_received: 'Return received',
  item_received: 'Return received',
  tracking_update: 'Tracking update',
  delivery_details_updated: 'Delivery details changed',
  review_request: 'Review request',
  missed_call_reply: 'Missed call, we will call back',
  spin_prize: 'Spin prize',
  back_in_stock: 'Back in stock',
  welcome: 'Welcome',
  account_verification: 'Verify email address',
  password_reset: 'Password reset link',
  password_changed: 'Password changed',
  order_claim_link: 'Claim your order link',
  support_reply: 'Support reply',
  other: 'Other',
});

/** What staff pick → what the row stores. */
const STATUS_QUERY = Object.freeze({
  sent: { status: 'success' },
  failed: { status: 'failed' },
  skipped: { status: 'skipped' },
  retrying: { status: 'retrying' },
  test: { status: 'shadow' },
});
export const MESSAGE_STATUSES = Object.freeze(Object.keys(STATUS_QUERY));
const STATUS_OF = Object.freeze({ success: 'sent', failed: 'failed', skipped: 'skipped', retrying: 'retrying', shadow: 'test' });

export const MESSAGE_SORTS = Object.freeze({
  newest: { field: 'createdAt', dir: -1, type: 'date' },
  oldest: { field: 'createdAt', dir: 1, type: 'date' },
});

// ── Filters ───────────────────────────────────────────────────────────────────

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const ymdIST = (date) => new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * The period asked for, as a createdAt range (India time), or null for "all".
 * One of, in this order: `day` (YYYY-MM-DD), `month` (YYYY-MM), `from`/`to`.
 */
export function periodRange(f) {
  if (f.day) {
    const r = istRange(f.day, f.day);
    if (r) return r;
  }
  const m = /^(\d{4})-(\d{2})$/.exec(f.month || '');
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    const start = istDayStart(`${m[1]}-${m[2]}-01`);
    const next = Number(m[2]) === 12 ? `${Number(m[1]) + 1}-01-01` : `${m[1]}-${String(Number(m[2]) + 1).padStart(2, '0')}-01`;
    return { $gte: start, $lt: istDayStart(next) };
  }
  return istRange(f.from, f.to);
}

/**
 * The customer box: an email address, a phone number, or part of a name.
 * An email or a phone is an exact match on an indexed field; only a name is a
 * "contains" match, and that runs inside the period the page is showing.
 */
export function customerClause(raw) {
  const q = String(raw ?? '').trim().slice(0, MAX_SEARCH);
  if (!q) return null;
  if (q.includes('@')) {
    const email = q.toLowerCase();
    return { $or: [{ recipient: email }, { customerEmail: email }] };
  }
  const digits = q.replace(/[\s()+-]/g, '');
  if (/^\d{7,15}$/.test(digits)) {
    const phone = toE164India(digits);
    // Not an Indian mobile: match it as typed rather than guessing a country.
    const values = phone ? [phone] : [q, digits];
    return { $or: [{ recipient: { $in: values } }, { customerPhone: { $in: values } }] };
  }
  return { customerName: new RegExp(escapeRegex(q), 'i') };
}

/** The order box: AB-1A2B3C4D, 1A2B3C4D, or the order's full id. */
export function orderClause(raw) {
  const q = String(raw ?? '').trim().slice(0, 40);
  if (!q) return null;
  if (isObjectId(q)) return { orderId: new mongoose.Types.ObjectId(q) };
  const tail = stripOrderPrefix(q.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  // Nothing an order reference could be: match nothing, rather than everything.
  if (!/^[0-9A-F]{8}$/.test(tail)) return { orderRef: '(no such order)' };
  return { orderRef: `AB-${tail}` };
}

// ── Rows ──────────────────────────────────────────────────────────────────────

/** Technical failure text → words a non-technical reader can act on. */
const REASON_RULES = [
  [/invalid recipient email/i, 'The email address is not a valid address.'],
  [/not enabled|switched off/i, 'Email sending is switched off on this server.'],
  [/internal company account/i, 'This is a staff login with no real mailbox, so no email is sent to it.'],
  [/careers mailbox/i, 'The careers mailbox only receives job emails.'],
  [/EMAIL_REDIRECT_TO/i, 'The test-server email redirect is set up wrongly.'],
  [/timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND|network/i, 'The provider could not be reached (network problem). It is tried again automatically.'],
  [/\b(401|403)\b|unauthori[sz]ed|invalid token|api key/i, 'The provider refused our login (key or token problem). Tell the developer team.'],
  [/\b429\b|rate limit|too many/i, 'The provider said we are sending too fast. It is tried again automatically.'],
  [/template/i, 'The message template was refused (not approved, or its name is wrong).'],
  [/bounce|inactive|does not exist|mailbox|undeliverable/i, 'The address or number does not accept messages.'],
];

/**
 * The reason shown for a row that was not sent. WhatsApp skip reasons are already
 * written in plain words (orderWhatsAppService SKIP_REASONS) and pass through.
 * @returns {{reason: string|null, detail: string|null}} `detail`: the provider's own words
 */
export function plainReason(row, state) {
  if (state === 'sent' || state === 'test') return { reason: null, detail: null };
  const raw = String(row.errorMessage || '').trim();
  if (!raw) {
    return { reason: state === 'retrying' ? 'Not sent yet. It is being tried again.' : 'No reason was recorded.', detail: null };
  }
  if (state === 'skipped' && row.type === 'whatsapp') return { reason: raw, detail: null };
  const hit = REASON_RULES.find(([re]) => re.test(raw));
  if (hit) return { reason: hit[1], detail: raw };
  const lead = row.type === 'whatsapp' ? 'WhatsApp did not accept it' : 'The email was not accepted';
  return { reason: `${lead}: ${raw}`, detail: null };
}

const idOf = (v) => (v ? String(v._id || v) : null);

/** One log row → what the page shows. `orders` / `users` fill rows written before the snapshot existed. */
export function shapeMessage(row, { orders = new Map(), users = new Map() } = {}) {
  // A WhatsApp message the provider accepted and later reported undelivered is a failure.
  const state = row.status === 'success' && row.deliveryStatus === 'failed' ? 'failed' : (STATUS_OF[row.status] || 'failed');
  const order = row.orderId ? orders.get(String(row.orderId)) : null;
  const user = (row.userId && users.get(String(row.userId))) || (order?.user && users.get(idOf(order.user))) || null;
  const isEmail = row.type === 'email';
  const { reason, detail } = plainReason(row, state);
  return {
    id: String(row._id),
    at: row.createdAt,
    updatedAt: row.updatedAt || row.createdAt,
    channel: row.type,
    type: row.event,
    typeLabel: MESSAGE_TYPE_LABELS[row.event] || row.event,
    status: state,
    // WhatsApp only: accepted | sent | delivered | read | failed
    delivery: row.deliveryStatus || null,
    reason,
    detail,
    attempts: row.attemptCount || 1,
    to: row.recipient && row.recipient !== '(none)' ? row.recipient : null,
    // The email subject, or the WhatsApp template name. Never a body.
    about: (isEmail ? row.metadata?.subject : row.metadata?.template) || null,
    customer: {
      id: idOf(row.userId) || idOf(order?.user) || null,
      name: row.customerName || order?.shippingAddress?.fullName || user?.name || null,
      email: row.customerEmail || user?.email || order?.guestEmail || (isEmail ? row.recipient : null) || null,
      phone: row.customerPhone || (isEmail ? (order?.shippingAddress?.phone || user?.phone) : row.recipient) || null,
    },
    order: row.orderId ? { id: String(row.orderId), ref: row.orderRef || orderRefOf(row.orderId) } : null,
  };
}

/** Rows written before the customer details were copied onto the row: read them once per page. */
async function lookups(rows) {
  const need = rows.filter((r) => !r.customerName);
  const orderIds = [...new Set(need.map((r) => r.orderId).filter(Boolean).map(String))];
  const orderList = orderIds.length ? await orderRepository.findForMessageHistory(orderIds) : [];
  const orders = new Map(orderList.map((o) => [String(o._id), o]));
  const userIds = [...new Set([
    ...need.map((r) => r.userId).filter(Boolean).map(String),
    ...orderList.map((o) => idOf(o.user)).filter(Boolean),
  ])];
  const userList = userIds.length ? await userRepository.findForMessageHistory(userIds) : [];
  return { orders, users: new Map(userList.map((u) => [String(u._id), u])) };
}

// ── The page ──────────────────────────────────────────────────────────────────

/**
 * @param {object} rawQuery - channel, status, type, q (customer), order, day, month,
 *   from, to, sort (newest | oldest), cursor
 * @returns {Promise<object>} { messages, nextCursor, sort } and, with the first page
 *   only, { counts, historyFrom, historyDays, today, types }
 */
export async function listCustomerMessages(rawQuery) {
  const f = plainQuery(rawQuery);
  const sortName = Object.hasOwn(MESSAGE_SORTS, f.sort) ? f.sort : 'newest';
  const channel = MESSAGE_CHANNELS.includes(f.channel) ? f.channel : null;
  const type = Object.hasOwn(MESSAGE_TYPE_LABELS, f.type) ? f.type : null;
  const status = Object.hasOwn(STATUS_QUERY, f.status) ? f.status : null;
  const period = periodRange(f);

  // Everything but the status: the counts at the top answer "of these messages, how
  // many were sent / failed / skipped", so they must not narrow when one is picked.
  const base = and(
    { type: channel || { $in: MESSAGE_CHANNELS } },
    type ? { event: type } : {},
    period ? { createdAt: period } : {},
    customerClause(f.q),
    orderClause(f.order),
  );
  const query = and(base, status ? STATUS_QUERY[status] : {});

  const firstPage = !f.cursor;
  const [page, statusRows, emailFrom, whatsappFrom] = await Promise.all([
    keysetPage({
      query,
      sorts: MESSAGE_SORTS,
      sortName,
      cursor: f.cursor,
      pageSize: PAGE_SIZE,
      find: (q, opts) => notificationLogRepository.listPage(q, opts),
    }),
    firstPage ? notificationLogRepository.countByStatus(base) : null,
    firstPage ? notificationLogRepository.oldestAt('email') : null,
    firstPage ? notificationLogRepository.oldestAt('whatsapp') : null,
  ]);

  const found = await lookups(page.items);
  const out = {
    messages: page.items.map((row) => shapeMessage(row, found)),
    nextCursor: page.nextCursor,
    sort: sortName,
  };
  if (!firstPage) return out;

  const counts = { sent: 0, failed: 0, skipped: 0, retrying: 0, test: 0, total: 0 };
  for (const r of statusRows || []) {
    const key = STATUS_OF[r._id];
    if (key) counts[key] += r.count;
    counts.total += r.count;
  }
  return {
    ...out,
    counts,
    historyFrom: { email: emailFrom, whatsapp: whatsappFrom },
    historyDays: HISTORY_DAYS,
    today: ymdIST(new Date()),
    types: Object.entries(MESSAGE_TYPE_LABELS)
      .filter(([value]) => !['order_placed', 'item_received', 'tracking_update'].includes(value))
      .map(([value, label]) => ({ value, label })),
  };
}

export default { listCustomerMessages };
