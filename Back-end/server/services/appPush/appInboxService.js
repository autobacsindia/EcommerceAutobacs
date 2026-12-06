/**
 * The customer app's in-app notification list (models/AppInboxItem.js).
 *
 *   saveToInbox      called by orderPush / sendBackInStockPush BEFORE the push is
 *                    attempted, so the row exists even with no phone, push off, or
 *                    Expo/Firebase not configured. Idempotent on `key`.
 *   listInbox        GET  /app-inbox        cursor-paginated, newest first, bounded
 *   markRead         POST /app-inbox/read   { ids: [...] } or { all: true }
 *
 * Every read and write is scoped to the signed-in customer's own rows.
 */
import mongoose from 'mongoose';
import appInboxRepository, { INBOX_RETENTION_DAYS } from '../../repositories/appInboxRepository.js';
import AppError from '../../utils/AppError.js';

export const DEFAULT_PAGE = 20;
export const MAX_PAGE = 50;
export const MAX_MARK_IDS = 100;
/** The badge never needs to count past this ("99+"). */
export const UNREAD_CAP = 99;

const ORDER_URL = /^\/order\/[a-f0-9]{24}$/i;
const PRODUCT_URL = /^\/product\/[a-z0-9][a-z0-9-]{0,199}$/i;
const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const isId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) && /^[a-f0-9]{24}$/i.test(v);

/**
 * Save one notification for one customer. Same key twice → one row (the first
 * one's text wins; a replay never rewrites what the customer already saw).
 * Never throws: the inbox must not block or fail the push / the worker job.
 * @returns {Promise<'saved'|'exists'|'invalid'|'error'>}
 */
export async function saveToInbox(key, userId, message, now = new Date()) {
  const data = message?.data || {};
  const url = typeof data.url === 'string' ? data.url : '';
  const type = data.type === 'order' || data.type === 'product' ? data.type : null;
  if (!key || !userId || !type || !(ORDER_URL.test(url) || PRODUCT_URL.test(url))) return 'invalid';
  try {
    const res = await appInboxRepository.insertOnce(key, {
      user: userId,
      type,
      title: String(message.title || 'Autobacs').slice(0, 120),
      body: String(message.body || '').slice(0, 240),
      url,
      orderId: type === 'order' && isId(String(data.orderId || '')) ? String(data.orderId) : null,
      slug: type === 'product' && typeof data.slug === 'string' ? data.slug.slice(0, 200) : null,
      read: false,
      readAt: null,
      createdAt: now,
      expiresAt: new Date(now.getTime() + INBOX_RETENTION_DAYS * 86_400_000),
    });
    return res.upsertedCount ? 'saved' : 'exists';
  } catch (err) {
    // Two racing upserts on a fresh key: the loser hits the unique index — the row exists.
    if (err?.code === 11000) return 'exists';
    console.error(`[AppInbox] could not save ${key}: ${err.message}`);
    return 'error';
  }
}

const toDto = (r) => ({
  id: String(r._id),
  type: r.type,
  title: r.title,
  body: r.body,
  url: r.url,
  orderId: r.orderId ? String(r.orderId) : null,
  slug: r.slug || null,
  read: !!r.read,
  createdAt: r.createdAt,
});

/** One page of the customer's inbox, newest first, plus the unread count for the badge. */
export async function listInbox(userId, { cursor, limit } = {}) {
  if (cursor != null && cursor !== '' && !isId(String(cursor))) throw fail('Invalid cursor.');
  const n = Number.parseInt(limit, 10);
  const size = Number.isFinite(n) && n > 0 ? Math.min(n, MAX_PAGE) : DEFAULT_PAGE;

  const before = cursor ? new mongoose.Types.ObjectId(String(cursor)) : null;
  const [rows, unread] = await Promise.all([
    appInboxRepository.findPage(userId, before, size + 1),
    appInboxRepository.countUnread(userId, UNREAD_CAP + 1),
  ]);
  const page = rows.slice(0, size);
  return {
    items: page.map(toDto),
    nextCursor: rows.length > size ? String(page[page.length - 1]._id) : null,
    unread: Math.min(unread, UNREAD_CAP + 1),
  };
}

/** Mark some (`ids`) or all (`all: true`) of the customer's own rows read. Idempotent. */
export async function markRead(userId, { ids, all } = {}, now = new Date()) {
  let only = null;
  if (all !== true) {
    if (!Array.isArray(ids) || !ids.length) throw fail('Send ids or all: true.');
    if (ids.length > MAX_MARK_IDS) throw fail(`At most ${MAX_MARK_IDS} ids at a time.`);
    if (!ids.every((id) => typeof id === 'string' && isId(id))) throw fail('Invalid id.');
    only = ids.map((id) => new mongoose.Types.ObjectId(id));
  }
  const res = await appInboxRepository.markRead(userId, only, now);
  const unread = await appInboxRepository.countUnread(userId, UNREAD_CAP + 1);
  return { updated: res.modifiedCount ?? 0, unread: Math.min(unread, UNREAD_CAP + 1) };
}

export default { saveToInbox, listInbox, markRead };
