/**
 * RV Workspace phone notifications (Mobile/rv-workspace), sent through Expo push.
 *
 * Source of events: the panel's own Inbox lines (services/staffTaskService.js
 * toInboxAll, services/projectAlertService.js) and order follow-up / hot soup
 * alerts (services/followUp/channels.js, services/hotSoup/summary.js). Each
 * hands its rows to notifyWorkspace(), which:
 *
 *   1. writes one notification-centre line per person per event, keyed by the
 *      event's own Inbox key — { user, key } is unique, so a retry, a replayed
 *      alert or a second cron pass writes nothing and pushes nothing;
 *   2. pushes ONLY the lines that were new, to that person's phones, unless
 *      they muted that group (the line still shows in the app) or the kind is
 *      notify-only (a follow-up `remind`, like the panel's);
 *   3. carries the person's unread count as the iOS badge, and the line's app
 *      path in `data` so a tap opens the exact task, job, order or list;
 *   4. pings those people's open panel tabs (services/liveWork.js) so the bell
 *      and their task / project / hot-soup lists refresh without a reload.
 *
 * Best effort like every notification here: the action that caused it is
 * already saved, so this never throws and never slows the request (callers
 * `void` it). A phone Expo calls DeviceNotRegistered is dropped at once.
 */
import mongoose from 'mongoose';
import AppError from '../../utils/AppError.js';
import repo from '../../repositories/workspacePushRepository.js';
import { EXPO_TOKEN_RE, sendExpoPush } from '../hr/notify/expoPush.js';
import { describe, GROUPS, GROUP_KEYS } from './kinds.js';
import { publishWork } from '../liveWork.js';
import userRepository from '../../repositories/userRepository.js';

export { GROUPS, GROUP_KEYS };
export const STALE_DAYS = 60;
export const MAX_DEVICES_PER_USER = 5;
export const PAGE_SIZE = 30;
export const UNREAD_CAP = 100;
/** Most lines one "mark all read" touches (the screen shows at most a few pages). */
export const READ_ALL_MAX = 500;
/** Upper bound on phones read for one event (≈ every staff member's phones). */
const DEVICE_READ_MAX = 2000;
/** People whose badge we count for one event; beyond it the badge is left as is. */
const BADGE_COUNT_MAX = 50;

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const objectId = (raw, message, status = 400) => {
  if (!mongoose.isValidObjectId(raw)) throw fail(message, status);
  return new mongoose.Types.ObjectId(String(raw));
};
/**
 * The admin oversees; they do not work the teams' task lists. So an admin's
 * phone does not pop up for team task traffic (new work, comments, status
 * changes, due/late reminders, follow-ups, hot soup). Owner's call, 2026-12-11.
 * The line is still written, so it shows in the app's notification list. What
 * still pops up: a date approval waiting on the admin and a direct @mention —
 * only the admin can answer those — and everything outside task notifications
 * (payments and the rest use their own pushes).
 */
export const ADMIN_QUIET_GROUPS = new Set(['assigned', 'comments', 'updates', 'due', 'followups', 'soup']);

const warn = (...a) => { if (process.env.NODE_ENV !== 'test') console.warn('[WorkspacePush]', ...a); };

/** Which of `ids` are admins (one lookup, only when a quiet-for-admin line is in play). */
async function adminsAmong(ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Set();
  const people = await userRepository.findDisplayByIds(unique);
  return new Set(people.filter((u) => u.role === 'admin').map((u) => idOf(u._id)));
}

// ── phones ───────────────────────────────────────────────────────────────────

export async function registerDevice(user, input = {}) {
  const token = String(input.token || '').trim();
  const platform = String(input.platform || '');
  if (!EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token', 400);
  if (!['ios', 'android'].includes(platform)) throw fail("platform must be 'ios' or 'android'", 400);
  try {
    await repo.upsertDevice(user._id, { token, platform });
  } catch (err) {
    // Two launches racing on the same new token: the loser hits the unique index once.
    if (err?.code !== 11000) throw err;
    await repo.upsertDevice(user._id, { token, platform });
  }
  const extra = await repo.findOverflowIds(user._id, MAX_DEVICES_PER_USER);
  if (extra.length) await repo.removeByIds(extra);
  return { registered: true };
}

export async function unregisterDevice(user, token) {
  const t = String(token || '').trim();
  if (!EXPO_TOKEN_RE.test(t)) throw fail('Invalid push token', 400);
  await repo.removeForUser(user._id, t);
  return { registered: false };
}

/** The daily clean-up (cronService.runPushCleanupOnce). Never throws. */
export async function removeStaleDevices(now = Date.now()) {
  try {
    const res = await repo.removeNotSeenSince(new Date(now - STALE_DAYS * 86400_000));
    return { removed: res?.deletedCount || 0 };
  } catch (err) {
    warn(`clean-up failed (ignored): ${err.message}`);
    return { removed: 0 };
  }
}

// ── send ─────────────────────────────────────────────────────────────────────

/**
 * Inbox-shaped rows → notification-centre lines + phone pushes for the new ones.
 * A row: { user, key, kind, task?, number?, project?, order?, title, byName?, text?, pushable? }
 * (`pushable: false` = line only, no push).
 * @returns {Promise<{ written: number, pushed: number, reached: Set<string> }>}
 *   `reached`: people who have at least one Workspace phone (whether or not this
 *   event was muted), so a caller can skip an older app's push for them. Never throws.
 */
export async function notifyWorkspace(rows = [], { send = sendExpoPush } = {}) {
  const out = { written: 0, pushed: 0, reached: new Set() };
  try {
    const lines = [];
    const quiet = new Set();
    for (const r of rows) {
      if (!r || !r.user || !r.key) continue;
      const d = describe(r);
      if (!d) continue;
      const user = idOf(r.user);
      if (!mongoose.isValidObjectId(user)) continue;
      const key = String(r.key).slice(0, 120);
      if (r.pushable === false) quiet.add(`${user}|${key}`);
      lines.push({ user, key, kind: d.kind, group: d.group, title: d.title, body: d.body, path: d.path, by: d.by, _channel: d.channel });
    }
    if (!lines.length) return out;

    // One line per person per key even if a caller passed the same row twice.
    const unique = [...new Map(lines.map((l) => [`${l.user}|${l.key}`, l])).values()];
    const channelOf = new Map(unique.map((l) => [`${l.user}|${l.key}`, l._channel]));
    const fresh = await repo.insertNew(unique.map(({ _channel, ...l }) => l));
    out.written = fresh.length;
    // Their open panel tabs refresh the bell and work lists now, not on the next reload.
    if (fresh.length) publishWork(fresh.map((n) => n.user), 'inbox');

    const users = [...new Set(unique.map((l) => l.user))];
    const devices = await repo.findForUsers(users, DEVICE_READ_MAX);
    for (const d of devices) out.reached.add(idOf(d.user));
    if (!fresh.length || !devices.length) return out;

    const prefs = await repo.prefsFor([...out.reached]);
    const muted = new Map(prefs.map((p) => [idOf(p.user), new Set(p.muted || [])]));
    const admins = await adminsAmong(fresh.filter((n) => ADMIN_QUIET_GROUPS.has(n.group)).map((n) => idOf(n.user)));
    const toPush = fresh.filter((n) => out.reached.has(idOf(n.user))
      && !muted.get(idOf(n.user))?.has(n.group)
      && !quiet.has(`${idOf(n.user)}|${n.key}`)
      && !(admins.has(idOf(n.user)) && ADMIN_QUIET_GROUPS.has(n.group)));
    if (!toPush.length) return out;

    // iOS badge = the person's unread count after this write (bounded work per event).
    const badgeUsers = [...new Set(toPush.map((n) => idOf(n.user)))].slice(0, BADGE_COUNT_MAX);
    const badges = new Map(await Promise.all(badgeUsers.map(async (u) => [u, await repo.countUnread(u, UNREAD_CAP)])));

    const phonesOf = new Map();
    for (const d of devices) {
      const u = idOf(d.user);
      if (!phonesOf.has(u)) phonesOf.set(u, []);
      phonesOf.get(u).push(d.token);
    }
    const messages = [];
    const owners = [];
    for (const n of toPush) {
      for (const to of phonesOf.get(idOf(n.user)) || []) {
        messages.push({
          to,
          title: n.title,
          body: n.body,
          channelId: channelOf.get(`${idOf(n.user)}|${n.key}`) || 'tasks',
          // One notification per event on the phone: a second send of the same id replaces it.
          collapseId: String(n._id),
          threadId: n.group,
          ...(badges.has(idOf(n.user)) ? { badge: badges.get(idOf(n.user)) } : {}),
          data: { id: String(n._id), kind: n.kind, path: n.path },
        });
        owners.push({ id: n._id, token: to });
      }
    }
    const results = await send(messages);
    const gone = owners.filter((_, i) => results[i]?.gone).map((o) => o.token);
    if (gone.length) await repo.removeByTokens(gone).catch(() => {});
    const okIds = [...new Set(owners.filter((_, i) => results[i]?.ok).map((o) => String(o.id)))];
    out.pushed = owners.filter((_, i) => results[i]?.ok).length;
    if (okIds.length) await repo.markPushed(okIds).catch(() => {});
    return out;
  } catch (err) {
    warn(`notify failed (ignored): ${err.message}`);
    return out;
  }
}

// ── the notification centre ──────────────────────────────────────────────────

const shape = (n) => ({
  id: idOf(n._id),
  kind: n.kind,
  group: n.group,
  title: n.title,
  body: n.body,
  path: n.path,
  by: n.by || '',
  read: !!n.read,
  at: n.createdAt,
});

export const countUnread = (user) => repo.countUnread(user._id, UNREAD_CAP);

/** A page of the caller's lines, newest first. `state`: 'all' | 'unread'. */
export async function listNotifications(user, { state = 'all', cursor } = {}) {
  if (state !== 'all' && state !== 'unread') throw fail('Invalid filter.', 400);
  const before = cursor ? objectId(cursor, 'Invalid page cursor.') : null;
  const [rows, unread] = await Promise.all([
    repo.page(user._id, { unreadOnly: state === 'unread', before, limit: PAGE_SIZE + 1 }),
    countUnread(user),
  ]);
  const more = rows.length > PAGE_SIZE;
  const page = more ? rows.slice(0, PAGE_SIZE) : rows;
  return { items: page.map(shape), nextCursor: more ? idOf(page[page.length - 1]._id) : null, unread };
}

/** Mark one of your lines read or unread. Reading also reads the panel's Inbox line. */
export async function setRead(user, id, read) {
  if (typeof read !== 'boolean') throw fail('read must be true or false.', 400);
  const row = await repo.setRead(user._id, objectId(id, 'Notification not found.', 404), read);
  if (!row) throw fail('Notification not found.', 404);
  if (read) await repo.readInboxKeys(user._id, [row.key]).catch(() => {});
  return { id: idOf(row._id), read: row.read, unread: await countUnread(user) };
}

/** "Mark all read" up to the newest line the screen had, so one arriving meanwhile stays unread. */
export async function readAll(user, upTo) {
  const keys = await repo.readUpTo(user._id, objectId(upTo, 'Reload and try again.'), READ_ALL_MAX);
  if (keys.length) await repo.readInboxKeys(user._id, keys).catch(() => {});
  return { marked: keys.length, unread: await countUnread(user) };
}

// ── settings ─────────────────────────────────────────────────────────────────

export async function getSettings(user) {
  const pref = await repo.prefFor(user._id);
  const muted = new Set(pref?.muted || []);
  return { groups: GROUPS.map(({ key, label, hint }) => ({ key, label, hint, muted: muted.has(key) })) };
}

export async function setSettings(user, input = {}) {
  const list = input.muted;
  if (!Array.isArray(list) || list.length > GROUP_KEYS.length) throw fail('muted must be a list of groups.', 400);
  const unknown = list.find((k) => !GROUP_KEYS.includes(k));
  if (unknown !== undefined) throw fail('Unknown notification group.', 400);
  await repo.setMuted(user._id, [...new Set(list)]);
  return getSettings(user);
}

export default {
  registerDevice, unregisterDevice, removeStaleDevices, notifyWorkspace,
  listNotifications, setRead, readAll, getSettings, setSettings, countUnread,
};
