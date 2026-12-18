import crypto from 'crypto';
import net from 'net';
import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { putPrivateAsset, readPrivateAsset } from '../storage/privateUploads.js';
import { PHOTO_FOLDER } from './staffReplyService.js';

/**
 * The photo / voice note / file on one WhatsApp chat message, for the sales panel
 * (GET /api/v1/staff/whatsapp-chats/:phone/messages/:messageId/media).
 *
 * Before 2026-12-16 the panel said "Photo, voice note or file (open the Waplify inbox
 * to see it)", which is one of the reasons the team worked in three places.
 *
 *   Outbound (a photo a salesperson sent): read from our private storage.
 *   Inbound  (a customer's photo): fetched server-side from the link Waplify's webhook
 *            gave, then copied into our private storage on the first view, so a later
 *            view does not depend on Waplify keeping that link alive.
 *
 * The browser never sees Waplify's link or our storage key: only staff who may see
 * chats get the bytes, through our own authenticated route.
 *
 * Never logs the link (it may carry a token) or anything about the content.
 */

export const MEDIA_MAX_BYTES = 20 * 1024 * 1024; // Waplify: image 5 MB, audio/video 16 MB
const FETCH_TIMEOUT_MS = 15_000;

/** What we let a browser render inline; everything else downloads as a file. */
const INLINE = /^(image\/(jpeg|png|webp|gif)|audio\/(ogg|mpeg|mp4|aac|amr|x-m4a)|video\/(mp4|3gpp))$/;

const tail = (phone) => `…${String(phone).slice(-4)}`;

/**
 * The link Waplify gave must be an https URL to a NAMED public host. The webhook is
 * signed, but the link is still data from outside: never let it point us at an IP,
 * localhost or Railway's private network.
 */
export function isSafeMediaUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || net.isIP(host)) return false;
  if (host === 'localhost' || !host.includes('.')) return false;
  return !/\.(localhost|local|internal|railway\.internal|home|lan)$/.test(host);
}

class MediaUnavailable extends Error {}
export { MediaUnavailable };

async function fetchInbound(url, cfg, fetchImpl) {
  if (!isSafeMediaUrl(url)) throw new MediaUnavailable('unsafe link');
  // Our Waplify key goes ONLY to Waplify's own host, never to a CDN link.
  const sameHost = cfg?.baseUrl && new URL(cfg.baseUrl).hostname === new URL(url).hostname;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      headers: sameHost && cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new MediaUnavailable(`fetch failed: ${err.name || 'error'}`);
  }
  if (!res.ok) throw new MediaUnavailable(`HTTP ${res.status}`);
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MEDIA_MAX_BYTES) throw new MediaUnavailable('too large');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length || buffer.length > MEDIA_MAX_BYTES) throw new MediaUnavailable('empty or too large');
  const type = String(res.headers?.get?.('content-type') || '').split(';')[0].trim().toLowerCase();
  return { buffer, contentType: type };
}

/** Keep our own copy of a customer's photo / voice note / file and point the message at it. */
async function storeCopy(phone, messageId, media, buffer, contentType) {
  const ref = await putPrivateAsset({
    buffer,
    folder: PHOTO_FOLDER,
    basename: `in-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`,
    contentType: contentType || 'application/octet-stream',
  });
  await conversations.setMessageMedia(phone, messageId, {
    ...media, publicId: ref.publicId, provider: ref.provider, ...(ref.url ? { storedUrl: ref.url } : {}), ...(contentType ? { mime: contentType } : {}),
  });
}

/**
 * Copy a customer's photo / voice note / file into our storage as soon as it arrives
 * (owner 2026-12-17). Waplify's link expires; before this, a photo nobody opened in
 * time was lost. Runs in the background job for a new message, never in the webhook.
 * Never throws: a link that already failed will not work on a retry, and the panel
 * still tries the link once more when someone opens the message.
 * @returns {Promise<'copied'|'none'|'already'|'failed'>}
 */
export async function keepInboundCopy(rawPhone, waId, { fetchImpl = fetch } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone || !waId) return 'none';
  try {
    const m = await conversations.findMessageByWaId(phone, waId);
    const media = m?.dir === 'in' ? m.media : null;
    if (!media?.url) return 'none';
    if (media.publicId) return 'already';
    const got = await fetchInbound(media.url, getWhatsAppConfig(toE164India), fetchImpl);
    await storeCopy(phone, m._id, media, got.buffer, got.contentType || String(media.mime || '').toLowerCase());
    return 'copied';
  } catch (err) {
    console.warn(`[SalesChat] Could not copy customer media for ${tail(phone)} on arrival: ${err.message}`);
    return 'failed';
  }
}

/**
 * @returns {Promise<null | { buffer: Buffer, contentType: string, inline: boolean, filename: string }>}
 *   null: no such chat / message / media.
 * @throws {MediaUnavailable} the media exists but could not be read (Waplify's link
 *   expired or failed) — the route answers 410 with "open it in Waplify".
 */
export async function getMessageMedia(rawPhone, messageId, { fetchImpl = fetch } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) return null;
  const m = await conversations.findMessage(phone, messageId);
  const media = m?.media;
  if (!media || (!media.publicId && !media.url)) return null;

  let buffer;
  let contentType = String(media.mime || '').toLowerCase();
  if (media.publicId) {
    try {
      buffer = await readPrivateAsset({ publicId: media.publicId, provider: media.provider, url: media.storedUrl }, async (u) => {
        const r = await fetchImpl(u, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return Buffer.from(await r.arrayBuffer());
      });
    } catch (err) {
      console.warn(`[SalesChat] Stored media for ${tail(phone)} could not be read: ${err.message}`);
      throw new MediaUnavailable('stored copy unreadable');
    }
  } else {
    const cfg = getWhatsAppConfig(toE164India);
    const got = await fetchInbound(media.url, cfg, fetchImpl).catch((err) => {
      console.warn(`[SalesChat] Customer media for ${tail(phone)} could not be fetched: ${err.message}`);
      throw err instanceof MediaUnavailable ? err : new MediaUnavailable('fetch failed');
    });
    buffer = got.buffer;
    contentType = got.contentType || contentType;
    // Normally copied when it arrived (keepInboundCopy); this covers a copy that failed.
    storeCopy(phone, messageId, media, buffer, contentType)
      .catch((err) => console.warn(`[SalesChat] Could not keep a copy of customer media for ${tail(phone)}: ${err.message}`));
  }

  const inline = INLINE.test(contentType);
  const ext = (contentType.split('/')[1] || 'bin').replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
  const filename = String(media.filename || '').replace(/[^\w.\- ]/g, '').slice(0, 100) || `whatsapp-${String(messageId).slice(-6)}.${ext}`;
  return { buffer, contentType: inline ? contentType : 'application/octet-stream', inline, filename };
}

export default { getMessageMedia, keepInboundCopy, isSafeMediaUrl, MediaUnavailable, MEDIA_MAX_BYTES };
