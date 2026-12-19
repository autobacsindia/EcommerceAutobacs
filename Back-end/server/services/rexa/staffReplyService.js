import AppError from '../../utils/AppError.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import crypto from 'crypto';
import { sendText, sendTemplate, sendImage } from '../whatsapp/provider.js';
import { putPrivateAsset } from '../storage/privateUploads.js';
import { r2PrivateUrl } from '../storage/privateAssetUrl.js';
import { listWaplifyTemplates, syncWaplifyTemplates } from '../whatsapp/waplifyClient.js';
import { WhatsAppSendError } from '../whatsapp/whatsappClient.js';
import { CHECKING_NOTE } from './unconfirmedSend.js';
import {
  canReplyToChat, getChat, windowOpen, windowClosesAt, WINDOW_MS,
} from './chatPanelService.js';
import { claimIfUnowned } from './chatOwnerService.js';
import { getAiReplyStyle } from '../../config/whatsappAssistant.js';
import { recordPanelReply } from '../gtmMetricsService.js';
import { recordMessageSent } from '../salesActivityService.js';

/**
 * A salesperson replies to a customer's WhatsApp chat from the panel
 * (POST /api/v1/staff/whatsapp-chats/:phone/reply).
 *
 * Rules, in order:
 *   - the chat exists (the customer wrote to us — we never cold-message from here);
 *   - the same panel key twice (double-click, retried request) sends ONCE: the key is
 *     claimed in one atomic write before the provider is called, and a repeat gets back
 *     what happened the first time. At most once: a send that died mid-call is left
 *     as "sending" / "failed" for a person to check, never re-sent by us;
 *   - a customer who replied STOP gets nothing;
 *   - WHATSAPP_MODE: off → refused; shadow (or a number not on WHATSAPP_TEST_RECIPIENTS)
 *     → stored as a draft, nothing sent; live → sent through Waplify;
 *   - Meta's 24-hour rule: free text only within 24 hours of the customer's last
 *     message. After that, only an APPROVED template (no media) can be sent.
 *   - a staff reply takes the chat over: the assistant goes quiet on it (paused; with
 *     AI_REPLY_STYLE=salesman, quiet for AI_HUMAN_ACTIVE_MINUTES instead).
 *
 * Never logs message text — only who, which number (last 4 digits) and the outcome.
 */

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** Waplify / WhatsApp: a photo is a JPEG or PNG of 5 MB at most; a caption 1,024 characters. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const CAPTION_MAX = 1024;
export const PHOTO_FOLDER = 'whatsapp-chat'; // a PRIVATE prefix (storage/assetScope.js)
// How long Waplify / Meta may fetch the photo we send. Meta fetches it at send time.
const PHOTO_LINK_TTL_S = 2 * 60 * 60;

/** JPEG or PNG by its first bytes (never the file name or the browser's word). */
export function photoMimeOf(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  return null;
}
const MAX_PARAM = 500;
const TEMPLATE_CACHE_MS = 2 * 60 * 1000;
// "Refresh list" and a send of a name we do not know re-read Waplify, but never more
// often than this (Waplify allows 100 requests a minute per key, shared with sends).
const TEMPLATE_REFRESH_FLOOR_MS = 15 * 1000;
// A forced refresh also asks Waplify to pull from Meta, at most this often.
const TEMPLATE_SYNC_FLOOR_MS = 60 * 1000;

const fail = (message, status) => new AppError(message, status, { expose: true });
const tail = (phone) => `…${String(phone).slice(-4)}`;

export { canReplyToChat, windowOpen, windowClosesAt, WINDOW_MS };

// ── templates ───────────────────────────────────────────────────────────────

let templateCache = null; // { at, list, unavailable }
let lastSyncAt = 0;
export const _resetTemplateCache = () => { templateCache = null; lastSyncAt = 0; };

const variableCountOf = (t) => {
  const declared = Number(t.variable_count);
  if (Number.isInteger(declared) && declared >= 0) return declared;
  const found = new Set((String(t.body || '').match(/\{\{(\d+)\}\}/g) || []));
  return found.size;
};

/**
 * Why an approved-or-not template cannot be sent from the panel's text box, or null
 * when it can. Before 2026-12-16 these were dropped without a word, so a salesperson
 * looking for an approved template that needs a photo saw "not found" and assumed
 * the sync was broken.
 */
export function whyUnusable(t) {
  const status = String(t.status || '').toUpperCase();
  if (status !== 'APPROVED') {
    if (status === 'PENDING' || status === 'IN_REVIEW' || status === 'SUBMITTED') return 'Waiting for Meta to approve it.';
    if (status === 'REJECTED') return 'Meta rejected it. Fix it in Waplify and submit it again.';
    if (status === 'PAUSED' || status === 'DISABLED') return 'Meta paused it (customers blocked or reported it). Check it in Waplify.';
    return `Not approved (${status ? status.toLowerCase() : 'no status'}).`;
  }
  if (t.requires_media || ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(String(t.header_format || '').toUpperCase())) {
    return 'Needs a photo, video or file at the top. Send it from Waplify.';
  }
  if (String(t.parameter_format || 'POSITIONAL').toUpperCase() === 'NAMED') {
    return 'Uses named blanks like {{name}}. Send it from Waplify, or re-create it with {{1}}, {{2}}.';
  }
  return null;
}

async function readTemplates(cfg, fetchImpl, now, { sync = false } = {}) {
  if (sync && now.getTime() - lastSyncAt >= TEMPLATE_SYNC_FLOOR_MS) {
    lastSyncAt = now.getTime();
    // Best effort: a failed sync still lets us read what Waplify already has.
    await syncWaplifyTemplates(cfg, fetchImpl)
      .then((r) => console.log(`[SalesChat] Waplify template sync: ${r.total ?? '?'} at Meta, ${r.created ?? 0} new, ${r.updated ?? 0} changed, ${r.deleted ?? 0} removed`))
      .catch((err) => console.warn(`[SalesChat] Waplify template sync failed: ${err.message}`));
  }
  const raw = await listWaplifyTemplates(cfg, fetchImpl);
  const list = [];
  const unavailable = [];
  const names = new Set();
  for (const t of raw) {
    if (!t || typeof t.name !== 'string' || !t.name) continue;
    const why = whyUnusable(t);
    if (why) {
      unavailable.push({ name: t.name, why });
    } else if (!names.has(t.name)) {
      // One entry per name: a send picks the template by name, so a second language
      // version of the same name adds nothing the picker could tell apart.
      names.add(t.name);
      list.push({ name: t.name, body: String(t.body || '').slice(0, 1024), variables: variableCountOf(t) });
    }
  }
  const byName = (x, y) => x.name.localeCompare(y.name);
  // A name that is usable in one language is not "unavailable".
  const blocked = unavailable.filter((u) => !names.has(u.name)).sort(byName)
    .filter((u, i, arr) => i === 0 || arr[i - 1].name !== u.name);
  templateCache = { at: now.getTime(), list: list.sort(byName), unavailable: blocked };
  return templateCache;
}

const shapeOf = (cache, reason = null) => ({
  templates: cache.list,
  unavailable: cache.unavailable,
  fetchedAt: new Date(cache.at).toISOString(),
  reason,
});

/**
 * Approved templates a salesperson can send once the 24-hour window has closed, plus
 * the ones that exist but cannot be sent here and why.
 *
 * `fresh: true` first asks Waplify to pull the templates from Meta, then re-reads
 * them (the "Refresh list" button, and a send of a name the cached list does not have
 * — a template approved in Meta a minute ago that Waplify had not copied yet). On a failed read the
 * last good list is still served, with a reason saying so, instead of an empty picker.
 *
 * @returns {Promise<{ templates: {name: string, body: string, variables: number}[],
 *   unavailable: {name: string, why: string}[], fetchedAt: string|null, reason: string|null }>}
 */
export async function listReplyTemplates({ fetchImpl, now = new Date(), fresh = false } = {}) {
  const cfg = getWhatsAppConfig(toE164India);
  const none = (reason) => ({ templates: [], unavailable: [], fetchedAt: null, reason });
  if (!cfg) return none('WhatsApp sending is switched off.');
  if (cfg.provider !== 'waplify' || !cfg.apiKey) return none('Templates are read from Waplify, which is not connected.');
  const age = templateCache ? now.getTime() - templateCache.at : Infinity;
  if (age < (fresh ? TEMPLATE_REFRESH_FLOOR_MS : TEMPLATE_CACHE_MS)) return shapeOf(templateCache);
  try {
    return shapeOf(await readTemplates(cfg, fetchImpl, now, { sync: fresh }));
  } catch (err) {
    console.warn(`[SalesChat] Could not read the WhatsApp templates: ${err.message}`);
    if (templateCache) {
      return shapeOf(templateCache, 'Waplify did not answer just now, so this is the last list we read. Press "Refresh list" in a minute.');
    }
    return none('Could not read the templates from Waplify. Press "Refresh list" in a minute.');
  }
}

/** The template's text with {{1}}… filled in — what the customer reads, kept on the chat. */
export const fillTemplate = (body, params) => String(body || '')
  .replace(/\{\{(\d+)\}\}/g, (m, n) => (params[Number(n) - 1] ?? m));

// ── send ────────────────────────────────────────────────────────────────────

function readInput({ text, template, params, clientKey, photo }) {
  const key = typeof clientKey === 'string' ? clientKey : '';
  if (!KEY_RE.test(key)) throw fail('Missing send key. Reload the page and try again.', 400);
  if (photo) {
    if (typeof template === 'string' && template.trim()) throw fail('Send a photo or a template, not both.', 400);
    const buffer = photo.buffer;
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw fail('The photo is empty. Try again.', 400);
    if (buffer.length > PHOTO_MAX_BYTES) throw fail('The photo is too large (5 MB at most).', 400);
    const mime = photoMimeOf(buffer);
    if (!mime) throw fail('WhatsApp takes a JPG or PNG photo here.', 400);
    const caption = typeof text === 'string' ? text.trim() : '';
    if (caption.length > CAPTION_MAX) throw fail('A photo caption can be 1,024 characters at most.', 400);
    return { key, photo: { buffer, mime }, caption };
  }
  const hasText = typeof text === 'string' && text.trim() !== '';
  const hasTemplate = typeof template === 'string' && template.trim() !== '';
  if (hasText === hasTemplate) throw fail('Write a message or pick a template (one of the two).', 400);
  if (hasText) {
    const body = text.trim();
    if (body.length > 4096) throw fail('The message is too long (4,096 characters at most).', 400);
    return { key, text: body };
  }
  const list = Array.isArray(params) ? params : [];
  if (list.some((p) => typeof p !== 'string')) throw fail('Fill every blank in the template.', 400);
  return { key, template: template.trim(), params: list.map((p) => p.trim()) };
}

/**
 * @param {string} rawPhone
 * @param {object} user - req.user
 * @param {{ text?: string, template?: string, params?: string[], clientKey: string }} input
 * @param {{ fetchImpl?: typeof fetch, now?: Date }} [opts]
 * @returns {Promise<{ outcome: 'sent'|'shadow'|'failed'|'duplicate', reason?: string, chat: object }>}
 */
export async function sendStaffReply(rawPhone, user, input, { fetchImpl, now = new Date() } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) throw fail('Chat not found', 404);
  const want = readInput(input || {});
  const conv = await conversations.get(phone);
  if (!conv) throw fail('Chat not found', 404);
  if (!canReplyToChat(user, conv)) {
    throw fail(`This chat is ${conv.ownerName || 'someone else'}'s. Ask them, or the GTM head to move it to you.`, 403);
  }

  // A repeat of a send we already took: report it, never send again.
  if (await conversations.findStaffSend(phone, want.key)) return { outcome: 'duplicate', chat: await getChat(phone, { user, now }) };

  if (await isOptedOut(phone)) {
    throw fail('This customer replied STOP, so WhatsApp messages to them are off. They can turn them back on by sending START.', 409);
  }
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg) throw fail('Sending WhatsApp messages is switched off right now.', 503);
  if (cfg.provider !== 'waplify') throw fail('Replies from the panel need Waplify, which is not the WhatsApp provider right now.', 503);

  let body;
  let template = null;
  if (want.photo) {
    if (!windowOpen(conv, now)) {
      throw fail('It has been more than 24 hours since this customer last wrote, so WhatsApp only allows an approved template now. Photos can be sent again once they reply.', 422);
    }
    body = want.caption;
  } else if (want.text) {
    if (!windowOpen(conv, now)) {
      throw fail('It has been more than 24 hours since this customer last wrote, so WhatsApp only allows an approved template now. Pick one under "Send a template".', 422);
    }
    body = want.text;
  } else {
    let found = await listReplyTemplates({ fetchImpl, now });
    template = found.templates.find((t) => t.name === want.template);
    // Approved since the list was cached: read Waplify again before saying no.
    if (!template) {
      found = await listReplyTemplates({ fetchImpl, now, fresh: true });
      template = found.templates.find((t) => t.name === want.template);
    }
    if (!template) {
      const blocked = found.unavailable.find((u) => u.name === want.template);
      throw fail(blocked ? `That template cannot be sent from here: ${blocked.why}` : (found.reason || 'That template is not approved or no longer exists. Pick another one.'), 422);
    }
    if (want.params.length !== template.variables || want.params.some((p) => !p || p.length > MAX_PARAM)) {
      throw fail(`Fill every blank in the template (${template.variables} needed).`, 400);
    }
    body = fillTemplate(template.body, want.params) || `[Template: ${template.name}]`;
  }

  const claim = await conversations.claimStaffSend(
    phone, want.key, {
      text: body, template: template?.name, staff: user._id, staffName: user.name,
      ...(want.photo ? { type: 'image' } : {}),
      // salesman: the AI goes quiet on its own while this reply is recent — no pause.
      pause: getAiReplyStyle() !== 'salesman',
    }, now,
  );
  if (claim === 'duplicate') return { outcome: 'duplicate', chat: await getChat(phone, { user, now }) };
  // Replying on a chat nobody owns makes it yours.
  if (!conv.owner) await claimIfUnowned(phone, user, now).catch((err) => console.warn(`[SalesChat] Could not claim ${tail(phone)}: ${err.message}`));

  // A photo: our private copy first (the panel shows it, and Waplify fetches it from a
  // short-lived signed link). Stored even in practice mode, so the draft shows the photo.
  let stored = null;
  if (want.photo) {
    try {
      const ext = want.photo.mime === 'image/png' ? 'png' : 'jpg';
      stored = await putPrivateAsset({
        buffer: want.photo.buffer,
        folder: PHOTO_FOLDER,
        basename: `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`,
        contentType: want.photo.mime,
        // Cloudinary (dev only; production is R2's private bucket): a public link with a
        // random name, because Waplify must be able to fetch it.
        cloudinaryPrivate: false,
      });
    } catch (err) {
      const note = 'Not sent: the photo could not be saved. Try again.';
      await conversations.settleStaffSend(phone, want.key, { state: 'failed', note }).catch(() => {});
      console.warn(`[SalesChat] Photo for ${tail(phone)} could not be stored: ${err.message}`);
      return { outcome: 'failed', reason: note, chat: await getChat(phone, { user, now }) };
    }
  }
  const media = stored
    ? { publicId: stored.publicId, provider: stored.provider, mime: want.photo.mime, ...(stored.url ? { storedUrl: stored.url } : {}) }
    : undefined;

  const testOnly = cfg.testRecipients && !cfg.testRecipients.has(phone);
  if (cfg.mode !== 'live' || testOnly) {
    await conversations.settleStaffSend(phone, want.key, {
      state: 'shadow',
      media,
      note: testOnly ? 'Not sent: only the test numbers receive WhatsApp messages right now.' : 'Not sent: WhatsApp is in practice mode.',
    });
    return { outcome: 'shadow', chat: await getChat(phone, { user, now }) };
  }

  // Only the provider call decides "sent" or "not sent". Once WhatsApp has accepted
  // the message, a database or panel hiccup afterwards must never show it as
  // "Not sent": the salesperson would send it again and the customer gets it twice.
  let sent;
  try {
    const msg = { to: phone, contactName: conv.contactName };
    if (stored) {
      const mediaUrl = stored.provider === 'r2'
        ? await r2PrivateUrl({ key: stored.publicId, ttlSeconds: PHOTO_LINK_TTL_S, contentType: want.photo.mime })
        : stored.url;
      sent = await sendImage({ ...msg, mediaUrl, caption: body }, cfg, fetchImpl);
    } else if (template) {
      sent = await sendTemplate({ ...msg, template: template.name, params: want.params, language: cfg.language }, cfg, fetchImpl);
    } else {
      sent = await sendText({ ...msg, text: body }, cfg, fetchImpl);
    }
  } catch (err) {
    let note;
    // Waplify timed out, the network dropped, or it answered 5xx: it may still have
    // sent it. Its message.sent echo settles which (services/rexa/unconfirmedSend.js).
    let unconfirmed = false;
    if (err instanceof WhatsAppSendError && err.windowClosed) {
      note = 'Not sent: the 24-hour window has closed. Send an approved template instead.';
    } else if (err instanceof WhatsAppSendError && err.httpStatus === 429) {
      // Waplify refused it outright (100 requests a minute per key): nothing went out.
      note = 'Not sent: WhatsApp is busy right now. Wait a minute, then send it again.';
    } else if (err instanceof WhatsAppSendError && err.transient) {
      unconfirmed = true;
      note = CHECKING_NOTE;
    } else {
      note = `Not sent: ${String(err.message || 'unknown error').slice(0, 250)}`;
    }
    await conversations.settleStaffSend(phone, want.key, { state: 'failed', note, media, unconfirmed }).catch(() => {});
    console.warn(`[SalesChat] Staff reply to ${tail(phone)} failed: ${err.message}`);
    if (!(err instanceof WhatsAppSendError)) throw err;
    // checking: the panel clears the box, so one more click cannot send it twice.
    return { outcome: 'failed', reason: note, checking: unconfirmed, chat: await getChat(phone, { user, now }) };
  }

  console.log(`[SalesChat] Staff reply sent to ${tail(phone)} by ${user._id}${template ? ' (template)' : ''}${stored ? ' (photo)' : ''}`);
  await settleSent(phone, want.key, { state: 'sent', waId: sent?.messageId, media });
  // GTM reply time + chats responded to (services/gtmMetricsService.js). Never throws.
  await recordPanelReply({ user, phone, messagesBefore: conv.messages, sentAt: now });
  // Messages sent + the daily follow-up target (services/salesActivityService.js). Never throws.
  await recordMessageSent({ user, phone, key: want.key, at: now });
  let chat = null;
  try {
    chat = await getChat(phone, { user, now });
  } catch (err) {
    // The panel re-reads the chat itself when `chat` is null.
    console.warn(`[SalesChat] Reply to ${tail(phone)} sent, but the chat could not be re-read: ${err.message}`);
  }
  return { outcome: 'sent', chat };
}

/**
 * Record a reply WhatsApp already accepted. Retried, because the message really went
 * out. If every try fails it stays `sending` (the panel says it may have gone out),
 * never `failed`, and the error is logged loudly.
 */
async function settleSent(phone, key, fields, tries = 3) {
  for (let i = 1; i <= tries; i += 1) {
    try {
      await conversations.settleStaffSend(phone, key, fields);
      return true;
    } catch (err) {
      if (i === tries) {
        console.error(`[SalesChat] Reply to ${tail(phone)} WAS sent but could not be recorded: ${err.message}`);
        return false;
      }
      await new Promise((r) => { setTimeout(r, 200 * i); });
    }
  }
  return false;
}

export default { sendStaffReply, listReplyTemplates, whyUnusable, canReplyToChat, windowOpen, windowClosesAt, fillTemplate };
