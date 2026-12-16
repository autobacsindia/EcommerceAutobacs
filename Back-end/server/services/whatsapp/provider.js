/**
 * The one door to a WhatsApp provider. orderWhatsAppService calls `sendTemplate`;
 * which provider answers is config (WHATSAPP_PROVIDER), not code. Both clients take
 * the same message and throw the same WhatsAppSendError, so the service's retry and
 * once-only rules do not care which one ran.
 */

import { sendTemplateMessage, WhatsAppSendError } from './whatsappClient.js';
import { sendWaplifyTemplate, sendWaplifyText, sendWaplifyImage } from './waplifyClient.js';

/** NotificationLog.provider for each WHATSAPP_PROVIDER value. */
export const LOG_PROVIDER = Object.freeze({ waplify: 'waplify', meta: 'meta' });

/**
 * @param {{to: string, template: string, language: string, params: string[], contactName?: string}} msg
 * @param {object} cfg - from config/whatsapp.getWhatsAppConfig (live mode)
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{messageId: string}>}
 */
export function sendTemplate(msg, cfg, fetchImpl) {
  if (cfg.provider === 'meta') return sendTemplateMessage(msg, cfg, fetchImpl);
  return sendWaplifyTemplate(msg, cfg, fetchImpl);
}

/**
 * A free-text reply inside the 24-hour window (the customer assistant). Waplify only:
 * the Meta-direct client sends templates and nothing else, so on that provider this is
 * a permanent refusal rather than a second sender.
 *
 * @param {{to: string, text: string, contactName?: string}} msg
 * @param {object} cfg - from config/whatsapp.getWhatsAppConfig (live mode)
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{messageId: string}>}
 */
export function sendText(msg, cfg, fetchImpl) {
  if (cfg.provider !== 'waplify') {
    return Promise.reject(new WhatsAppSendError('Free-text replies need WHATSAPP_PROVIDER=waplify', { transient: false }));
  }
  return sendWaplifyText(msg, cfg, fetchImpl);
}

/**
 * A photo inside the 24-hour window (a salesperson's reply). Waplify only, like sendText.
 * @param {{to: string, mediaUrl: string, caption?: string, contactName?: string}} msg
 */
export function sendImage(msg, cfg, fetchImpl) {
  if (cfg.provider !== 'waplify') {
    return Promise.reject(new WhatsAppSendError('Photo replies need WHATSAPP_PROVIDER=waplify', { transient: false }));
  }
  return sendWaplifyImage(msg, cfg, fetchImpl);
}

export default { sendTemplate, sendText, sendImage, LOG_PROVIDER };
