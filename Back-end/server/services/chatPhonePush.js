/**
 * Chat notifications on staff phones (the RV Chat app, Mobile/rv-chats), sent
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
/** Mentions and replies to you: their own channel, so a person can let these ring and silence the rest. */
export const ANDROID_MENTIONS_CHANNEL = 'mentions';
/**
 * Incoming calls: a separate max-importance channel with a 30-second ringtone
 * (RV Chat 1.3.1+ creates it). A new id, not the old 'calls': Android never
 * changes a channel's sound once a phone has it, so the old id could not ring.
 * An older app without this channel still gets the notification on its default one.
 */
export const ANDROID_CALL_CHANNEL = 'call_ring';

export async function registerDevice(user, input = {}) {
  const token = String(input.token || '').trim();
  const platform = String(input.platform || '');
  // Only Android draws its own incoming call; absent (every older app) means no.
  const callRing = platform === 'android' && input.callRing === true;
  if (!EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token', 400);
  if (!['ios', 'android'].includes(platform)) throw fail("platform must be 'ios' or 'android'", 400);
  try {
    await chatPushRepository.upsertDevice(user._id, { token, platform, callRing });
  } catch (err) {
    // Two launches racing on the same new token: the loser hits the unique index once.
    if (err?.code !== 11000) throw err;
    await chatPushRepository.upsertDevice(user._id, { token, platform, callRing });
  }
  const extra = await chatPushRepository.findOverflowIds(user._id, MAX_DEVICES_PER_USER);
  if (extra.length) await chatPushRepository.removeByIds(extra);
  return { registered: true };
}

/** The longest pause: a week (a forgotten pause must not silence a phone for good). */
export const MAX_PAUSE_DAYS = 7;

/**
 * Pause chat pop-ups on the caller's phone until `until` (ISO), or resume
 * (until = null). Only the caller's own registered phone; calls still ring.
 */
export async function setDevicePause(user, input = {}, now = Date.now()) {
  const token = String(input.token || '').trim();
  if (!EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token', 400);
  let until = null;
  if (input.until != null && input.until !== '') {
    until = new Date(input.until);
    if (Number.isNaN(until.getTime()) || until.getTime() <= now) throw fail('The pause must end in the future', 400);
    if (until.getTime() > now + MAX_PAUSE_DAYS * 86_400_000) throw fail(`A pause can last at most ${MAX_PAUSE_DAYS} days`, 400);
  }
  const res = await chatPushRepository.setPause(user._id, token, until);
  if (!res?.matchedCount) throw fail('This phone is not registered for notifications yet', 404);
  return { pausedUntil: until ? until.toISOString() : null };
}

export async function getDevicePause(user, token, now = Date.now()) {
  const t = String(token || '').trim();
  if (!EXPO_TOKEN_RE.test(t)) throw fail('Invalid push token', 400);
  const row = await chatPushRepository.findOwn(user._id, t);
  const until = row?.pausedUntil ? new Date(row.pausedUntil) : null;
  return { pausedUntil: until && until.getTime() > now ? until.toISOString() : null };
}

export async function unregisterDevice(user, token) {
  const t = String(token || '').trim();
  if (!EXPO_TOKEN_RE.test(t)) throw fail('Invalid push token', 400);
  await chatPushRepository.removeForUser(user._id, t);
  return { registered: false };
}

/**
 * One notification per person, on each of their phones.
 * @param {{ userId: string, data: object, title?: string, androidChannel?: string }[]} recipients
 *   `data` opens the right chat on tap; `title`/`androidChannel` override the
 *   message's for that person ("Priya mentioned you", the mentions channel).
 * @param {{ title: string, body: string }} message
 * @returns {Promise<number>} phones Expo accepted it for. Never throws.
 */
export async function sendToPhones(recipients, message, { send = sendExpoPush } = {}) {
  try {
    if (!recipients.length) return 0;
    const byUser = new Map(recipients.map((r) => [idOf(r.userId), r]));
    const found = await chatPushRepository.findForUsers([...byUser.keys()], DEVICE_READ_MAX);
    // A paused phone gets no chat pop-ups; a call (category 'call') still rings.
    const now = Date.now();
    const devices = message.category === 'call'
      ? found
      : found.filter((d) => !(d.pausedUntil && new Date(d.pausedUntil).getTime() > now));
    if (!devices.length) return 0;
    const title = String(message.title || 'RV Chat').slice(0, 120);
    const body = String(message.body || '').slice(0, 240);
    // A ring uses its own loud Android channel and expires with the ring (a phone
    // that comes online later must not show "is calling you").
    const extra = {
      ...(message.ttl ? { ttl: Math.max(1, Math.floor(message.ttl)) } : {}),
      ...(message.category ? { categoryId: message.category } : {}),
    };
    const results = await send(devices.map((d) => {
      const r = byUser.get(idOf(d.user)) || {};
      return {
        to: d.token,
        title: r.title ? String(r.title).slice(0, 120) : title,
        body,
        channelId: r.androidChannel || message.androidChannel || ANDROID_CHANNEL,
        data: r.data || {},
        ...extra,
      };
    }));
    const gone = devices.filter((_, i) => results[i]?.gone).map((d) => d.token);
    if (gone.length) await chatPushRepository.removeByTokens(gone).catch(() => {});
    return results.filter((r) => r?.ok).length;
  } catch (err) {
    console.error('[ChatPhonePush] failed (ignored):', err.message);
    return 0;
  }
}

/**
 * "That call has stopped ringing" to the callee's phones that draw their own
 * incoming call. No title or body, so nothing is shown; phones on an older app
 * are never sent it. Best effort: the phone also checks for itself while it rings.
 */
export async function stopRingOnPhones(userId, callId, { send = sendExpoPush } = {}) {
  try {
    const devices = (await chatPushRepository.findForUsers([idOf(userId)], MAX_DEVICES_PER_USER)).filter((d) => d.callRing);
    if (!devices.length) return 0;
    const results = await send(devices.map((d) => ({
      to: d.token, data: { type: 'call_over', callId: idOf(callId) }, channelId: ANDROID_CALL_CHANNEL, sound: null, ttl: 60,
    })));
    return results.filter((r) => r?.ok).length;
  } catch (err) {
    console.error('[ChatPhonePush] stop-ring failed (ignored):', err.message);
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
