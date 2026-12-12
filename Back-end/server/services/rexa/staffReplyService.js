import AppError from '../../utils/AppError.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import { toE164India } from '../../utils/identity.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import { sendText, sendTemplate } from '../whatsapp/provider.js';
import { listWaplifyTemplates } from '../whatsapp/waplifyClient.js';
import { WhatsAppSendError } from '../whatsapp/whatsappClient.js';
import {
  canReplyToChat, getChat, windowOpen, windowClosesAt, WINDOW_MS,
} from './chatPanelService.js';
import { claimIfUnowned } from './chatOwnerService.js';
import { getAiReplyStyle } from '../../config/whatsappAssistant.js';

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
const MAX_PARAM = 500;
const TEMPLATE_CACHE_MS = 5 * 60 * 1000;

const fail = (message, status) => new AppError(message, status, { expose: true });
const tail = (phone) => `…${String(phone).slice(-4)}`;

export { canReplyToChat, windowOpen, windowClosesAt, WINDOW_MS };

// ── templates ───────────────────────────────────────────────────────────────

let templateCache = null; // { at, list }
export const _resetTemplateCache = () => { templateCache = null; };

const variableCountOf = (t) => {
  const declared = Number(t.variable_count);
  if (Number.isInteger(declared) && declared >= 0) return declared;
  const found = new Set((String(t.body || '').match(/\{\{(\d+)\}\}/g) || []));
  return found.size;
};

/** Only what a person can send from a text box: approved, no photo/video/document header. */
const usable = (t) => t && typeof t.name === 'string' && t.name
  && String(t.status || '').toUpperCase() === 'APPROVED'
  && !t.requires_media
  && !['IMAGE', 'VIDEO', 'DOCUMENT'].includes(String(t.header_format || '').toUpperCase())
  && String(t.parameter_format || 'POSITIONAL').toUpperCase() !== 'NAMED';

/**
 * Approved templates a salesperson can send once the 24-hour window has closed.
 * @returns {Promise<{ templates: {name: string, body: string, variables: number}[], reason: string|null }>}
 */
export async function listReplyTemplates({ fetchImpl, now = new Date() } = {}) {
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg) return { templates: [], reason: 'WhatsApp sending is switched off.' };
  if (cfg.provider !== 'waplify' || !cfg.apiKey) return { templates: [], reason: 'Templates are read from Waplify, which is not connected.' };
  if (templateCache && now.getTime() - templateCache.at < TEMPLATE_CACHE_MS) return { templates: templateCache.list, reason: null };
  try {
    const raw = await listWaplifyTemplates(cfg, fetchImpl);
    const list = raw.filter(usable).map((t) => ({
      name: t.name, body: String(t.body || '').slice(0, 1024), variables: variableCountOf(t),
    })).sort((a, b) => a.name.localeCompare(b.name));
    templateCache = { at: now.getTime(), list };
    return { templates: list, reason: null };
  } catch (err) {
    console.warn(`[SalesChat] Could not read the WhatsApp templates: ${err.message}`);
    return { templates: [], reason: 'Could not read the templates from Waplify. Try again in a minute.' };
  }
}

/** The template's text with {{1}}… filled in — what the customer reads, kept on the chat. */
export const fillTemplate = (body, params) => String(body || '')
  .replace(/\{\{(\d+)\}\}/g, (m, n) => (params[Number(n) - 1] ?? m));

// ── send ────────────────────────────────────────────────────────────────────

function readInput({ text, template, params, clientKey }) {
  const key = typeof clientKey === 'string' ? clientKey : '';
  if (!KEY_RE.test(key)) throw fail('Missing send key. Reload the page and try again.', 400);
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
  if (want.text) {
    if (!windowOpen(conv, now)) {
      throw fail('It has been more than 24 hours since this customer last wrote, so WhatsApp only allows an approved template now. Pick one under "Send a template".', 422);
    }
    body = want.text;
  } else {
    const { templates, reason } = await listReplyTemplates({ fetchImpl, now });
    template = templates.find((t) => t.name === want.template);
    if (!template) throw fail(reason || 'That template is not approved or no longer exists. Pick another one.', 422);
    if (want.params.length !== template.variables || want.params.some((p) => !p || p.length > MAX_PARAM)) {
      throw fail(`Fill every blank in the template (${template.variables} needed).`, 400);
    }
    body = fillTemplate(template.body, want.params) || `[Template: ${template.name}]`;
  }

  const claim = await conversations.claimStaffSend(
    phone, want.key, {
      text: body, template: template?.name, staff: user._id, staffName: user.name,
      // salesman: the AI goes quiet on its own while this reply is recent — no pause.
      pause: getAiReplyStyle() !== 'salesman',
    }, now,
  );
  if (claim === 'duplicate') return { outcome: 'duplicate', chat: await getChat(phone, { user, now }) };
  // Replying on a chat nobody owns makes it yours.
  if (!conv.owner) await claimIfUnowned(phone, user, now).catch((err) => console.warn(`[SalesChat] Could not claim ${tail(phone)}: ${err.message}`));

  const testOnly = cfg.testRecipients && !cfg.testRecipients.has(phone);
  if (cfg.mode !== 'live' || testOnly) {
    await conversations.settleStaffSend(phone, want.key, {
      state: 'shadow',
      note: testOnly ? 'Not sent: only the test numbers receive WhatsApp messages right now.' : 'Not sent: WhatsApp is in practice mode.',
    });
    return { outcome: 'shadow', chat: await getChat(phone, { user, now }) };
  }

  try {
    const msg = { to: phone, contactName: conv.contactName };
    const { messageId } = template
      ? await sendTemplate({ ...msg, template: template.name, params: want.params, language: cfg.language }, cfg, fetchImpl)
      : await sendText({ ...msg, text: body }, cfg, fetchImpl);
    await conversations.settleStaffSend(phone, want.key, { state: 'sent', waId: messageId });
    console.log(`[SalesChat] Staff reply sent to ${tail(phone)} by ${user._id}${template ? ' (template)' : ''}`);
    return { outcome: 'sent', chat: await getChat(phone, { user, now }) };
  } catch (err) {
    let note;
    if (err instanceof WhatsAppSendError && err.windowClosed) {
      note = 'Not sent: the 24-hour window has closed. Send an approved template instead.';
    } else if (err instanceof WhatsAppSendError && err.transient) {
      note = 'WhatsApp did not answer in time. It may or may not have reached the customer: check before sending again.';
    } else {
      note = `Not sent: ${String(err.message || 'unknown error').slice(0, 250)}`;
    }
    await conversations.settleStaffSend(phone, want.key, { state: 'failed', note }).catch(() => {});
    console.warn(`[SalesChat] Staff reply to ${tail(phone)} failed: ${err.message}`);
    if (!(err instanceof WhatsAppSendError)) throw err;
    return { outcome: 'failed', reason: note, chat: await getChat(phone, { user, now }) };
  }
}

export default { sendStaffReply, listReplyTemplates, canReplyToChat, windowOpen, windowClosesAt, fillTemplate };
