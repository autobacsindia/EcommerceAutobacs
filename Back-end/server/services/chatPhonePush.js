/**
 * Chat notifications on staff phones (the RV Chats app, Mobile/rv-chats), sent
 * through Expo push. The browser pop-ups (pushService.js, Web Push) are a
 * separate transport; chatService.pushForMessage calls both for the same
 * recipients, so the per-conversation "All / @mentions only / Off" setting
 * applies to the phone exactly as it does to the browser.
 *
 * Best effort, like every chat notification: never throws, never slows the send.
 */
import AppError from '../utils/AppError.js';
import chatPushRepository from '../repositories/chatPushRepository.js';
import { EXPO_TOKEN_RE, sendExpoPush } from './hr/notify/expoPush.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

export const STALE_DAYS = 60;
/** Phones kept per person (a new install past this drops the oldest). */
export const MAX_DEVICES_PER_USER = 5;
/** Upper bound on rows read for one message (≈ every staff member's phones). */
const DEVICE_READ_MAX = 2000;
/** The Android channel the app creates (Mobile/rv-chats/src/push/push.ts). */
export const ANDROID_CHANNEL = 'chat';
/** Incoming calls: a separate max-importance channel with the ringtone (the app creates it). */
export const ANDROID_CALL_CHANNEL = 'calls';

export async function registerDevice(user, input = {}) {
  const token = String(input.token || '').trim();
  const platform = String(input.platform || '');
  if (!EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token', 400);
  if (!['ios', 'android'].includes(platform)) throw fail("platform must be 'ios' or 'android'", 400);
  try {
    await chatPushRepository.upsertDevice(user._id, { token, platform });
  } catch (err) {
    // Two launches racing on the same new token: the loser hits the unique index once.
    if (err?.code !== 11000) throw err;
    await chatPushRepository.upsertDevice(user._id, { token, platform });
  }
  const extra = await chatPushRepository.findOverflowIds(user._id, MAX_DEVICES_PER_USER);
  if (extra.length) await chatPushRepository.removeByIds(extra);
  return { registered: true };
}

export async function unregisterDevice(user, token) {
  const t = String(token || '').trim();
  if (!EXPO_TOKEN_RE.test(t)) throw fail('Invalid push token', 400);
  await chatPushRepository.removeForUser(user._id, t);
  return { registered: false };
}

/**
 * One notification per person, on each of their phones.
 * @param {{ userId: string, data: object }[]} recipients  `data` opens the right chat on tap
 * @param {{ title: string, body: string }} message
 * @returns {Promise<number>} phones Expo accepted it for. Never throws.
 */
export async function sendToPhones(recipients, message, { send = sendExpoPush } = {}) {
  try {
    if (!recipients.length) return 0;
    const dataOf = new Map(recipients.map((r) => [idOf(r.userId), r.data || {}]));
    const devices = await chatPushRepository.findForUsers([...dataOf.keys()], DEVICE_READ_MAX);
    if (!devices.length) return 0;
    const title = String(message.title || 'RV Chats').slice(0, 120);
    const body = String(message.body || '').slice(0, 240);
    // A ring uses its own loud Android channel and expires with the ring (a phone
    // that comes online later must not show "is calling you").
    const extra = {
      ...(message.ttl ? { ttl: Math.max(1, Math.floor(message.ttl)) } : {}),
      ...(message.category ? { categoryId: message.category } : {}),
    };
    const results = await send(devices.map((d) => ({
      to: d.token, title, body, channelId: message.androidChannel || ANDROID_CHANNEL, data: dataOf.get(idOf(d.user)) || {}, ...extra,
    })));
    const gone = devices.filter((_, i) => results[i]?.gone).map((d) => d.token);
    if (gone.length) await chatPushRepository.removeByTokens(gone).catch(() => {});
    return results.filter((r) => r?.ok).length;
  } catch (err) {
    console.error('[ChatPhonePush] failed (ignored):', err.message);
    return 0;
  }
}

/** The daily clean-up (cronService.runPushCleanupOnce). Never throws. */
export async function removeStaleDevices(now = Date.now()) {
  try {
    const res = await chatPushRepository.removeNotSeenSince(new Date(now - STALE_DAYS * 24 * 60 * 60 * 1000));
    return { removed: res?.deletedCount || 0 };
  } catch (err) {
    console.error('[ChatPhonePush] clean-up failed (ignored):', err.message);
    return { removed: 0 };
  }
}
