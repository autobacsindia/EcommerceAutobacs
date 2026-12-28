/**
 * The RV Team app's notification list (bell screen). Every phone notification
 * is already one HrNotification row (./index.js), so the list is those rows —
 * including ones the phone never got (no push setup, notifications off).
 *
 *   listNotifications(employee, { cursor, limit })  newest first, keyset cursor
 *   unreadCount(employee)                           for the bell + app icon badge
 *   markNotificationsRead(employee, ids|null)       null = mark all read
 *
 * Only rows from the last UNREAD_WINDOW_DAYS count as unread: rows created
 * before read-tracking existed have no readAt, and a months-old event is not
 * "new" anyway. Older rows show as read.
 */
import mongoose from 'mongoose';
import teamPushRepository from '../../../repositories/hr/teamPushRepository.js';
import AppError from '../../../utils/AppError.js';
import { openPathOf } from './openPath.js';

export const UNREAD_WINDOW_DAYS = 30;
export const UNREAD_CAP = 100;
const MAX_LIMIT = 50;
const MAX_IDS = 100;

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const since = (now = Date.now()) => new Date(now - UNREAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);

export function encodeCursor(row) {
  return Buffer.from(`${new Date(row.createdAt).toISOString()}|${row._id}`).toString('base64url');
}

export function decodeCursor(raw) {
  if (raw == null || raw === '') return null;
  const text = Buffer.from(String(raw), 'base64url').toString('utf8');
  const [iso, id] = text.split('|');
  const at = new Date(iso);
  if (!iso || Number.isNaN(at.getTime()) || !mongoose.isValidObjectId(id)) throw fail('Invalid cursor');
  return { at, id: new mongoose.Types.ObjectId(id) };
}

export async function unreadCount(employee, now = Date.now()) {
  return teamPushRepository.countUnread(employee._id, since(now), UNREAD_CAP);
}

export async function listNotifications(employee, { cursor, limit } = {}, now = Date.now()) {
  const n = Number.parseInt(limit, 10);
  const size = Number.isFinite(n) ? Math.min(Math.max(n, 1), MAX_LIMIT) : 20;
  const before = decodeCursor(cursor);
  const rows = await teamPushRepository.listForEmployee(employee._id, { before, limit: size + 1 });
  const page = rows.slice(0, size);
  const cutoff = since(now).getTime();
  return {
    items: page.map((r) => ({
      id: String(r._id),
      type: r.type,
      title: r.title,
      body: r.body,
      path: r.path || '/',
      openPath: openPathOf(r),
      createdAt: r.createdAt,
      read: !!r.readAt || new Date(r.createdAt).getTime() < cutoff,
    })),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    unread: await unreadCount(employee, now),
  };
}

/** `ids` omitted/null = all. Returns the new unread count. */
export async function markNotificationsRead(employee, ids, now = Date.now()) {
  let list = null;
  if (ids != null) {
    if (!Array.isArray(ids) || ids.length > MAX_IDS) throw fail(`ids must be a list of at most ${MAX_IDS}`);
    if (!ids.every((id) => mongoose.isValidObjectId(id))) throw fail('Invalid notification id');
    list = ids.map((id) => new mongoose.Types.ObjectId(String(id)));
    if (!list.length) return { unread: await unreadCount(employee, now) };
  }
  await teamPushRepository.markRead(employee._id, list, new Date(now));
  return { unread: await unreadCount(employee, now) };
}
