/**
 * The one door to a WhatsApp provider. orderWhatsAppService calls `sendTemplate`;
 * which provider answers is config (WHATSAPP_PROVIDER), not code. Both clients take
 * the same message and throw the same WhatsAppSendError, so the service's retry and
 * once-only rules do not care which one ran.
 */

import { sendTemplateMessage } from './whatsappClient.js';
import { sendWaplifyTemplate } from './waplifyClient.js';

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

export default { sendTemplate, LOG_PROVIDER };
