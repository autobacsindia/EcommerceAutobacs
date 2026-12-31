/**
 * Who may still use team chat, and which private chats an admin looked into.
 *
 * - An admin can open every group. Opening one they are not in is written to the
 *   change log, once per admin, group and day (per server: a restart may write a
 *   second row, which is harmless).
 * - Someone past their last working day keeps their login until HR switches it
 *   off. Team chat closes for them at once; their messages and name stay.
 */
import auditLogger from './auditLogger.js';
import userRepository from '../repositories/userRepository.js';
import { isOutsideLook } from './chatService.js';
import { formatIsoDateIST } from '../utils/datetime.js';

export const LEFT_MESSAGE = 'Team chat is closed for you because your last working day has passed.';

/** The list changes about once a month and every chat request asks, so it is kept briefly. */
const LEFT_TTL_MS = 60 * 1000;
let left = { at: 0, ids: null };

export const forgetLeftStaff = () => { left = { at: 0, ids: null }; };

/** Has this person's last working day passed? Admins are never shut out this way. */
export async function hasLeftWork(user, now = Date.now()) {
  if (user?.role !== 'staff') return false;
  if (!left.ids || now - left.at > LEFT_TTL_MS) {
    left = { at: now, ids: new Set((await userRepository.findLeftStaffIds()).map(String)) };
  }
  return left.ids.has(String(user._id));
}

let looked = { day: '', seen: new Set() };

/** Note that an admin opened a private group they are not in. Never delays or fails the read. */
export async function noteOutsideLook(req, channelId) {
  if (req.user?.role !== 'admin') return;
  const day = formatIsoDateIST(new Date());
  if (looked.day !== day) looked = { day, seen: new Set() };
  const key = `${req.user._id}:${channelId}`;
  if (looked.seen.has(key)) return;
  looked.seen.add(key);
  try {
    if (await isOutsideLook(req.user, channelId)) await auditLogger.logAction(req, 'VIEW', 'ChatGroup', channelId, { change: 'opened_by_admin' });
  } catch (err) {
    looked.seen.delete(key); // try again on the next open
    console.error('[chat] admin look not logged:', err.message);
  }
}
