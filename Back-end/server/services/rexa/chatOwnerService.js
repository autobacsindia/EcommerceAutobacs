import * as Sentry from '@sentry/node';
import AppError from '../../utils/AppError.js';
import counterRepository from '../../repositories/counterRepository.js';
import conversations from '../../repositories/whatsappConversationRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { toE164India } from '../../utils/identity.js';
import { STAFF_TEAMS, gtmRoleOf, isCompanyEmail } from '../../config/staff.js';
import { getWhatsAppConfig } from '../../config/whatsapp.js';
import { listWaplifyAgents, assignWaplifyConversation, getWaplifyAssignment } from '../whatsapp/waplifyClient.js';
import { leadForPhone, getChat } from './chatPanelService.js';

/**
 * Who owns a customer's WhatsApp chat — one owner, the same in the panel and in Waplify.
 *
 * SOURCE OF TRUTH: `WhatsAppConversation.owner`, read with chatOwner(phone). Everything
 * that asks "whose chat is this?" (the panel, reply rights, AI auto-replies) reads that.
 *
 * It is kept equal to the Waplify conversation's assignee, because Waplify assigns too
 * (its own round-robin on inbound, agents in its inbox) and the two used to disagree:
 *   - Waplify → panel: every conversation.assigned / unassigned webhook is applied here
 *     (applyWaplifyAssignment), matching the Waplify agent to a GTM login by e-mail, then
 *     by unique full name. A newer assignment always wins (`ownerSyncedAt`), so a late
 *     or retried event never undoes a later move. Applying never calls Waplify back, so
 *     there is no echo loop.
 *   - New chat: if Waplify already assigned it, that person owns it. Only when Waplify
 *     has no assignee does the panel pick (the lead's owner, else the next GTM member in
 *     turn) and assign it in Waplify too.
 *   - Panel → Waplify: a move by the GTM head / admin, or a reply that claims an unowned
 *     chat, is made in Waplify first. A move Waplify refuses is not made in the panel.
 *     Mirroring is on whenever WHATSAPP_MODE=live with the Waplify provider and key;
 *     WAPLIFY_ASSIGN_SYNC=off turns it off (an emergency switch, not the default).
 * Waplify has no API for an agent's Available/Away state, so the turn order ignores it.
 */

export const ROUND_ROBIN_COUNTER = 'whatsapp-chat-owner';
const AGENT_CACHE_MS = 10 * 60 * 1000;
const fail = (message, status) => new AppError(message, status, { expose: true });
const tail = (phone) => `…${String(phone).slice(-4)}`;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

const isSales = (u) => gtmRoleOf(u) !== null;
export const canMoveChats = (u) => u?.role === 'admin' || gtmRoleOf(u) === 'head';

/** THE owner of a chat: { userId, name } or null. The one function other code should call. */
export async function chatOwner(rawPhone) {
  const phone = toE164India(rawPhone);
  const conv = phone ? await conversations.get(phone) : null;
  return conv?.owner ? { userId: idOf(conv.owner), name: conv.ownerName || '' } : null;
}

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

// ── Waplify link ────────────────────────────────────────────────────────────

/** Config for reading Waplify (any mode), or null. */
function waplifyReadCfg() {
  const cfg = getWhatsAppConfig(toE164India);
  return cfg && cfg.provider === 'waplify' && cfg.apiKey ? cfg : null;
}

/** Config for writing assignments to Waplify (live only, unless switched off), or null. */
function waplifyWriteCfg() {
  if (String(process.env.WAPLIFY_ASSIGN_SYNC || '').trim().toLowerCase() === 'off') return null;
  const cfg = waplifyReadCfg();
  return cfg && cfg.mode === 'live' ? cfg : null;
}
export const assignSyncOn = () => !!waplifyWriteCfg();

let agentCache = null; // { at, agents }
export const _resetAgentCache = () => { agentCache = null; };

async function agents(cfg, { fetchImpl, now = new Date(), fresh = false } = {}) {
  if (fresh || !agentCache || now.getTime() - agentCache.at > AGENT_CACHE_MS) {
    agentCache = { at: now.getTime(), agents: await listWaplifyAgents(cfg, fetchImpl) };
  }
  return agentCache.agents;
}

/*
 * Matching a panel login to a Waplify agent, in this order (both directions):
 *   1. the explicit link (staff.waplifyAgentId, set in the team screen);
 *   2. the same real e-mail — never a company login's internal `.invalid` address;
 *   3. the same full name, only when it is unique on both sides.
 * A login linked to one agent is never matched to another by e-mail or name.
 */
const linkOf = (u) => String(u?.staff?.waplifyAgentId || '');
const realEmail = (email) => (isCompanyEmail(email) ? '' : norm(email));

function matchAgent(list, user) {
  const active = list.filter((a) => a.active);
  const link = linkOf(user);
  if (link) return active.find((a) => a.userId === link) || null;
  const email = realEmail(user.email);
  const byEmail = email && active.find((a) => a.email === email);
  if (byEmail) return byEmail;
  const name = norm(user.name);
  const named = name ? active.filter((a) => norm(a.name) === name) : [];
  return named.length === 1 ? named[0] : null;
}

function matchUser(team, agent) {
  const linked = team.find((u) => linkOf(u) === agent.userId);
  if (linked) return linked;
  const free = team.filter((u) => !linkOf(u));
  const email = realEmail(agent.email);
  const byEmail = email && free.find((u) => realEmail(u.email) === email);
  if (byEmail) return byEmail;
  const name = norm(agent.name);
  const named = name ? free.filter((u) => norm(u.name) === name) : [];
  return named.length === 1 ? named[0] : null;
}

/** The GTM login for a Waplify agent id, or null. Refreshes the agent list once for a new id. */
async function userForAgent(cfg, agentId, opts = {}) {
  let list = await agents(cfg, opts);
  let agent = list.find((a) => a.userId === String(agentId));
  if (!agent) {
    list = await agents(cfg, { ...opts, fresh: true });
    agent = list.find((a) => a.userId === String(agentId));
  }
  return agent ? matchUser(await salesTeam(), agent) : null;
}

/** For the repair script: Waplify's current assignee for a chat, and its panel login. Throws. */
export async function waplifyOwnerOf(phone, { fetchImpl, now = new Date() } = {}) {
  const cfg = waplifyReadCfg();
  if (!cfg) throw new Error('Waplify is not configured (WHATSAPP_PROVIDER=waplify and its API key)');
  const a = await getWaplifyAssignment(phone, cfg, fetchImpl);
  const user = a.assignedTo ? await userForAgent(cfg, a.assignedTo, { fetchImpl, now }) : null;
  return { ...a, user };
}

/**
 * Assign the Waplify conversation to `user`. Never throws.
 * @returns {Promise<{result: 'off'|'no_agent'|'synced'|'failed', agentId?: string}>}
 */
export async function syncOwnerToWaplify(phone, user, { fetchImpl, now = new Date() } = {}) {
  const cfg = waplifyWriteCfg();
  if (!cfg) return { result: 'off' };
  try {
    const agent = matchAgent(await agents(cfg, { fetchImpl, now }), user);
    if (!agent) {
      console.warn(`[SalesChat] ${user.name || 'The owner'} is not linked to an active Waplify agent (team screen) — chat ${tail(phone)} not assigned in Waplify`);
      return { result: 'no_agent' };
    }
    await assignWaplifyConversation({ to: phone, agentUserId: agent.userId, note: 'Assigned from the Autobacs sales panel' }, cfg, fetchImpl);
    return { result: 'synced', agentId: agent.userId };
  } catch (err) {
    console.warn(`[SalesChat] Could not assign chat ${tail(phone)} in Waplify: ${err.message}`);
    return { result: 'failed' };
  }
}

/**
 * Apply an assignment Waplify reported — the conversation.assigned / unassigned webhook
 * or GET /assignment. Throws on a Waplify/database error so the webhook answers 500 and
 * Waplify retries.
 * @returns {Promise<'applied'|'stale'|'none'|'off'>}
 */
export async function applyWaplifyAssignment({ phone: rawPhone, agentId, agentName = '', at }, { fetchImpl, now = new Date() } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) return 'none';
  const cfg = waplifyReadCfg();
  if (!cfg) return 'off';
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at : now;
  const user = agentId ? await userForAgent(cfg, agentId, { fetchImpl, now }) : null;
  const out = await conversations.applyWaplifyOwner(phone, { user, agentId: agentId || null, agentName, at: when });
  if (out === 'applied') {
    const who = agentId ? (user ? idOf(user) : `Waplify agent ${agentId} (no panel login)`) : 'nobody';
    console.log(`[SalesChat] Chat ${tail(phone)} owner from Waplify: ${who}`);
  }
  return out;
}

// ── assignment ──────────────────────────────────────────────────────────────

/**
 * Give an unowned chat its owner. Waplify's assignee if it has one; else the lead's
 * owner if they are in GTM, else the next in turn — assigned in Waplify too. Called by
 * the webhook for a first-seen message. Never throws.
 * @returns {Promise<'owned'|'assigned'|'none'|'failed'>}
 */
export async function assignOwnerIfNone(rawPhone, { now = new Date(), fetchImpl } = {}) {
  const phone = toE164India(rawPhone);
  if (!phone) return 'none';
  try {
    const conv = await conversations.get(phone);
    if (!conv) return 'none';
    if (conv.owner || conv.waplifyOwnerId) return 'owned';

    // Waplify may already have given it to someone (its own round-robin): follow it.
    const cfg = waplifyReadCfg();
    if (cfg) {
      let current = null;
      try {
        current = await getWaplifyAssignment(phone, cfg, fetchImpl);
      } catch (err) {
        console.warn(`[SalesChat] Could not read chat ${tail(phone)}'s Waplify assignment: ${err.message}`);
      }
      if (current?.assignedTo) {
        await applyWaplifyAssignment(
          { phone, agentId: current.assignedTo, agentName: current.assignedToName, at: current.assignedAt || now },
          { fetchImpl, now },
        );
        return 'assigned';
      }
    }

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
    const { agentId } = await syncOwnerToWaplify(phone, owner, { fetchImpl, now });
    if (agentId) await conversations.setOwner(phone, owner, now, agentId);
    return 'assigned';
  } catch (err) {
    console.error(`[SalesChat] Could not assign chat ${tail(phone)}:`, err.message);
    Sentry.captureException(err, { tags: { component: 'sales-chat', step: 'assign' } });
    return 'failed';
  }
}

/** A salesperson replying on a chat nobody owns (here or in Waplify) takes it. */
export async function claimIfUnowned(phone, user, now = new Date()) {
  if (!isSales(user)) return false;
  const won = await conversations.setOwnerIfNone(phone, user, now);
  if (won) {
    const { agentId } = await syncOwnerToWaplify(phone, user, { now });
    if (agentId) await conversations.setOwner(phone, user, now, agentId);
  }
  return won;
}

// ── linking salespeople to Waplify agents (team screen) ──────────────────────

/**
 * GET /staff/whatsapp-chats/waplify-agents — for the GTM head / admin: Waplify's agents
 * and, per GTM member, which agent they are (linked, or matched by e-mail / name).
 */
export async function waplifyAgentLinks(actor, opts = {}) {
  if (!canMoveChats(actor)) throw fail('Only the GTM head or the admin can link Waplify agents.', 403);
  return agentLinkReport(opts);
}

/** The same, without the permission check (the repair script). */
export async function agentLinkReport({ fetchImpl, now = new Date() } = {}) {
  const cfg = waplifyReadCfg();
  if (!cfg) return { configured: false, agents: [], people: [] };
  const list = (await agents(cfg, { fetchImpl, now, fresh: true })).filter((a) => a.active);
  const team = await salesTeam();
  const people = team.map((u) => {
    const agent = matchAgent(list, u);
    return {
      userId: idOf(u),
      name: u.name || '',
      agentId: agent?.userId || null,
      agentName: agent?.name || (linkOf(u) ? u.staff.waplifyAgentName || '' : ''),
      // 'linked' = chosen in the team screen; 'auto' = matched by e-mail / name; null = not linked
      how: linkOf(u) ? (agent ? 'linked' : 'missing') : (agent ? 'auto' : null),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const usedBy = new Map(people.filter((p) => p.agentId).map((p) => [p.agentId, p.name]));
  return {
    configured: true,
    agents: list.map((a) => ({ agentId: a.userId, name: a.name, email: a.email, linkedTo: usedBy.get(a.userId) || null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    people,
  };
}

/** PUT /staff/whatsapp-chats/waplify-agents/:userId { agentId | null } — link or unlink. */
export async function linkWaplifyAgent(actor, userId, agentId, { fetchImpl, now = new Date() } = {}) {
  if (!canMoveChats(actor)) throw fail('Only the GTM head or the admin can link Waplify agents.', 403);
  const target = (await salesTeam()).find((u) => idOf(u) === String(userId || '')) || null;
  if (!target) throw fail('Only someone in the GTM team can be linked to a Waplify agent.', 400);
  if (agentId == null || agentId === '') {
    await userRepository.setWaplifyAgent(target._id, null);
    return waplifyAgentLinks(actor, { fetchImpl, now });
  }
  const cfg = waplifyReadCfg();
  if (!cfg) throw fail('Waplify is not set up, so there are no agents to link.', 503);
  const agent = (await agents(cfg, { fetchImpl, now, fresh: true })).find((a) => a.active && a.userId === String(agentId));
  if (!agent) throw fail('That Waplify agent no longer exists or is deactivated. Refresh and pick again.', 400);
  const taken = await userRepository.findByWaplifyAgent(agent.userId, target._id);
  if (taken) throw fail(`${agent.name || 'That agent'} is already linked to ${taken.name}. Unlink them first.`, 409);
  await userRepository.setWaplifyAgent(target._id, agent.userId, agent.name);
  console.log(`[SalesChat] ${idOf(target)} linked to Waplify agent ${agent.userId} by ${idOf(actor)}`);
  return waplifyAgentLinks(actor, { fetchImpl, now });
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
  if (!(await conversations.get(phone))) throw fail('Chat not found', 404);
  // Waplify first: a move it refuses is not made here, so the two never disagree.
  const sync = await syncOwnerToWaplify(phone, target, { fetchImpl, now });
  if (sync.result === 'no_agent') {
    throw fail(`${target.name || 'This person'} is not linked to a Waplify agent. Pick their agent in the GTM team screen (Waplify agent column), then move the chat again.`, 409);
  }
  if (sync.result === 'failed') throw fail('Waplify did not accept the move. Nothing was changed. Try again in a minute.', 502);
  const c = await conversations.setOwner(phone, target, now, sync.agentId || null);
  if (!c) throw fail('Chat not found', 404);
  console.log(`[SalesChat] Chat ${tail(phone)} moved to ${idOf(target)} by ${idOf(actor)}`);
  return getChat(phone, { user: actor, now });
}

export default {
  chatOwner, assignOwnerIfNone, applyWaplifyAssignment, claimIfUnowned, moveChat, chatPeople, nextInTurn,
  syncOwnerToWaplify, assignSyncOn, waplifyOwnerOf, waplifyAgentLinks, agentLinkReport, linkWaplifyAgent, canMoveChats,
};
