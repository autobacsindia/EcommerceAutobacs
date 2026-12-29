/**
 * The GTM leads sheet in the team panel (/team/leads → /api/v1/staff/leads).
 *
 * The same Lead documents the admin CRM (/admin/leads) works, so a follow-up
 * taken here shows in admin under the same name, and the other way round.
 * Ownership is `Lead.assignedRep` (a SalesRep); a GTM login's SalesRep is found
 * or created on first use (SalesRep.user), exactly as sales orders do.
 *
 * Who may do what:
 *   see the sheet           everyone in GTM (head, leads, executives, support), admin
 *   follow up (claim)       everyone in GTM (head, leads, executives, support), admin
 *                           — the same people as Meta leads
 *   stop following up       the person following up, GTM head, admin
 *   reassign                GTM head, admin
 *   record a follow-up      the person following up, GTM head, admin
 *   phone / e-mail          the person following up, GTM head, admin — so two
 *                           people never ring the same customer
 *   edit name/phone/e-mail  the person following up, GTM head, admin (logged in
 *                           `edits`; identityKey never changes)
 *
 * Every claim / release / reassign is a compare-and-set on the owner the caller
 * saw (repositories/leadRepository.js), so concurrent clicks resolve to exactly
 * one winner and the history never records a move that did not happen.
 */

import { recordFollowUpOutcome, recordLeadTaken } from './salesActivityService.js';
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import leadRepository from '../repositories/leadRepository.js';
import orderRepository from '../repositories/orderRepository.js';
import cartRepository from '../repositories/cartRepository.js';
import productRepository from '../repositories/productRepository.js';
import leadSyncService from './leadSyncService.js';
import salesRepRepository from '../repositories/salesRepRepository.js';
import userRepository from '../repositories/userRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../config/staff.js';
import {
  LEAD_STATUSES, OPEN_LEAD_STATUSES, NURTURE_SOURCE, LEAD_QUIET_DAYS, WEBSITE_LEAD, WHATSAPP_ONLY_LEAD,
  FOLLOW_UP_STATUSES, FOLLOW_UP_STATUS_KEYS, FOLLOW_UP_NOTE_MAX, FOLLOW_UP_CLOSING, NO_BUY_REASONS, SOURCE_TYPES,
} from '../config/leadConstants.js';
import { and, keysetPage, plainQuery, searchWords, searchClauses, isObjectId, istDayStart, istRange } from '../utils/listQuery.js';
import { phoneSearchPattern, normalizePhone, normalizeEmail, toE164India } from '../utils/identity.js';
import { compactPhone, emailClause, isPhoneText, noMatch, phoneClause } from '../utils/contactSearch.js';
import { cleanRichTextWithin, richTextToPlain } from '../utils/richText.js';
import { canSeeChats, chatForLeadPhone } from './rexa/chatPanelService.js';
import { callsForPhone } from './calls/callLogService.js';
import { dmForLead } from './instagram/leadDm.js';
import { readsInstagramDms } from '../config/instagramAssistant.js';
import { PARTNER_BUSINESS_TYPES } from '../config/partnership.js';
import { readNextAt, readReason } from './metaLeadDeadlineService.js';
import { istMidnight } from './followUp/officeClock.js';
import { resolvedView } from './leadResolution.js';
import { couponsForLeads, holdsCoupon } from './couponFollowUp/leadCoupons.js';
import { optedOutAmong } from './whatsapp/optOutService.js';
import { alertLeadGiven, markLeadOpened } from './leadAutoAssign/leadAlerts.js';

const DAY_MS = 24 * 3_600_000;

const fail = (message, status) => new AppError(message, status, { expose: true });
const DAY = 24 * 60 * 60 * 1000;
export const TEAM_LEADS_PAGE_SIZE = 20;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

// ── Who ───────────────────────────────────────────────────────────────────────

const isAdmin = (u) => u?.role === 'admin';
const isGtmHead = (u) => gtmRoleOf(u) === 'head';

export const canViewLeads = (u) => isAdmin(u) || gtmRoleOf(u) !== null;
// Same as Meta leads (metaLeadService canFollowUpMetaLeads): anyone in GTM.
export const canFollowUp = (u) => isAdmin(u) || gtmRoleOf(u) !== null;
export const canReassign = (u) => isAdmin(u) || isGtmHead(u);

function assertView(actor) {
  if (!canViewLeads(actor)) throw fail('Only the GTM team can see leads.', 403);
}

/** May `actor` see this lead's phone and e-mail? `ownerUserId` = the login following up. */
const seesContact = (actor, ownerUserId) =>
  isAdmin(actor) || isGtmHead(actor) || (!!ownerUserId && ownerUserId === idOf(actor._id));

// ── Rows ──────────────────────────────────────────────────────────────────────

/** The signal the card describes: the strongest one (primarySource), else the first. */
const primarySourceOf = (lead) =>
  (lead.sources || []).find((s) => s.type === lead.primarySource) || lead.sources?.[0] || null;

/** { username, keywords[] } from the lead's Instagram comments and messages, or null. Bounded by sources[]. */
function instagramOf(lead) {
  const ig = (lead.sources || []).filter((s) => s?.type === 'instagram_comment' || s?.type === 'instagram_dm');
  if (!ig.length) return null;
  const username = ig.map((s) => s.snapshot?.instagramUsername).find((u) => typeof u === 'string' && u) || null;
  const keywords = [...new Set(ig.map((s) => s.snapshot?.keyword).filter((k) => typeof k === 'string' && k))];
  // They wrote to us: the id that opens their chat. A commenter alone has no chat.
  const dm = ig.find((s) => s.type === 'instagram_dm' && /^\d{3,32}$/.test(String(s.snapshot?.instagramUserId ?? '')));
  return { username, keywords, chatId: dm && readsInstagramDms() ? String(dm.snapshot.instagramUserId) : null };
}

/** The one short line describing what the customer did, from the strongest signal's snapshot. */
function detailOf(lead, items = null) {
  const src = primarySourceOf(lead);
  const snap = src?.snapshot || {};
  return {
    total: Number.isFinite(Number(snap.total)) && snap.total != null ? Number(snap.total) : null,
    itemCount: Number.isFinite(Number(snap.itemCount)) && snap.itemCount != null ? Number(snap.itemCount) : null,
    productName: typeof snap.productName === 'string' ? snap.productName : null,
    makeModel: typeof snap.makeModel === 'string' ? snap.makeModel : null,
    city: typeof snap.city === 'string' ? snap.city : null,
    orderNumber: typeof snap.orderNumber === 'string' ? snap.orderNumber : null,
    // A partner application (/partnership): "Speed Garage (Garage)".
    business: typeof snap.businessName === 'string' && snap.businessName
      ? `${snap.businessName}${PARTNER_BUSINESS_TYPES[snap.businessType] ? ` (${PARTNER_BUSINESS_TYPES[snap.businessType]})` : ''}`
      : null,
    // Instagram comment leads: the handle to DM back and every keyword they commented.
    instagram: instagramOf(lead),
    // Which products — [{ name, variantLabel, quantity, removed, productId, variantId }], or null when the
    // signal has none (a consultation, a sign-up). See lineItemsFor.
    items: items ?? itemsFromSnapshot(snap),
  };
}

// ── Which products ────────────────────────────────────────────────────────────
//
// "Left at checkout · ₹15,980" told sales nothing about WHAT was left. The order
// signals snapshot their lines (snapshot.items, since 2026-07), but older leads
// and abandoned carts (snapshot.itemCount only) do not, and the snapshot carries
// no variant. So each page reads the orders / carts behind its rows — one query
// each, by _id, plus one for product names a line lacks: at most three reads per
// page of 20, never one per lead. A product deleted since shows as removed.

const MAX_LINES = 10;
const toQty = (q) => (Number.isFinite(Number(q)) && Number(q) > 0 ? Number(q) : null);
// An id as a plain string, or null — the panel links a name to the website through it.
const idString = (v) => (v ? String(v._id ?? v) : null);
// A removed line (no name left) carries no ids: there is nothing on the website to open.
const line = (name, variantLabel, quantity, productId = null, variantId = null) => {
  const removed = !(typeof name === 'string' && name.trim());
  return {
    name: removed ? null : name.trim(),
    variantLabel: typeof variantLabel === 'string' && variantLabel.trim() ? variantLabel.trim() : null,
    quantity: toQty(quantity),
    removed,
    productId: removed ? null : idString(productId),
    variantId: removed ? null : idString(variantId),
  };
};

/** Lines from the signal's own snapshot: the fallback when the order / cart is gone. */
function itemsFromSnapshot(snap) {
  if (Array.isArray(snap.items) && snap.items.length) {
    return snap.items.slice(0, MAX_LINES).map((it) => line(it?.name, it?.variantLabel, it?.quantity, it?.productId));
  }
  if (typeof snap.productName === 'string' && snap.productName) return [line(snap.productName, snap.variantLabel, null, snap.productId)];
  return null;
}

/**
 * Lead id → lines, for every lead whose card names products (order and cart
 * signals). Bounded by the page (≤ 20 leads). A failed read only drops back to
 * the snapshot: the sheet must never fail because a lookup did.
 */
async function lineItemsFor(leads) {
  const out = new Map();
  const want = [];
  for (const lead of leads) {
    const src = primarySourceOf(lead);
    if (src?.ref && (src.refModel === 'Order' || src.refModel === 'Cart')) want.push({ lead, src });
  }
  if (!want.length) return out;
  try {
    const ids = (model) => [...new Set(want.filter((w) => w.src.refModel === model).map((w) => String(w.src.ref)))];
    const [orders, carts] = await Promise.all([
      orderRepository.findLeadItemsByIds(ids('Order')),
      cartRepository.findItemsByIds(ids('Cart')),
    ]);
    const raw = new Map();
    for (const { lead, src } of want) {
      const lines = (src.refModel === 'Order' ? orders : carts).get(String(src.ref));
      if (lines?.length) raw.set(idOf(lead._id), lines.slice(0, MAX_LINES));
    }
    // Names the lines do not carry (cart lines never do; very old order lines may not).
    const productIds = [...new Set([...raw.values()].flat().filter((l) => !l.name && l.product).map((l) => String(l.product)))];
    const names = await productRepository.findNamesByIds(productIds);
    for (const [leadId, lines] of raw) {
      out.set(leadId, lines.map((l) => line(l.name || (l.product ? names.get(String(l.product)) : null), l.variantLabel, l.quantity, l.product, l.variantId)));
    }
  } catch (err) {
    console.error('[teamLeads] reading lead products failed:', err?.message);
  }
  return out;
}

/** The lead as the team sheet shows it to `actor`. `items` = its lines from lineItemsFor, if read. */
/**
 * The deadline the team set on an open, owned lead, or null. A date without the
 * `nextFollowUpSetAt` mark (the stale-lead sweep's) is not a deadline (models/Lead.js).
 */
export function nextFollowUpOf(lead, rep, now = new Date()) {
  if (!rep || !lead.nextFollowUpSetAt || !lead.nextFollowUpAt || !OPEN_LEAD_STATUSES.includes(lead.status)) return null;
  const at = new Date(lead.nextFollowUpAt);
  return { at, overdue: at.getTime() < now.getTime() };
}

/**
 * Website leads past their deadline: this person's own, or everyone's (`everyone`,
 * for the GTM head and admin). Same rule as the Meta count (metaLeadRepository.countOverdue).
 */
export async function countOverdueLeads(user, { now = new Date(), everyone = false } = {}) {
  if (everyone) return leadRepository.countOverdue(now, null);
  const rep = await salesRepRepository.findByUser(user._id);
  return rep ? leadRepository.countOverdue(now, rep._id) : 0;
}

export function rowOf(lead, actor, now = new Date(), items = undefined, { coupon = null, noMessages = false } = {}) {
  const rep = lead.assignedRep && typeof lead.assignedRep === 'object' ? lead.assignedRep : null;
  const ownerUserId = rep?.user ? idOf(rep.user) : null;
  const last = lead.activities?.[lead.activities.length - 1];
  const lastUpdateAt = last?.at || lead.updatedAt || lead.createdAt || null;
  const quietDays = rep && lastUpdateAt ? Math.floor((now - new Date(lastUpdateAt)) / DAY) : 0;
  // `name` here is the stored name ('' when unknown, unlike the 'Customer' label
  // above) — what the Edit details form starts from. Only for people who may edit.
  const contact = seesContact(actor, ownerUserId) ? { phone: lead.phone || null, email: lead.email || null, name: lead.name || '' } : null;
  return {
    id: idOf(lead._id),
    name: lead.name || 'Customer',
    status: lead.status,
    score: lead.leadScore || 0,
    source: lead.primarySource || null,
    detail: detailOf(lead, items),
    followUpStatus: lead.followUpStatus && FOLLOW_UP_STATUSES[lead.followUpStatus]
      ? { status: lead.followUpStatus, label: FOLLOW_UP_STATUSES[lead.followUpStatus], at: lead.followUpStatusAt || null }
      : null,
    hasPurchased: !!lead.hasPurchased,
    returning: (lead.reopenCount || 0) > 0,
    createdAt: lead.createdAt,
    lastUpdateAt,
    followingUp: rep
      ? { repId: idOf(rep._id), name: rep.name, at: lead.assignedAt, mine: !!ownerUserId && ownerUserId === idOf(actor._id) }
      : null,
    // The next follow-up the team set (website leads go overdue like Meta leads).
    nextFollowUp: nextFollowUpOf(lead, rep, now),
    // Followed up on but nothing logged for a week: the head decides (no auto-release).
    quietDays: rep && quietDays >= LEAD_QUIET_DAYS && OPEN_LEAD_STATUSES.includes(lead.status) ? quietDays : 0,
    // Null unless closed without a sale; then { at, by, reason, label, note }.
    resolved: lead.status === 'lost' ? resolvedView(lead.resolution, { fallbackText: lead.lostReason || '', fallbackAt: lastUpdateAt }) : null,
    canResolve: canReassign(actor) || (canFollowUp(actor) && !!ownerUserId && ownerUserId === idOf(actor._id)),
    contact,
    // The coupon they hold and did not (yet) buy with, or null (services/couponFollowUp).
    coupon,
    // Replied STOP on WhatsApp: call them, never message.
    noMessages,
  };
}

/** Lead id → the parts of a row that live elsewhere: the coupon and a STOP on WhatsApp. */
async function extrasFor(leads, now) {
  const [coupons, stopped] = await Promise.all([
    couponsForLeads(leads, now),
    optedOutAmong(leads.map((l) => toE164India(l.phone))),
  ]);
  return new Map(leads.map((l) => [idOf(l._id), { coupon: coupons.get(idOf(l._id)) ?? null, noMessages: stopped.has(toE164India(l.phone)) }]));
}

// ── List ──────────────────────────────────────────────────────────────────────

export const TEAM_LEAD_SORTS = {
  score: { field: 'leadScore', dir: -1, type: 'number' },
  newest: { field: 'createdAt', dir: -1, type: 'date' },
  updated: { field: 'updatedAt', dir: -1, type: 'date' },
};
export const TEAM_LEAD_VIEWS = ['all', 'free', 'mine', 'person', 'resolved'];
export const TEAM_LEAD_STATUS_FILTERS = ['open', 'all', ...LEAD_STATUSES];
/** "Follow-up" filter: the newest status recorded, or 'none' for leads with none yet. */
export const TEAM_LEAD_FOLLOW_UP_FILTERS = ['none', ...FOLLOW_UP_STATUS_KEYS];

function followUpClause(v) {
  if (v === 'none') return { followUpStatus: null };
  // Served by the index team_follow_up_score (models/Lead.js).
  return FOLLOW_UP_STATUS_KEYS.includes(v) ? { followUpStatus: v } : null;
}

function statusClause(status) {
  if (!status || status === 'open') return { status: { $in: OPEN_LEAD_STATUSES } };
  if (status === 'all') return null;
  return LEAD_STATUSES.includes(status) ? { status } : { status: { $in: OPEN_LEAD_STATUSES } };
}

function searchClause(q, actor, myRep) {
  // The same rule as seesContact: parts of a hidden number or address find nothing.
  const scope = { seesAll: isAdmin(actor) || isGtmHead(actor), own: myRep ? { assignedRep: myRep._id } : null };
  // A phone number typed with spaces or a +91 ("+91 98765 43210") is one number, not three words.
  const compact = compactPhone(q);
  if (isPhoneText(q) && phoneSearchPattern(compact)) return phoneClause(compact, scope) ?? noMatch();
  const words = searchWords(q);
  if (!words.length) return null;
  return and(searchClauses(words, ['name'], (w) => [emailClause(w, scope), phoneClause(w, scope)].filter(Boolean)));
}

/**
 * Which sheet: `website` (the default — every lead with a website signal) or
 * `whatsapp` (leads whose only signal is a WhatsApp chat). The WhatsApp sheet is not
 * a menu tab: the WhatsApp chats screen links to it from a chat's lead, so the lead's
 * history and Follow up are still one click away. See config/leadConstants.js.
 */
export const TEAM_LEAD_CHANNELS = ['website', 'whatsapp', 'any'];
const channelClause = (channel) => {
  if (channel === 'any') return null; // the sales inbox's Resolved tab: both kinds
  return channel === 'whatsapp' ? WHATSAPP_ONLY_LEAD : WEBSITE_LEAD;
};

/**
 * ?source=cart_abandoned or ?source=payment_failed,payment_cancelled — only leads that
 * carry one of these signals (the Follow-ups screen's tabs: Rexa = whatsapp_chat, the
 * AI's hand-overs; Project enquiries = consultation; Website = checkout / cart / payment).
 * A source names its own channel, so it replaces the Website-vs-WhatsApp split: a
 * WhatsApp hand-over is listed even though it is not on Website leads.
 */
export const TEAM_LEAD_MAX_SOURCES = 4;
export function parseLeadSources(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const list = [...new Set(String(raw).split(',').map((s) => s.trim()).filter(Boolean))];
  if (!list.length || list.length > TEAM_LEAD_MAX_SOURCES || list.some((s) => !SOURCE_TYPES.includes(s))) {
    throw fail('Unknown lead source.', 400);
  }
  return list;
}
const sourceClause = (list) => ({ 'sources.type': list.length === 1 ? list[0] : { $in: list } });

/** A picked range longer than this is refused: the sheet is a worklist, not a report. */
export const TEAM_LEAD_MAX_RANGE_DAYS = 366;

/**
 * ?from=YYYY-MM-DD&to=YYYY-MM-DD → leads that came in on those India days (both ends
 * included; one day = from and to the same). Either end alone is open-ended.
 * Applied in the query itself, so cursor pages stay correct and bounded.
 */
function dateClause(from, to) {
  if (!from && !to) return null;
  if ((from && !istDayStart(from)) || (to && !istDayStart(to))) throw fail('Pick a real date.', 400);
  const start = istDayStart(from);
  const end = istDayStart(to);
  if (start && end) {
    if (end < start) throw fail('The end date is before the start date.', 400);
    if ((end - start) / 86_400_000 >= TEAM_LEAD_MAX_RANGE_DAYS) throw fail(`Pick at most ${TEAM_LEAD_MAX_RANGE_DAYS} days.`, 400);
  }
  return { createdAt: istRange(from, to) };
}

/**
 * GET /staff/leads?view=all|free|mine|person|resolved&rep=&status=open|all|new|…&q=&sort=score|newest|updated
 *   &channel=website|whatsapp&from=YYYY-MM-DD&to=YYYY-MM-DD&cursor=
 * Keyset-paged (never skip). Dormant sign-ups (the admin "Nurture" bucket) are not
 * on the sheet: they are a marketing list, not people to ring.
 */
export async function listTeamLeads(actor, params = {}) {
  assertView(actor);
  const f = plainQuery(params);
  const view = TEAM_LEAD_VIEWS.includes(f.view) ? f.view : 'all';
  // Resolved: leads closed without a sale, by anyone (or ?rep=), last touched first (they all score 0).
  const resolved = view === 'resolved';
  const sortName = resolved ? 'updated' : Object.hasOwn(TEAM_LEAD_SORTS, f.sort || '') ? f.sort : 'score';
  const sources = parseLeadSources(f.source);
  const myRep = await salesRepRepository.findByUser(actor._id);

  // ?id= — one lead (a hot-soup or notification link): every other filter is dropped so
  // the lead shows whatever its status, channel or owner. Access was checked above.
  const only = isObjectId(f.id) ? { _id: new mongoose.Types.ObjectId(f.id) } : null;

  let owner = null;
  if (only) owner = null;
  else if (view === 'free') owner = { assignedRep: null };
  else if (view === 'mine') {
    if (!myRep) return { leads: [], nextCursor: null, sort: sortName, you: youOf(actor, null) };
    owner = { assignedRep: myRep._id };
  } else if (resolved && f.rep === 'me') { // the sales inbox's "My leads"
    if (!myRep) return { leads: [], nextCursor: null, sort: sortName, you: youOf(actor, null) };
    owner = { assignedRep: myRep._id };
  } else if (view === 'person' || (resolved && f.rep)) {
    if (!isObjectId(f.rep)) throw fail('Pick a person.', 400);
    owner = { assignedRep: new mongoose.Types.ObjectId(f.rep) };
  }

  const query = only ? and({ primarySource: { $ne: NURTURE_SOURCE } }, only) : and(
    { primarySource: { $ne: NURTURE_SOURCE } },
    // WhatsApp-only leads live on the WhatsApp chats screen, not on Website leads —
    // unless the list asks for exact sources, which say their own channel.
    sources ? sourceClause(sources) : channelClause(f.channel),
    dateClause(f.from, f.to),
    resolved ? { status: 'lost' } : statusClause(f.status),
    owner,
    followUpClause(f.followUp),
    searchClause(f.q, actor, myRep),
  );
  const { items, ...page } = await keysetPage({
    query, sorts: TEAM_LEAD_SORTS, sortName, cursor: f.cursor, pageSize: TEAM_LEADS_PAGE_SIZE,
    find: (q, o) => leadRepository.teamPage(q, o),
  });
  const now = new Date();
  const [lines, extras] = await Promise.all([lineItemsFor(items), extrasFor(items, now)]);
  return { ...page, leads: items.map((l) => rowOf(l, actor, now, lines.get(idOf(l._id)), extras.get(idOf(l._id)))), you: youOf(actor, myRep) };
}

/**
 * The sales inbox badge: leads nobody has taken (status new, no rep) that came in since
 * `since`, with the same channel and nurture rules as the list. Counted up to `cap`.
 */
export async function countFreeNewLeads(actor, { sources = null, since, cap }) {
  assertView(actor);
  const query = and(
    { primarySource: { $ne: NURTURE_SOURCE } },
    sources ? sourceClause(sources) : channelClause('website'),
    { assignedRep: null, status: 'new', createdAt: { $gte: since } },
  );
  return leadRepository.countCapped(query, cap);
}

const youOf = (actor, myRep) => ({
  canFollowUp: canFollowUp(actor),
  canReassign: canReassign(actor),
  repId: myRep ? idOf(myRep._id) : null,
});

/** GET /staff/leads/people — names for the "by person" filter; who a head can reassign to. */
export async function teamLeadPeople(actor) {
  assertView(actor);
  const reps = await salesRepRepository.findActive();
  const out = { people: reps.map((r) => ({ repId: idOf(r._id), name: r.name })) };
  if (canReassign(actor)) {
    const gtm = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
    out.sellers = gtm.filter((u) => gtmRoleOf(u) !== null).map((u) => ({ userId: idOf(u._id), name: u.name }));
  }
  return out;
}

// ── One lead ──────────────────────────────────────────────────────────────────

const HISTORY_LABELS = {
  note: 'Note', call: 'Call', email: 'E-mail', sms: 'SMS', status_change: 'Status changed',
  claim: 'Started following up', assignment: 'Owner changed', conversion: 'Converted to order',
  follow_up: 'Follow-up', quotation: 'Quotation made', resolve: 'Resolved', reopen: 'Opened again',
};

/** A history line's label: a follow-up shows its status ("No response"). */
const historyLabel = (a) => {
  const label = (a.type === 'follow_up' && FOLLOW_UP_STATUSES[a.meta?.status]) || HISTORY_LABELS[a.type] || a.type;
  const reason = NO_BUY_REASONS[a.meta?.noBuyReason];
  return reason ? `${label} · ${reason}` : label;
};

/** The row with its products read — for a single lead after a write or on open. */
async function rowWithItems(lead, actor) {
  const now = new Date();
  const [lines, extras] = await Promise.all([lineItemsFor([lead]), extrasFor([lead], now)]);
  return rowOf(lead, actor, now, lines.get(idOf(lead._id)), extras.get(idOf(lead._id)));
}

export async function teamLeadRow(leadId, actor) {
  const lead = await leadRepository.teamDetail(leadId, 1);
  if (!lead) throw fail('Lead not found.', 404);
  return rowWithItems(lead, actor);
}

/** GET /staff/leads/:id — the row plus its history, newest first. Everyone in GTM sees the history. */
export async function getTeamLead(actor, leadId) {
  assertView(actor);
  const lead = await leadRepository.teamDetail(leadId, 50);
  if (!lead) throw fail('Lead not found.', 404);
  void markLeadOpened('website', idOf(lead._id), actor?._id); // their 15-minute reminder is not needed
  const history = (lead.activities || []).slice().reverse().map((a) => ({
    id: idOf(a._id),
    type: a.type,
    label: historyLabel(a),
    followUpStatus: a.type === 'follow_up' && FOLLOW_UP_STATUSES[a.meta?.status] ? a.meta.status : null,
    at: a.at,
    // The named rep it credits, else the login that did it (system lines have neither).
    who: a.rep?.name || a.by?.name || null,
    notes: a.notes || '',
  }));
  // Details edits are kept apart from follow-ups (see Lead.edits) but read as history.
  for (const e of lead.edits || []) {
    history.push({
      id: `edit-${new Date(e.at).getTime()}`, type: 'edit', label: 'Details edited', followUpStatus: null, at: e.at,
      who: e.byName || null,
      notes: (e.changes || []).map((c) => `${c.field}: ${c.from || '—'} → ${c.to || '—'}`).join('; '),
    });
  }
  history.sort((a, b) => new Date(b.at) - new Date(a.at));
  const signals = (lead.sources || []).map((s) => ({ type: s.type, at: s.capturedAt }));
  // Their WhatsApp chat with us, for the people who can open the chats page.
  // Their phone calls to the business number and the orders on that phone (Calls page).
  const chatId = instagramOf(lead)?.chatId;
  const [whatsapp, phone, instagramChat] = await Promise.all([
    canSeeChats(actor) && lead.phone ? chatForLeadPhone(lead.phone) : null,
    lead.phone ? callsForPhone(actor, lead.phone) : null,
    canSeeChats(actor) && chatId ? dmForLead(chatId) : null,
  ]);
  return { lead: { ...(await rowWithItems(lead, actor)), history, signals, whatsapp, phone, instagramChat } };
}

// ── Writes ────────────────────────────────────────────────────────────────────

/**
 * POST /staff/leads/:id/follow-up — take the lead.
 * { outcome: 'claimed' | 'already_yours' | 'taken' | 'closed', lead }.
 * 'taken' is what the slower of two simultaneous clicks gets: not an error, the
 * row showing who has it.
 */
export async function followUp(actor, leadId) {
  assertView(actor);
  if (!canFollowUp(actor)) throw fail('Only the GTM team and admin can follow up on leads.', 403);
  const rep = await salesRepRepository.findOrCreateForUser(actor);
  const won = await leadRepository.claimForTeam(leadId, { repId: rep._id, actorId: actor._id, openStatuses: OPEN_LEAD_STATUSES });
  const lead = await teamLeadRow(leadId, actor);
  if (won) {
    await recordLeadTaken({ user: actor, source: 'lead', subjectId: leadId });
    return { outcome: 'claimed', lead };
  }
  if (lead.followingUp?.repId === idOf(rep._id)) return { outcome: 'already_yours', lead };
  if (lead.followingUp) return { outcome: 'taken', lead };
  return { outcome: 'closed', lead };
}

/** POST /staff/leads/:id/release — give it back. The owner, the GTM head or admin. Idempotent. */
export async function releaseLead(actor, leadId) {
  assertView(actor);
  const current = await leadRepository.teamDetail(leadId, 1);
  if (!current) throw fail('Lead not found.', 404);
  const rep = current.assignedRep;
  if (!rep) return { outcome: 'already_free', lead: await rowWithItems(current, actor) };
  const mine = !!rep.user && idOf(rep.user) === idOf(actor._id);
  if (!mine && !canReassign(actor)) throw fail('Only the person following up, the GTM head or admin can do this.', 403);
  const moved = await leadRepository.moveOwner(leadId, {
    fromRepId: rep._id, toRepId: null, actorId: actor._id, action: 'release',
    notes: mine ? `${rep.name} stopped following up` : `${actor.name || 'Admin'} took the lead off ${rep.name}`,
  });
  const lead = await teamLeadRow(leadId, actor);
  return { outcome: moved ? 'released' : 'changed', lead };
}

/** POST /staff/leads/:id/reassign { userId } — GTM head or admin moves it to anyone in GTM. */
export async function reassignLead(actor, leadId, userId) {
  assertView(actor);
  if (!canReassign(actor)) throw fail('Only the GTM head or admin can reassign a lead.', 403);
  const gtm = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
  const target = gtm.find((u) => idOf(u._id) === String(userId) && gtmRoleOf(u) !== null);
  if (!target) throw fail('Pick someone in the GTM team.', 400);

  const current = await leadRepository.teamDetail(leadId, 1);
  if (!current) throw fail('Lead not found.', 404);
  if (!OPEN_LEAD_STATUSES.includes(current.status)) throw fail('This lead is closed.', 409);
  const toRep = await salesRepRepository.findOrCreateForUser(target);
  const from = current.assignedRep;
  if (from && idOf(from._id) === idOf(toRep._id)) return { outcome: 'unchanged', lead: await rowWithItems(current, actor) };

  const moved = await leadRepository.moveOwner(leadId, {
    fromRepId: from ? from._id : null, toRepId: toRep._id, actorId: actor._id, action: 'reassign',
    notes: from ? `Moved from ${from.name} to ${toRep.name}` : `Given to ${toRep.name}`,
  });
  // Their phone, at once (best effort, never slows the answer).
  if (moved) void alertLeadGiven({ source: 'website', leadId: idOf(current._id), name: current.name, primarySource: current.primarySource }, target._id, actor);
  const lead = await teamLeadRow(leadId, actor);
  return { outcome: moved ? 'reassigned' : 'changed', lead };
}

// ── Edit details ──────────────────────────────────────────────────────────────

export const LEAD_NAME_MAX = 120;
export const LEAD_EDITS_KEPT = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DETAIL_LABELS = { name: 'Name', phone: 'Phone', email: 'E-mail' };

/** May `actor` edit this lead's details? Same people who may see its phone. */
export const canEditLead = (actor, ownerUserId) => seesContact(actor, ownerUserId);

/** Pure: the cleaned value for one field, or throws a 400 the person can act on. */
export function cleanLeadDetail(field, raw) {
  if (raw != null && typeof raw !== 'string') throw fail(`${DETAIL_LABELS[field]} must be text.`, 400);
  const text = String(raw ?? '').trim();
  if (field === 'name') {
    if (text.length > LEAD_NAME_MAX) throw fail(`Keep the name under ${LEAD_NAME_MAX} characters.`, 400);
    return text;
  }
  if (!text) return null;
  if (field === 'phone') {
    const phone = normalizePhone(text);
    if (!phone || phone.length !== 10) throw fail('Type a 10-digit phone number.', 400);
    return phone;
  }
  const email = normalizeEmail(text);
  if (!EMAIL_RE.test(email) || email.length > 254) throw fail('That e-mail address does not look right.', 400);
  return email;
}

/**
 * PATCH /staff/leads/:id { name?, phone?, email?, seen?: { name, phone, email } }
 * Fix a lead's name or contact details. `seen` = what the form was opened with;
 * when someone saved in between → outcome 'changed' (409) with their version.
 * → { outcome: 'saved' | 'unchanged' | 'changed', lead }
 */
export async function updateLeadDetails(actor, leadId, body = {}) {
  assertView(actor);
  if (!isObjectId(leadId)) throw fail('Lead not found.', 404);
  const current = await leadRepository.findForDetailsEdit(leadId);
  if (!current) throw fail('Lead not found.', 404);
  const ownerUserId = current.assignedRep?.user ? idOf(current.assignedRep.user) : null;
  if (!canEditLead(actor, ownerUserId)) {
    throw fail('Only the person following up, the GTM head or admin can edit this lead.', 403);
  }

  const now = { name: current.name || '', phone: current.phone || null, email: current.email || null };
  if (body.seen && typeof body.seen === 'object') {
    // Only the fields the caller says it saw are compared.
    const same = (f) => !Object.hasOwn(body.seen, f) || String(body.seen[f] ?? '') === String(now[f] ?? '');
    if (!['name', 'phone', 'email'].every(same)) return { outcome: 'changed', lead: await teamLeadRow(leadId, actor) };
  }

  const set = {};
  const changes = [];
  for (const field of ['name', 'phone', 'email']) {
    if (body[field] === undefined) continue;
    const value = cleanLeadDetail(field, body[field]);
    if ((value ?? '') === (now[field] ?? '')) continue;
    set[field] = value;
    changes.push({ field: DETAIL_LABELS[field], from: now[field] ?? '', to: value ?? '' });
  }
  if (!changes.length) return { outcome: 'unchanged', lead: await teamLeadRow(leadId, actor) };
  const after = { ...now, ...set };
  if (!after.phone && !after.email) throw fail('Keep at least a phone number or an e-mail.', 400);

  const saved = await leadRepository.applyDetailsEdit(leadId, now, set, {
    at: new Date(), by: actor._id, byName: actor.name || actor.email || '', changes,
  }, LEAD_EDITS_KEPT);
  if (!saved) return { outcome: 'changed', lead: await teamLeadRow(leadId, actor) };
  return { outcome: 'saved', lead: await teamLeadRow(leadId, actor) };
}

// ── Follow-up status ──────────────────────────────────────────────────────────

// A second identical click within this window is the same follow-up, not a new one.
const DUPLICATE_WINDOW_MS = 15 * 1000;
// Statuses that mean the customer was reached (they bump a new lead to contacted).
const REACHED = new Set(['responded', 'whatsapp', 'other', 'converted']);

/**
 * POST /staff/leads/:id/follow-ups { status, note } — record how a follow-up went.
 *
 *   status  one of FOLLOW_UP_STATUSES; `other` needs a note
 *   note    optional free text (≤ FOLLOW_UP_NOTE_MAX)
 *   noBuyReason  coupon leads only, optional: why they did not buy (NO_BUY_REASONS)
 *
 * Who: the person following up, the GTM head, admin. The lead must be open and
 * someone must be following it up (click Follow up first).
 * → { outcome: 'saved' | 'duplicate' | 'closed' | 'not_following' | 'changed', lead, warning? }
 *
 * Then the lead's own status moves (see FOLLOW_UP_STATUSES in leadConstants):
 * Not interested closes it as lost; Converted moves it to qualified and leaves it
 * open, because only a real paid order marks a lead won.
 */
export async function recordFollowUp(actor, leadId, body = {}) {
  assertView(actor);
  if (!canFollowUp(actor)) throw fail('Only the GTM team and admin can update follow-ups.', 403);
  const status = typeof body.status === 'string' ? body.status : '';
  if (!FOLLOW_UP_STATUS_KEYS.includes(status)) throw fail('Pick how the follow-up went.', 400);
  if (body.note != null && typeof body.note !== 'string') throw fail('The note must be text.', 400);
  // The note may be formatted (rich-text box): cleaned here, limit counts words.
  const { value: note, tooLong } = cleanRichTextWithin(body.note, FOLLOW_UP_NOTE_MAX);
  if (tooLong) throw fail(`Keep the note under ${FOLLOW_UP_NOTE_MAX} characters.`, 400);
  if (status === 'other' && !note) throw fail('Type what happened when you pick "Others".', 400);
  const noBuyReason = body.noBuyReason == null || body.noBuyReason === '' ? null : String(body.noBuyReason);
  if (noBuyReason && !Object.hasOwn(NO_BUY_REASONS, noBuyReason)) throw fail('Pick why they did not buy.', 400);
  if (noBuyReason === 'other' && !note) throw fail('Type the reason when you pick "Other reason".', 400);
  // When to try again (as on Meta leads), moved into office hours: every outcome that
  // leaves the lead open asks; Converted / Not interested close it and clear it. The
  // website always sends one; a caller that sends none (the phone app) gets the next
  // working day at 11 am rather than a refusal. A date that IS sent must be valid.
  let nextAt = null;
  if (!FOLLOW_UP_CLOSING.includes(status)) {
    const now = new Date();
    const given = body.nextAt != null && body.nextAt !== '';
    nextAt = readNextAt(given ? body.nextAt : new Date(istMidnight(now.getTime()) + DAY_MS + 11 * 3_600_000).toISOString(), now);
  }

  const current = await leadRepository.teamDetail(leadId, 1);
  if (!current) throw fail('Lead not found.', 404);
  if (!OPEN_LEAD_STATUSES.includes(current.status)) {
    return { outcome: 'closed', lead: await rowWithItems(current, actor) };
  }
  const rep = current.assignedRep;
  if (!rep) return { outcome: 'not_following', lead: await rowWithItems(current, actor) };
  const mine = !!rep.user && idOf(rep.user) === idOf(actor._id);
  if (!mine && !canReassign(actor)) {
    throw fail('Only the person following up, the GTM head or admin can update this lead.', 403);
  }

  // A double click (or a retried request) records one follow-up, not two.
  const now = new Date();
  const last = current.activities?.[current.activities.length - 1];
  if (last?.type === 'follow_up' && idOf(last.by) === idOf(actor._id) && last.meta?.status === status
    && (last.notes || '') === note && (last.meta?.noBuyReason ?? null) === noBuyReason && now - new Date(last.at) < DUPLICATE_WINDOW_MS) {
    return { outcome: 'duplicate', lead: await rowWithItems(current, actor) };
  }

  // The reason belongs to a coupon; on any other lead it is dropped.
  const reason = noBuyReason && holdsCoupon(current) ? { noBuyReason } : {};
  const set = { followUpStatus: status, followUpStatusAt: now, ...reason };
  if (REACHED.has(status) || status === 'not_interested') Object.assign(set, { lastContactedAt: now, contactedBy: actor._id });
  // A call nobody answered is still a contact attempt: it restarts the hot-soup clock,
  // and the next try is due when they said (the lead stays "new" until someone answers).
  if (status === 'no_response') Object.assign(set, { lastContactedAt: now, contactedBy: actor._id });
  // The deadline, marked as the team's own so it counts as overdue once it passes.
  Object.assign(set, nextAt ? { nextFollowUpAt: nextAt, nextFollowUpSetAt: now } : { nextFollowUpAt: null, nextFollowUpSetAt: null });
  const saved = await leadRepository.recordTeamFollowUp(leadId, {
    ownerRepId: rep._id,
    openStatuses: OPEN_LEAD_STATUSES,
    // Credited to the owner when it is theirs; otherwise the head / admin by login.
    entry: { type: 'follow_up', by: actor._id, rep: mine ? rep._id : null, at: now, notes: note, meta: { status, via: 'team', ...reason, ...(nextAt && { nextAt }) } },
    set,
  });
  if (!saved) return { outcome: 'changed', lead: await teamLeadRow(leadId, actor) };
  // The daily target (services/salesActivityService.js decides whether it counts). Never throws.
  await recordFollowUpOutcome({ user: actor, source: 'lead', subjectId: String(leadId), phone: current.phone, outcome: status, at: now });

  // The lead's own status. The follow-up is already saved; if this step fails the
  // card says so instead of pretending, and choosing the status again finishes it.
  let warning;
  try {
    const opts = { actorId: actor._id, repId: mine ? rep._id : null };
    if (status === 'not_interested') {
      await leadSyncService.applyLeadStatus(leadId, 'lost', { ...opts, lostReason: richTextToPlain(note).replace(/\s+/g, ' ').slice(0, 500) || 'Not interested', notes: 'Closed: not interested',
        resolution: { at: now, by: actor._id, byName: actor.name || '', reason: 'not_interested', note: richTextToPlain(note).trim().slice(0, FOLLOW_UP_NOTE_MAX) } });
    } else if (status === 'converted' && current.status !== 'qualified') {
      await leadSyncService.applyLeadStatus(leadId, 'qualified', { ...opts, notes: 'Converted — closes as won when the order is paid' });
    } else if (REACHED.has(status) && current.status === 'new') {
      await leadSyncService.applyLeadStatus(leadId, 'contacted', { ...opts, notes: 'First contact logged' });
    }
  } catch (err) {
    console.error('[teamLeads] follow-up status move failed:', err?.message);
    warning = 'Follow-up saved, but the lead status did not update. Pick the status again.';
  }
  return { outcome: 'saved', lead: await teamLeadRow(leadId, actor), ...(warning && { warning }) };
}

/**
 * POST /staff/leads/:id/next-follow-up { nextAt, reason } — move the next follow-up to
 * another time without recording a call, as on Meta leads. The reason goes in the
 * history. Not a follow-up: it does not count for the daily target or as contact.
 * → { outcome: 'rescheduled' | 'unchanged' | 'closed' | 'not_following' | 'changed', lead }
 */
export async function rescheduleLead(actor, leadId, body = {}) {
  assertView(actor);
  const current = await leadRepository.teamDetail(leadId, 1);
  if (!current) throw fail('Lead not found.', 404);
  if (!OPEN_LEAD_STATUSES.includes(current.status)) return { outcome: 'closed', lead: await rowWithItems(current, actor) };
  const rep = current.assignedRep;
  if (!rep) return { outcome: 'not_following', lead: await rowWithItems(current, actor) };
  const mine = !!rep.user && idOf(rep.user) === idOf(actor._id);
  if (!mine && !canReassign(actor)) throw fail('Only the person following up, the GTM head or admin can change this.', 403);
  const now = new Date();
  const nextAt = readNextAt(body.nextAt, now);
  const reason = readReason(body.reason, 'why the follow-up is moving');
  if (current.nextFollowUpSetAt && current.nextFollowUpAt && new Date(current.nextFollowUpAt).getTime() === nextAt.getTime()) {
    return { outcome: 'unchanged', lead: await rowWithItems(current, actor) };
  }
  const saved = await leadRepository.rescheduleTeam(leadId, {
    ownerRepId: rep._id,
    openStatuses: OPEN_LEAD_STATUSES,
    seenNextAt: current.nextFollowUpAt,
    entry: { type: 'note', by: actor._id, rep: mine ? rep._id : null, at: now, notes: `Next follow-up moved: ${reason}`, meta: { via: 'team', nextAt } },
    set: { nextFollowUpAt: nextAt, nextFollowUpSetAt: now },
  });
  return { outcome: saved ? 'rescheduled' : 'changed', lead: await teamLeadRow(leadId, actor) };
}
