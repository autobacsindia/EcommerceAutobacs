/**
 * Resolve and reopen a customer chat, WhatsApp and Instagram alike (owner 2026-12-27).
 * The same reasons as leads (leadResolveService). The chat leaves the lists and the
 * "waiting" counts; its messages stay as long as any chat's do. When the customer
 * writes again it comes back by itself (repository recordInbound). It closes the CHAT
 * only: a lead for the same customer stays open and the form says so.
 * Never sends the customer anything.
 */
import AppError from '../utils/AppError.js';
import whatsapp from '../repositories/whatsappConversationRepository.js';
import instagram from '../repositories/instagramConversationRepository.js';
import { canResolveChat, getChat } from './rexa/chatPanelService.js';
import { chatIdFromParam, getDm } from './instagram/dmPanelService.js';
import { readResolve, resolveForm } from './leadResolveService.js';
import { OPEN_LEAD_STATUSES } from '../config/leadConstants.js';
import { toE164India } from '../utils/identity.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
const time = (d) => (d ? new Date(d).getTime() : null);

const CHANNELS = {
  whatsapp: { chats: whatsapp, idOf: toE164India, show: (id, user) => getChat(id, { user }) },
  instagram: { chats: instagram, idOf: chatIdFromParam, show: (id, user) => getDm(id, { user }) },
};

async function open(channel, user, rawId) {
  const ch = CHANNELS[channel];
  const id = ch.idOf(rawId);
  const conv = id ? await ch.chats.summaryOf(id) : null;
  if (!conv) throw fail('Chat not found', 404);
  if (!canResolveChat(user, conv)) throw fail('Only the person handling this chat, the GTM head or the admin can do this', 403);
  return { ch, id, conv, answer: async (outcome) => ({ outcome, chat: await ch.show(id, user) }) };
}

/** GET …/:id/resolve — the reasons, and whether this customer has an open lead too. */
export async function chatResolveInfo(channel, user, rawId) {
  const { ch, id } = await open(channel, user, rawId);
  const chat = await ch.show(id, user);
  return { ...resolveForm(), otherOpenLeads: OPEN_LEAD_STATUSES.includes(chat?.lead?.status) ? 1 : 0, openQuotations: [] };
}

/**
 * POST …/:id/resolve { reason, note?, lastInboundAt? } → { outcome: 'resolved' |
 * 'already_resolved' | 'changed', chat }. `lastInboundAt` is the newest customer message
 * the person was looking at: if another came since, nothing is closed.
 */
export async function resolveChat(channel, user, rawId, body = {}) {
  const { ch, id, conv, answer } = await open(channel, user, rawId);
  if (conv.resolution) return answer('already_resolved');
  const { reason, note } = readResolve(body);
  if (body.lastInboundAt !== undefined && time(body.lastInboundAt) !== time(conv.lastInboundAt)) return answer('changed');
  const saved = await ch.chats.resolve(id, {
    owner: conv.owner, lastInboundAt: conv.lastInboundAt,
    resolution: { at: new Date(), by: user._id, byName: user.name || '', reason, note },
  });
  if (saved) return answer('resolved');
  return answer((await ch.chats.summaryOf(id))?.resolution ? 'already_resolved' : 'changed');
}

/** POST …/:id/reopen → { outcome: 'reopened' | 'already_open', chat } */
export async function reopenChat(channel, user, rawId) {
  const { ch, id, answer } = await open(channel, user, rawId);
  const done = await ch.chats.reopen(id, { by: user._id, byName: user.name || '', at: new Date() });
  return answer(done ? 'reopened' : 'already_open');
}
