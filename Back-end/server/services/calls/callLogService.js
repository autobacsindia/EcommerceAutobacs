/**
 * The call log: every customer call to the business number, for the sales panel and
 * the admin panel (routes/calls.js) and a lead's page (services/teamLeadService.js).
 *
 * Written from one place — recordCallEvent, called by the provider webhook
 * (middleware/exotelWebhook.js) with a provider-neutral event (services/calls/
 * exotelProvider.js parses Exotel's). Rules this file keeps:
 *   • One row per call, keyed by the provider's call id: a replayed report is the same
 *     row, and reports arriving out of order never move a call backwards.
 *   • A missed call is "to call back" until someone does: the "Called back" button, or
 *     a later answered call from the same number. A replay never reopens it.
 *   • Our own people and our own number are never "the customer": see callerOf.
 *   • Who may see what: the GTM (sales) team and the admin only. A salesperson sees
 *     their own calls and the missed calls that are theirs or nobody's; the GTM head
 *     and the admin see everything. Recordings: the salesperson who took the call, the
 *     GTM head and the admin.
 */
import AppError from '../../utils/AppError.js';
import phoneCalls, { CALL_STATUSES, openCallbackClause, statusClause, RINGING_STALE_MS } from '../../repositories/phoneCallRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import orderRepository from '../../repositories/orderRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { normalizePhone, toE164India } from '../../utils/identity.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { OPEN_LEAD_STATUSES } from '../../config/leadConstants.js';
import { orderRefOf } from '../customerMessageLog.js';
import { canSeeChats } from '../rexa/chatPanelService.js';
import { addOfficeMinutes } from '../../utils/officeHours.js';
import { callOwnershipOn, settleCallOwnership } from './callOwnership.js';
import { callRoutingOn, customerOwner } from './callRouting.js';
import { callBackTextOn } from './callBackText.js';
import { alertRinging } from './ringAlert.js';
import { companyInfo, SUPPORT_PHONE_DISPLAY } from '../../config/company.js';

const PAGE = 30;
const MAX_PAGE = 50;
const STAFF_CACHE_MS = 60 * 1000;
/** Office minutes to call a missed customer back before the GTM head hears of it. */
export const CALLBACK_DUE_MIN = 15;
/** "No answer": try again after this many office minutes. */
export const RETRY_DUE_MIN = 60;
const SAME_TRY_MS = 60_000;
const MAX_TRIES = 20;
const fail = (message, status) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const nameOf = (u) => String(u?.name || '').slice(0, 100);

/** The GTM team and the admin — the same people who see customer WhatsApp chats. */
export const canSeeCalls = canSeeChats;
/** The GTM head and the admin see every call; everyone else their own. */
export const canSeeAllCalls = (user) => user?.role === 'admin' || gtmRoleOf(user) === 'head';

// ── Who is who ───────────────────────────────────────────────────────────────

let staffCache = null;
export const _resetStaffCache = () => { staffCache = null; };

/**
 * Salesperson's phone (10 digits) → { _id, name }. The GTM team plus the admins (an
 * admin can sit in the Exotel group too). Cached for a minute: one read per minute,
 * not one per call.
 */
async function staffByPhone(now = Date.now()) {
  if (staffCache && now - staffCache.at < STAFF_CACHE_MS) return staffCache.map;
  const [sales, admins] = await Promise.all([
    userRepository.findActiveStaff(STAFF_TEAMS.SALES),
    userRepository.findAdmins(),
  ]);
  const map = new Map();
  for (const u of [...sales, ...admins]) {
    const phone = normalizePhone(u.phone);
    // Two people on one number cannot be told apart: neither is matched.
    if (phone) map.set(phone, map.has(phone) ? null : { _id: u._id, name: nameOf(u) });
  }
  staffCache = { at: now, map };
  return map;
}

/**
 * Whose number the provider reported as the caller.
 *   internal  one of our salespeople or admins: they redialled the business number from
 *             their call history. Logged, but not a customer call.
 *   phone     the customer's number, or null when the report shows our OWN number (a
 *             forwarded call whose real caller was lost). Treating that as a customer
 *             would make every forwarded caller the same person.
 */
function callerOf(event, staff) {
  const phone = normalizePhone(event.callerRaw);
  if (!phone) return { phone: null, internal: false, name: '' };
  const own = [companyInfo.phone, SUPPORT_PHONE_DISPLAY, event.businessNumber].map(normalizePhone);
  if (own.includes(phone)) return { phone: null, internal: false, name: '' };
  if (staff.has(phone)) return { phone, internal: true, name: staff.get(phone)?.name || '' };
  return { phone, internal: false, name: '' };
}

/** Who the caller is to us: their open lead's name, else the name on their latest order. */
async function callerIdentity(callerPhone) {
  if (!callerPhone) return { lead: null, customerName: '', leadOwner: null };
  const lead = await leadRepository.findForPhone(callerPhone, OPEN_LEAD_STATUSES);
  // Whoever follows this customer up already: a missed call goes back to them first.
  const rep = lead && OPEN_LEAD_STATUSES.includes(lead.status) ? lead.assignedRep : null;
  const leadOwner = rep?.user ? { _id: rep.user, name: rep.name || '' } : null;
  if (lead?.name) return { lead: lead._id, customerName: String(lead.name).slice(0, 120), leadOwner };
  const [order] = await orderRepository.findForCallerPhone(callerPhone, 1);
  return {
    lead: lead?._id || null,
    customerName: String(order?.shippingAddress?.fullName || '').slice(0, 120),
    leadOwner,
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────

/**
 * Record one provider report about a call. `stage` 'start' = the call began (the
 * greeting is playing); 'end' = the final report (answered or missed, who was rung,
 * talk time, recording). Safe to call any number of times, in any order.
 * @returns {Promise<string>} the row id
 */
export async function recordCallEvent(event, { now = new Date() } = {}) {
  const id = `${event.provider}:${event.callId}`;
  const startedAt = event.startedAt || now;
  const staff = await staffByPhone(now.getTime());
  const { phone: callerPhone, internal, name: staffName } = callerOf(event, staff);

  const [usual, who] = internal
    ? [null, { lead: null, customerName: `Staff: ${staffName || 'our own number'}`.slice(0, 120) }]
    : await Promise.all([phoneCalls.lastAnsweredBefore(callerPhone, startedAt), callerIdentity(callerPhone)]);

  // Who should call back if this is missed, before anyone is known to have been rung.
  // With our routing on, the call back goes to exactly whose phone it was for; an empty
  // position's customer is anyone's to call back.
  const routed = !internal && callRoutingOn() ? await customerOwner(callerPhone, { now: startedAt }) : null;
  const holder = routed?.person ? { _id: routed.person.user._id, name: nameOf(routed.person.user) } : null;
  const theirs = routed ? holder : (callOwnershipOn() && who.leadOwner) || (usual?.agent ? { _id: usual.agent, name: usual.agentName } : null);
  const insert = {
    provider: event.provider,
    callId: event.callId,
    direction: 'inbound',
    callerPhone,
    callerRaw: event.callerRaw || '',
    businessNumber: event.businessNumber || '',
    startedAt,
    status: CALL_STATUSES.RINGING,
    usualAgent: usual?.agent || null,
    usualAgentName: usual?.agentName || '',
    lead: who.lead,
    customerName: who.customerName,
    internal,
    // Until the final report says otherwise, a started call is one to call back: if
    // the caller hangs up during the greeting, no final report ever comes.
    callback: {
      needed: !internal, owner: theirs?._id || null, ownerName: theirs?.name || '',
      dueAt: addOfficeMinutes(startedAt, CALLBACK_DUE_MIN), escalatedAt: null, attempts: 1, alertedAt: null,
      doneAt: null, doneBy: null, doneByName: '', how: null,
    },
  };

  if (event.stage !== 'end') {
    await phoneCalls.upsert(id, { insert });
    await alertRinging(id, { now });
    return id;
  }

  const agentPhone = normalizePhone(event.agentPhoneRaw);
  const agent = agentPhone ? staff.get(agentPhone) || null : null;
  const answered = !!event.answered;
  const final = {
    status: answered ? CALL_STATUSES.ANSWERED : CALL_STATUSES.MISSED,
    providerStatus: event.providerStatus || '',
    durationSec: event.durationSec || 0,
    endedAt: event.endedAt || now,
    finalAt: now,
    agent: agent?._id || null,
    agentName: agent?.name || '',
    agentPhone,
    rungCount: event.rungCount || 0,
    ...(event.recordingUrl ? { recordingUrl: event.recordingUrl } : {}),
  };

  if (answered) {
    await phoneCalls.upsert(id, { insert, set: final });
    await phoneCalls.clearCallback(id);
    if (!internal) {
      await phoneCalls.closeCallbacksAnswered(callerPhone, startedAt, {
        by: agent?._id || null, byName: agent?.name || '', at: now,
      });
    }
    await settleCallOwnership(id, { now });
    return id;
  }

  await phoneCalls.upsert(id, { insert });
  const missed = await phoneCalls.settleMissed(id, final);
  if (missed && !internal) {
    // Whoever has the customer calls back; else the one salesperson rung; else the
    // caller's usual one; else anyone.
    const owner = routed ? holder : (callOwnershipOn() && who.leadOwner) || agent || theirs;
    await phoneCalls.openCallback(id, {
      owner: owner?._id || null, ownerName: owner?.name || '', dueAt: addOfficeMinutes(startedAt, CALLBACK_DUE_MIN),
    });
    await phoneCalls.mergeCallbacks(callerPhone, now);
    if (holder && callBackTextOn()) await phoneCalls.queueText(id);
  }
  return id;
}

// ── Reading ──────────────────────────────────────────────────────────────────

function assertView(user) {
  if (!canSeeCalls(user)) throw fail('Calls are for the GTM team and the admin', 403);
}

/** The status a person sees: a ringing call that never got its final report was missed. */
export function shownStatus(row, now = new Date()) {
  if (row.status !== CALL_STATUSES.RINGING) return row.status;
  return now.getTime() - new Date(row.startedAt).getTime() > RINGING_STALE_MS ? CALL_STATUSES.MISSED : CALL_STATUSES.RINGING;
}

const mayPlay = (user, row) => canSeeAllCalls(user) || (!!row.agent && idOf(row.agent) === idOf(user?._id));
const mayCallBack = (user, row) => canSeeCalls(user)
  && (canSeeAllCalls(user) || !row.callback?.owner || idOf(row.callback.owner) === idOf(user?._id)
    || idOf(row.agent) === idOf(user?._id));

export function rowOf(row, user, now = new Date()) {
  const cb = row.callback || {};
  return {
    id: row._id,
    phone: toE164India(row.callerPhone) || row.callerPhone || '',
    customerName: row.customerName || '',
    internal: !!row.internal,
    leadId: row.lead ? String(row.lead) : null,
    status: shownStatus(row, now),
    durationSec: row.durationSec || 0,
    startedAt: row.startedAt,
    agent: row.agent ? { id: idOf(row.agent), name: row.agentName || '' } : null,
    // A number Exotel rang that matches nobody's panel login: show it, so it can be fixed.
    agentPhone: row.agent ? null : (row.agentPhone || null),
    rungCount: row.rungCount || 0,
    usualAgent: row.usualAgent ? { id: idOf(row.usualAgent), name: row.usualAgentName || '' } : null,
    callback: {
      needed: !!cb.needed,
      owner: cb.owner ? { id: idOf(cb.owner), name: cb.ownerName || '' } : null,
      dueAt: cb.needed ? cb.dueAt || null : null,
      late: !!cb.needed && !!cb.dueAt && new Date(cb.dueAt).getTime() < now.getTime(),
      attempts: cb.attempts || 1,
      noAnswer: cb.tries?.length
        ? { count: cb.tries.length, at: cb.tries[cb.tries.length - 1].at, byName: cb.tries[cb.tries.length - 1].byName || '' }
        : null,
      doneAt: cb.doneAt || null,
      doneByName: cb.doneByName || '',
      how: cb.how || null,
    },
    // Who follows this customer up, once an answered call settled it.
    customerOwner: row.ownership?.owner ? { id: idOf(row.ownership.owner), name: row.ownership.ownerName || '' } : null,
    hasRecording: !!row.recordingUrl,
    canPlay: !!row.recordingUrl && mayPlay(user, row),
    canMarkCalledBack: !!cb.needed && mayCallBack(user, row),
  };
}

const encodeCursor = (row) => Buffer.from(JSON.stringify([new Date(row.startedAt).getTime(), row._id])).toString('base64url');
function decodeCursor(raw) {
  if (!raw) return null;
  try {
    const [ms, id] = JSON.parse(Buffer.from(String(raw), 'base64url').toString());
    if (!Number.isFinite(ms) || typeof id !== 'string' || id.length > 120) return null;
    return { at: new Date(ms), id };
  } catch { return null; }
}

const objectIdLike = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

/**
 * One page of calls, newest first.
 *   view   'calls' (default) | 'callback' ("To call back")
 *   status 'answered' | 'missed' (calls view)
 *   agent  a user id — the GTM head / admin only
 */
export async function listCalls(user, { view, status, agent, cursor, limit } = {}, { now = new Date() } = {}) {
  assertView(user);
  const all = canSeeAllCalls(user);
  const size = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
  const me = user._id;
  const agentFilter = all && objectIdLike(agent) ? agent : null;

  let query;
  if (view === 'callback') {
    let owner = {};
    if (!all) owner = { 'callback.owner': { $in: [me, null] } };
    else if (agentFilter) owner = { 'callback.owner': agentFilter };
    query = { ...openCallbackClause(now), ...owner };
  } else {
    const mine = !all ? { agent: me } : (agentFilter ? { agent: agentFilter } : {});
    const st = statusClause(status, now);
    query = Object.keys(st).length && Object.keys(mine).length ? { $and: [mine, st] } : { ...mine, ...st };
  }

  const rows = await phoneCalls.list({ query, cursor: decodeCursor(cursor), limit: size });
  const page = rows.slice(0, size);
  return {
    calls: page.map((r) => rowOf(r, user, now)),
    nextCursor: rows.length > size ? encodeCursor(page[page.length - 1]) : null,
    seesAll: all,
  };
}

/** Midnight today in India. */
export function startOfTodayIST(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000);
}

/** The badges: calls waiting for a call back, and missed calls today. */
export async function callsSummary(user, { now = new Date() } = {}) {
  assertView(user);
  const all = canSeeAllCalls(user);
  const mineOnly = all ? {} : { agent: user._id };
  const today = { startedAt: { $gte: startOfTodayIST(now) }, internal: { $ne: true } };
  const [toCallBack, missedToday, answeredToday] = await Promise.all([
    phoneCalls.count({ ...openCallbackClause(now), ...(all ? {} : { 'callback.owner': { $in: [user._id, null] } }) }),
    phoneCalls.count({ $and: [today, mineOnly, statusClause(CALL_STATUSES.MISSED, now)] }),
    phoneCalls.count({ ...today, ...mineOnly, status: CALL_STATUSES.ANSWERED }),
  ]);
  return { toCallBack, missedToday, answeredToday, seesAll: all };
}

/**
 * What came of calling a missed customer back from one's own phone.
 *   'answered' (default)  they spoke: closes it
 *   'no_answer'           stays open, due again in RETRY_DUE_MIN office minutes
 * Clicking twice (or two people) is harmless.
 */
export async function markCalledBack(user, id, { result = 'answered', now = new Date() } = {}) {
  assertView(user);
  const row = await phoneCalls.findById(id);
  if (!row) throw fail('Call not found', 404);
  if (row.callback?.needed && !mayCallBack(user, row)) {
    throw fail('This call is for someone else to call back. Ask the GTM head to move it.', 403);
  }
  if (!['answered', 'no_answer'].includes(result)) throw fail('Choose answered or no answer', 400);
  const who = { by: user._id, byName: nameOf(user), at: now };
  if (result === 'answered') await phoneCalls.markCalledBack(row._id, who);
  else {
    await phoneCalls.noteNoAnswer(row._id, {
      ...who, late: !!row.callback?.dueAt && now > new Date(row.callback.dueAt), dueAt: addOfficeMinutes(now, RETRY_DUE_MIN), quietMs: SAME_TRY_MS, keep: MAX_TRIES,
    });
  }
  return rowOf(await phoneCalls.findById(row._id), user, now);
}

/** The private recording link for a call this person may play (the route streams it). */
export async function recordingUrlFor(user, id) {
  assertView(user);
  const row = await phoneCalls.findById(id);
  if (!row || !row.recordingUrl) throw fail('No recording for this call', 404);
  if (!mayPlay(user, row)) throw fail('Only the salesperson who took this call, the GTM head and the admin can play it', 403);
  return row.recordingUrl;
}

/** A lead's calls and orders, by phone, for the lead page. Null for people who cannot see calls. */
export async function callsForPhone(user, rawPhone, { now = new Date() } = {}) {
  if (!canSeeCalls(user)) return null;
  const phone = normalizePhone(rawPhone);
  if (!phone) return null;
  const [calls, orders] = await Promise.all([
    phoneCalls.forCaller(phone, 10),
    orderRepository.findForCallerPhone(phone, 5),
  ]);
  return {
    calls: calls.map((r) => rowOf(r, user, now)),
    orders: orders.map((o) => ({
      id: String(o._id), ref: orderRefOf(o._id), status: o.status, total: o.totalAmount ?? null, createdAt: o.createdAt,
    })),
  };
}

export default {
  canSeeCalls, canSeeAllCalls, recordCallEvent, listCalls, callsSummary, markCalledBack, recordingUrlFor, callsForPhone, shownStatus, rowOf,
};
