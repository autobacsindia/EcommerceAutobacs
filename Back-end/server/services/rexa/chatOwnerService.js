import * as Sentry from '@sentry/node';
import AppError from '../../utils/AppError.js';
import counterRepository from '../../repositories/counterRepository.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { toE164India } from '../../utils/identity.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { listWaplifyAgents, assignWaplifyConversation } from '../whatsapp/waplifyClient.js';
import { leadForPhone, getChat } from './chatPanelService.js';

/**
 * Who owns a customer's WhatsApp chat in the sales panel.
 *
 * The panel owns assignment — not Waplify. On a customer's first message the chat goes
 * to the person following up on their lead; with no such person, to the next member
 * of the GTM team in turn (round-robin over active, non-head members; the heads only
 * when the team has no members). The GTM head or the admin can move it. Only the
 * owner, the GTM head and the admin may reply on it (chatPanelService.canReplyToChat);
 * replying on an unowned chat makes it yours.
 *
 * Waplify CAN take an assignment (POST /conversations/{phone}/assign), so with
 * WAPLIFY_ASSIGN_SYNC=on (and WHATSAPP_MODE=live) the owner is mirrored there too,
 * matched by e-mail to a Waplify agent — so the call lands with the same person in the
 * Waplify app. Best effort: a missing agent or an error is logged, never fatal.
 * Waplify has no API for an agent's Available/Away state, so the turn order ignores it.
 */

export const ROUND_ROBIN_COUNTER = 'whatsapp-chat-owner';
const AGENT_CACHE_MS = 10 * 60 * 1000;
const fail = (message, status) => new AppError(message, status, { expose: true });
const tail = (phone) => `…${String(phone).slice(-4)}`;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

const isSales = (u) => gtmRoleOf(u) !== null;
export const canMoveChats = (u) => u?.role === 'admin' || gtmRoleOf(u) === 'head';

/** The GTM people a chat can be given to, in a stable order. */
async function salesTeam() {
  const people = (await userRepository.findActiveStaff(STAFF_TEAMS.SALES)).filter(isSales);
  return people.sort((a, b) => idOf(a).localeCompare(idOf(b)));
}

/** Next in turn. Heads oversee: they get chats only when there is no one else. */
export async function nextInTurn() {
  const team = await salesTeam();
  const members = team.filter((u) => !u.staff?.isHead);
  const pool = members.length ? members : team;
  if (!pool.length) return null;
  const seq = await counterRepository.next(ROUND_ROBIN_COUNTER);
  return pool[(seq - 1) % pool.length];
}

// ── Waplify mirror ──────────────────────────────────────────────────────────

let agentCache = null; // { at, agents }
export const _resetAgentCache = () => { agentCache = null; };

/** Mirror the owner onto the Waplify conversation. Never throws. */
export async function syncOwnerToWaplify(phone, user, { fetchImpl, now = new Date() } = {}) {
  if (String(process.env.WAPLIFY_ASSIGN_SYNC || '').trim().toLowerCase() !== 'on') return 'off';
  const cfg = getWhatsAppConfig(toE164India);
  if (!cfg || cfg.mode !== 'live' || cfg.provider !== 'waplify' || !cfg.apiKey) return 'off';
  try {
    if (!agentCache || now.getTime() - agentCache.at > AGENT_CACHE_MS) {
      agentCache = { at: now.getTime(), agents: await listWaplifyAgents(cfg, fetchImpl) };
    }
    const email = String(user.email || '').trim().toLowerCase();
    const agent = email && agentCache.agents.find((a) => a.active && a.email === email);
    if (!agent) {
      console.warn(`[SalesChat] ${user.name || 'The owner'} has no active Waplify agent with the same e-mail — chat ${tail(phone)} not assigned in Waplify`);
      return 'no_agent';
    }
    await assignWaplifyConversation({ to: phone, agentUserId: agent.userId, note: 'Assigned from the Autobacs sales panel' }, cfg, fetchImpl);
    return 'synced';
  } catch (err) {
    console.warn(`[SalesChat] Could not assign chat ${tail(phone)} in Waplify: ${err.message}`);
    return 'failed';
  }
}

// ── assignment ──────────────────────────────────────────────────────────────

/**
 * Give an unowned chat its owner: the lead's owner if they are in GTM, else the next
 * in turn. Called by the webhook for a first-seen message. Never throws.
 * @returns {Promise<'owned'|'assigned'|'none'|'failed'>}
 */
export async function assignOwnerIfNone(rawPhone, { now = new Date(), fetchImpl } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) return 'none';
  try {
    const conv = await conversations.get(phone);
    if (!conv) return 'none';
    if (conv.owner) return 'owned';

    let owner = null;
    const lead = await leadForPhone(phone);
    if (lead?.owner?.userId) {
      // Only if they are still in GTM (active, not past their last day).
      owner = (await salesTeam()).find((u) => idOf(u) === lead.owner.userId) || null;
    }
    if (!owner) owner = await nextInTurn();
    if (!owner) return 'none';

    if (!(await conversations.setOwnerIfNone(phone, owner, now))) return 'owned';
    console.log(`[SalesChat] Chat ${tail(phone)} assigned to ${idOf(owner)}${lead?.owner ? ' (lead owner)' : ' (round-robin)'}`);
    await syncOwnerToWaplify(phone, owner, { fetchImpl, now });
    return 'assigned';
  } catch (err) {
    console.error(`[SalesChat] Could not assign chat ${tail(phone)}:`, err.message);
    Sentry.captureException(err, { tags: { component: 'sales-chat', step: 'assign' } });
    return 'failed';
  }
}

/** A salesperson replying on an unowned chat takes it. */
export async function claimIfUnowned(phone, user, now = new Date()) {
  if (!isSales(user)) return false;
  const won = await conversations.setOwnerIfNone(phone, user, now);
  if (won) await syncOwnerToWaplify(phone, user, { now });
  return won;
}

/** The GTM people a head or admin can move a chat to. */
export async function chatPeople(actor) {
  if (!canMoveChats(actor)) throw fail('Only the GTM head or the admin can move a chat.', 403);
  return (await salesTeam())
    .map((u) => ({ userId: idOf(u), name: u.name || '', head: !!u.staff?.isHead }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** POST /staff/whatsapp-chats/:phone/owner { userId } — the GTM head or the admin moves a chat. */
export async function moveChat(rawPhone, actor, userId, { fetchImpl, now = new Date() } = {}) {
  if (!canMoveChats(actor)) throw fail('Only the GTM head or the admin can move a chat.', 403);
  const phone = toE164India(rawPhone);
  if (!phone) throw fail('Chat not found', 404);
  const target = (await salesTeam()).find((u) => idOf(u) === String(userId || '')) || null;
  if (!target) throw fail('Pick someone in the GTM team.', 400);
  const c = await conversations.setOwner(phone, target, now);
  if (!c) throw fail('Chat not found', 404);
  console.log(`[SalesChat] Chat ${tail(phone)} moved to ${idOf(target)} by ${idOf(actor)}`);
  await syncOwnerToWaplify(phone, target, { fetchImpl, now });
  return getChat(phone, { user: actor, now });
}

export default {
  assignOwnerIfNone, claimIfUnowned, moveChat, chatPeople, nextInTurn, syncOwnerToWaplify, canMoveChats,
};
