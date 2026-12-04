/**
 * Autobacs Partner phone notifications (Expo push).
 *
 *   registerDevice / unregisterDevice   PUT / DELETE /partner/me/push-token
 *   sweep()                             every PARTNER_PUSH_CRON (2 min), under the
 *                                       cron service's Redis lock
 *
 * ── Why a sweep and not a send at each event ────────────────────────────────
 * The Updates feed is DERIVED from the records (notifications.js): account
 * review, product review, enquiry sent, payment paid, price review, low stock.
 * Each of those is written by a different flow (procurement panel, accounts,
 * stock moves). Hooking a push into every one of them would spread this feature
 * over the money path and add a failure mode to each. The sweep instead asks the
 * same feed the app shows "what is new since I last told this supplier?", so a
 * push can never say something the Updates tab does not, and a new kind of feed
 * item is pushed with no extra code. Cost: up to one sweep interval of delay,
 * and five small indexed reads per supplier WITH a registered phone per sweep.
 *
 * ── Exactly-once-ish ────────────────────────────────────────────────────────
 * SupplierPushState.sentIds remembers the feed ids already sent. CLAIM FIRST:
 * the ids are written (compare-and-set on `rev`) before the send, so a second
 * sweep or instance never repeats them. A crash between claim and send loses
 * that notification — the Updates tab still shows it. Chosen over duplicates.
 *
 * First sweep for a supplier: everything already in the feed is recorded as
 * sent and nothing is pushed, so installing the app does not fire 30 days of
 * old news. Items older than FRESH_MS are recorded but never pushed.
 */
import SupplierPushDevice from '../../models/SupplierPushDevice.js';
import SupplierPushState from '../../models/SupplierPushState.js';
import { sendExpoPush, EXPO_TOKEN_RE } from '../hr/notify/expoPush.js';
import { feed as defaultFeed } from './notifications.js';
import { fail } from './errors.js';
import { onlyKeys } from './validate.js';

export const MAX_DEVICES_PER_ACCOUNT = 5;
export const MAX_SENT_IDS = 300;
/** Never push news older than this (a sweep that was off for a day stays quiet). */
export const FRESH_MS = 24 * 60 * 60 * 1000;
/** More new items than this in one sweep → one "You have N new updates" instead. */
export const MAX_PER_SWEEP = 3;
/** Accounts handled per sweep; the rest wait for the next one. */
export const MAX_ACCOUNTS_PER_SWEEP = 500;
export const STALE_DAYS = 120;
const PLATFORMS = new Set(['ios', 'android']);
const DAY = 24 * 60 * 60 * 1000;

// ── Phones ──────────────────────────────────────────────────────────────────

/** Save this phone for the signed-in supplier. Idempotent; the app calls it every launch. */
export async function registerDevice(supplierRef, body = {}) {
  onlyKeys(body, ['token', 'platform']);
  const { token, platform } = body;
  if (typeof token !== 'string' || !EXPO_TOKEN_RE.test(token)) throw fail(400, 'INVALID_FIELD', 'Invalid push token.', { field: 'token' });
  if (!PLATFORMS.has(platform)) throw fail(400, 'INVALID_FIELD', 'platform must be ios or android.', { field: 'platform' });
  // Upsert by token: a phone that signs in as another supplier moves to them.
  await SupplierPushDevice.updateOne(
    { token },
    { $set: { account: supplierRef._id, platform }, $currentDate: { updatedAt: true } },
    { upsert: true },
  );
  // Bound the fan-out: keep only the newest phones.
  const extra = await SupplierPushDevice.find({ account: supplierRef._id }, { _id: 1 })
    .sort({ updatedAt: -1 }).skip(MAX_DEVICES_PER_ACCOUNT).limit(50).lean();
  if (extra.length) await SupplierPushDevice.deleteMany({ _id: { $in: extra.map((d) => d._id) } });
  return { registered: true };
}

/** Sign-out on this phone. Removing a phone you don't own is a no-op. */
export async function unregisterDevice(supplierRef, body = {}) {
  onlyKeys(body, ['token']);
  if (typeof body.token !== 'string' || !body.token) throw fail(400, 'INVALID_FIELD', 'Missing push token.', { field: 'token' });
  await SupplierPushDevice.deleteOne({ account: supplierRef._id, token: body.token });
  return { registered: false };
}

// ── Sweep ───────────────────────────────────────────────────────────────────

/** The push payload's `data`: only what the app needs to open the right screen. */
const dataOf = (item) => ({ type: 'partner', kind: item.kind, target: item.target });

export function messagesFor(items, unread) {
  if (items.length > MAX_PER_SWEEP) {
    return [{ title: 'Autobacs Partner', body: `You have ${items.length} new updates.`, data: { type: 'partner', kind: 'many', target: { type: 'updates' } } }];
  }
  return items.map((i) => ({ title: i.title, body: i.body, data: dataOf(i) }))
    // iOS app-icon badge = what the Updates tab would show as unread.
    .map((m) => ({ ...m, badge: unread }));
}

async function sweepAccount(accountId, devices, { now, send, feed }) {
  let f;
  try {
    f = await feed({ _id: accountId }, now);
  } catch (err) {
    if (err?.code === 'NOT_FOUND') {
      // The account is gone: its phones have nobody to notify.
      await SupplierPushDevice.deleteMany({ account: accountId });
      return { gone: true };
    }
    throw err;
  }
  const state = await SupplierPushState.findOne({ account: accountId }).lean();
  const ids = f.notifications.map((n) => n.id);
  if (!state) {
    // First look: remember what is already there, push nothing.
    await SupplierPushState.updateOne(
      { account: accountId },
      { $setOnInsert: { sentIds: ids.slice(0, MAX_SENT_IDS), rev: 0 } },
      { upsert: true },
    ).catch((err) => { if (err?.code !== 11000) throw err; });
    return { seeded: ids.length };
  }
  const sent = new Set(state.sentIds);
  const fresh = f.notifications.filter((n) => !sent.has(n.id));
  if (!fresh.length) return { sent: 0 };

  // Claim first (compare-and-set): another sweep that read the same state loses here.
  const claimed = await SupplierPushState.updateOne(
    { _id: state._id, rev: state.rev },
    { $push: { sentIds: { $each: fresh.map((n) => n.id), $slice: -MAX_SENT_IDS } }, $inc: { rev: 1 } },
  );
  if (!claimed.modifiedCount) return { raced: true };

  const toSend = fresh.filter((n) => now.getTime() - new Date(n.at).getTime() <= FRESH_MS);
  if (!toSend.length) return { sent: 0 };
  const messages = messagesFor(toSend, f.unread);
  const out = devices.flatMap((d) => messages.map((m) => ({ ...m, to: d.token })));
  const results = await send(out);
  const gone = out.filter((_, i) => results[i]?.gone).map((m) => m.to);
  if (gone.length) await SupplierPushDevice.deleteMany({ token: { $in: [...new Set(gone)] } });
  return { sent: results.filter((r) => r?.ok).length, gone: gone.length };
}

/**
 * One pass over every supplier with a registered phone. Never throws for one
 * supplier's problem: it is logged and the rest carry on. Returns counters for
 * the cron log line.
 */
export async function sweep({ now = new Date(), send = sendExpoPush, feed = defaultFeed, log = console } = {}) {
  const stale = await SupplierPushDevice.deleteMany({ updatedAt: { $lt: new Date(now.getTime() - STALE_DAYS * DAY) } });
  const devices = await SupplierPushDevice.find({}, { account: 1, token: 1 })
    .sort({ account: 1 }).limit(MAX_ACCOUNTS_PER_SWEEP * MAX_DEVICES_PER_ACCOUNT).lean();
  const byAccount = new Map();
  for (const d of devices) {
    const k = String(d.account);
    if (!byAccount.has(k)) byAccount.set(k, { id: d.account, devices: [] });
    byAccount.get(k).devices.push(d);
  }
  const totals = { accounts: 0, sent: 0, seeded: 0, failed: 0, staleRemoved: stale.deletedCount || 0 };
  for (const { id, devices: phones } of [...byAccount.values()].slice(0, MAX_ACCOUNTS_PER_SWEEP)) {
    totals.accounts += 1;
    try {
      const r = await sweepAccount(id, phones, { now, send, feed });
      totals.sent += r.sent || 0;
      totals.seeded += r.seeded ? 1 : 0;
    } catch (err) {
      totals.failed += 1;
      log.error?.(`[partner-push] account ${id} failed: ${err.message}`);
    }
  }
  return totals;
}
