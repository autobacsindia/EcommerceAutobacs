/**
 * "We missed your call, your salesperson will call you back": one WhatsApp message to a
 * customer whose own salesperson could not pick up (owner, 2026-12-31).
 *
 * Queued on the missed call (`callback.text: 'due'`) and sent by the minute sweep, so a
 * customer who rings again at once and is answered gets nothing. At most one per customer
 * in QUIET_MS, however often they ring.
 *
 * The same checks as every other WhatsApp message: channel mode (shadow logs, sends
 * nothing), STOP, test recipients, the daily limit. Claimed before sending: a server that
 * stops half-way loses the message rather than sending it twice. A temporary failure is
 * tried again until the call is LOOKBACK_MS old.
 *
 * Off unless CALL_BUSY_TEXT=on AND WHATSAPP_TEMPLATE_MISSED_CALL names a template Meta
 * approved (docs/whatsapp-templates.md).
 */
import * as Sentry from '@sentry/node';
import phoneCalls from '../../repositories/phoneCallRepository.js';
import notificationLogRepository from '../../repositories/notificationLogRepository.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { toE164India } from '../../utils/identity.js';
import { firstName } from '../leadAutoAssign/alerts.js';
import { sendTemplate, LOG_PROVIDER } from '../whatsapp/provider.js';
import { isOptedOut } from '../whatsapp/optOutService.js';
import { takeDailySlot } from '../whatsapp/dailyLimit.js';

const LOOKBACK_MS = 30 * 60_000;
const QUIET_MS = 12 * 3600_000;
const BATCH = 25;

export const callBackTextOn = () => process.env.CALL_BUSY_TEXT === 'on';

async function log(fields) {
  try {
    await notificationLogRepository.upsertByNotificationId(fields.notificationId, fields);
  } catch (err) {
    console.error(`[CallBackText] log not written ${fields.notificationId}: ${err.message}`);
  }
}

/** One claimed call → the state it ends in ('due' = try again). */
async function sendOne(call, cfg, now, send) {
  const to = toE164India(call.callerPhone);
  if (!to) return 'skipped';
  if (await phoneCalls.textedSince(call.callerPhone, new Date(now.getTime() - QUIET_MS), call._id)) return 'skipped';
  const template = cfg.templates.missed_call;
  const base = {
    notificationId: `wa:call:${call._id}`, type: 'whatsapp', event: 'missed_call_reply', recipient: to,
    customerPhone: call.callerPhone, ...(call.customerName ? { customerName: call.customerName } : {}),
    provider: LOG_PROVIDER[cfg.provider] || 'waplify', metadata: { template, mode: cfg.mode },
  };
  const skip = async (why) => { await log({ ...base, status: 'skipped', errorMessage: why }); return 'skipped'; };
  if (await isOptedOut(to)) return skip('Customer replied STOP on WhatsApp');
  if (cfg.testRecipients && !cfg.testRecipients.has(to)) return skip('Test mode: number not in WHATSAPP_TEST_RECIPIENTS');
  if (cfg.mode !== 'live') { await log({ ...base, status: 'shadow' }); return 'shadow'; }
  if (!(await takeDailySlot(cfg.dailyLimit)).allowed) return skip('Daily WhatsApp limit reached');

  const params = [firstName(call.customerName) || 'there', firstName(call.callback?.ownerName) || 'Your salesperson'];
  try {
    const { messageId } = await send({ to, template, language: cfg.language, params, contactName: call.customerName || '' }, cfg);
    await log({ ...base, status: 'success', providerId: messageId, errorMessage: null, deliveryStatus: 'accepted', deliveryStatusAt: now });
    return 'sent';
  } catch (err) {
    const again = err?.transient !== false;
    await log({ ...base, status: again ? 'retrying' : 'failed', errorMessage: String(err?.message || 'unknown error').slice(0, 500) });
    return again ? 'due' : 'failed';
  }
}

/** Send what is due. Never throws. @returns {Promise<number>} messages sent */
export async function sendCallBackTexts(now = new Date(), { sendText = sendTemplate } = {}) {
  if (!callBackTextOn()) return 0;
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg?.templates.missed_call) return 0;
  let sent = 0;
  try {
    for (const { _id } of await phoneCalls.findTextsDue(new Date(now.getTime() - LOOKBACK_MS), BATCH)) {
      const call = await phoneCalls.moveText(_id, 'due', 'sending');
      if (!call) continue;
      const state = await sendOne(call, cfg, now, sendText);
      await phoneCalls.moveText(_id, 'sending', state);
      if (state === 'sent') sent += 1;
    }
  } catch (err) {
    console.error('[CallBackText] sweep failed:', err.message);
    Sentry.captureException(err, { tags: { component: 'call-back-text' } });
  }
  return sent;
}
