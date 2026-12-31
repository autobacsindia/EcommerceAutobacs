/**
 * The GTM sales inbox: one WhatsApp-style list of every lead, whatever it came from.
 * Owner, 2026-12-18.
 *
 * It is a VIEW, not a lead store. Each source is still read through its own list
 * function, so who may see what, which numbers are hidden, and how each list is
 * keyset-paged stay exactly what the four separate screens already do:
 *
 *   website / partners  teamLeadService.listTeamLeads     (Lead)
 *   meta                metaLeadService.listMetaLeads     (MetaLead)
 *   whatsapp            chatPanelService.listChats        (WhatsAppConversation)
 *   instagram           dmPanelService.listDms            (InstagramConversation), only
 *                       while Instagram messages are switched on
 *   calls               callLogService.listCalls          (PhoneCall)
 *
 * ── Merging pages ─────────────────────────────────────────────────────────────
 * Each source is already sorted newest first, so the inbox is a k-way merge: take the
 * newest head of the source buffers until the page is full. The inbox cursor keeps, per
 * source, the source's own cursor for the page in hand plus how many rows of that page
 * were already shown (`k`, always below one source page). That is a bounded step inside
 * one keyset page, never an offset into the collection. Every source keeps its own
 * order, so no row is lost or shown twice between pages even where a source's sort key
 * is not exactly the time the row displays (website leads sort by updatedAt).
 *
 * Errors are not swallowed: a source that fails fails the request, so the inbox never
 * quietly drops a whole kind of lead.
 */
import AppError from '../utils/AppError.js';
import { plainQuery } from '../utils/listQuery.js';
import { normalizePhone } from '../utils/identity.js';
import { gtmRoleOf } from '../config/staff.js';
import { canViewLeads, canReassign, listTeamLeads, countFreeNewLeads, countOverdueLeads } from './teamLeadService.js';
import { canViewMetaLeads, canManageMetaLeads, listMetaLeads } from './metaLeadService.js';
import { canSeeChats, listChats } from './rexa/chatPanelService.js';
import { canSeeCalls, canSeeAllCalls, listCalls, callsSummary } from './calls/callLogService.js';
import metaLeadRepository from '../repositories/metaLeadRepository.js';
import whatsappConversationRepository from '../repositories/whatsappConversationRepository.js';
import { countReviewAsks } from './reviewAskService.js';
import instagramConversationRepository from '../repositories/instagramConversationRepository.js';
import { listDms } from './instagram/dmPanelService.js';
import { readsInstagramDms } from '../config/instagramAssistant.js';

const fail = (message, status) => new AppError(message, status, { expose: true });

export const INBOX_PAGE_SIZE = 30;
/** Badges count at most this many ("99+"). */
export const INBOX_BADGE_CAP = 100;
/** "New" on a tab badge = not taken by anyone, and arrived within this many days. */
export const INBOX_NEW_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
/** Pages fetched from one source for one inbox page, at most (a guard, never reached in practice). */
const MAX_FETCHES = 8;

export const INBOX_TABS = Object.freeze(['all', 'whatsapp', 'instagram', 'meta', 'calls', 'website', 'partners', 'resolved']);
export const INBOX_VIEWS = Object.freeze(['all', 'mine']);
const PARTNER_SOURCE = 'partner_application';

const TAB_SOURCES = Object.freeze({
  all: ['website', 'meta', 'whatsapp', 'instagram', 'calls'],
  whatsapp: ['whatsapp'],
  instagram: ['instagram'],
  meta: ['meta'],
  calls: ['calls'],
  website: ['website'],
  partners: ['partners'],
  // Closed by the team, whatever they came from (services/leadResolveService.js).
  resolved: ['website', 'meta', 'whatsapp', 'instagram'],
});

/** Plain-words reason for a website lead, shown as the row's preview. */
const LEAD_SOURCE_LABELS = Object.freeze({
  consultation: 'Asked for help',
  payment_pending: 'Left at checkout',
  payment_failed: 'Payment failed',
  payment_cancelled: 'Cancelled the payment',
  order_cancelled: 'Order cancelled',
  cart_abandoned: 'Left items in the cart',
  backorder_waitlist: 'On the waiting list',
  dormant_user: 'Signed up, no order yet',
  whatsapp_chat: 'WhatsApp hand-over',
  phone_call: 'Rang us',
  partner_application: 'Partner application',
  instagram_comment: 'Commented on Instagram',
  instagram_dm: 'Wrote on Instagram',
  qr_coupon: 'Got a QR coupon',
  gift_coupon: 'Got a gift coupon',
});

const canSeeDms = (u) => readsInstagramDms() && canSeeChats(u);

export const canUseInbox = (u) => canViewLeads(u);

function assertInbox(actor) {
  if (!canUseInbox(actor)) throw fail('Only the sales team can open the sales inbox.', 403);
}

// ── Rows ──────────────────────────────────────────────────────────────────────

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const join = (...parts) => parts.filter(Boolean).join(' · ');
const at = (v) => (v ? new Date(v) : null);
const digits10 = (p) => (p ? normalizePhone(p) || null : null);

function leadStatus(status) {
  if (status === 'won' || status === 'lost' || status === 'new') return status;
  return 'follow_up';
}

export function fromLead(r, kind) {
  const d = r.detail || {};
  const product = d.items?.[0]?.name || d.productName || null;
  return {
    key: `lead:${r.id}`,
    kind,
    id: r.id,
    name: r.name,
    phone: r.contact?.phone || null,
    ...(d.instagram?.username ? { username: d.instagram.username } : {}),
    preview: join(
      LEAD_SOURCE_LABELS[r.source] || 'Website',
      // An Instagram commenter: the handle to DM back and what they commented.
      d.instagram ? join(d.instagram.username ? `@${d.instagram.username}` : null, d.instagram.keywords?.length ? `"${d.instagram.keywords.join('", "')}"` : null) : null,
      d.business, product, d.total != null ? inr(d.total) : null, d.orderNumber,
    ),
    at: at(r.lastUpdateAt || r.createdAt),
    status: leadStatus(r.status),
    owner: r.followingUp ? { name: r.followingUp.name, mine: !!r.followingUp.mine } : null,
    waiting: false,
    followUp: r.followUpStatus?.label || null,
    resolved: r.resolved || null,
    // The next follow-up the team set has passed (as on Meta leads).
    overdue: !!r.nextFollowUp?.overdue,
  };
}

function metaStatus(r) {
  if (r.resolved) return 'lost';
  if (r.followUpStatus?.status === 'converted') return 'won';
  return r.followingUp ? 'follow_up' : 'new';
}

export function fromMeta(r) {
  return {
    key: `meta:${r.id}`,
    kind: 'meta',
    id: r.id,
    name: r.name || 'Meta lead',
    phone: r.phone || null,
    preview: join('Meta form', r.product || r.campaign),
    at: at(r.leadDate),
    status: metaStatus(r),
    owner: r.followingUp ? { name: r.followingUp.name, mine: !!r.followingUp.mine } : null,
    waiting: false,
    followUp: null,
    resolved: r.resolved || null,
    overdue: !!r.nextFollowUp?.overdue,
  };
}

export function fromChat(r) {
  const p = r.preview || {};
  const text = p.text || (p.type ? 'Photo, voice note or file' : '');
  return {
    key: `wa:${r.phone}`,
    kind: 'whatsapp',
    id: r.phone,
    name: r.name || r.phone,
    phone: r.phone,
    preview: p.dir === 'out' && text ? `You: ${text}` : text,
    at: at(r.lastMessageAt),
    status: r.resolved ? 'lost' : r.needsHuman ? 'needs_reply' : 'chat',
    owner: r.owner ? { name: r.owner.name, mine: false } : null,
    // The customer wrote last: someone owes them a reply.
    waiting: !r.resolved && p.dir === 'in',
    followUp: null,
    resolved: r.resolved || null,
    overdue: false,
  };
}

/** An Instagram chat: no phone number, so the username is what identifies the person. */
export function fromDm(r) {
  const p = r.preview || {};
  const text = p.text || (p.type ? 'Photo, voice note or post' : '');
  return {
    key: `ig:${r.id}`,
    kind: 'instagram',
    id: r.id,
    name: r.name,
    phone: null,
    ...(r.username ? { username: r.username } : {}),
    preview: p.dir === 'out' && text ? `${p.state === 'sent' ? 'You' : 'Not sent'}: ${text}` : text,
    at: at(r.lastMessageAt),
    status: r.resolved ? 'lost' : r.needsHuman ? 'needs_reply' : 'chat',
    owner: r.owner ? { name: r.owner.name, mine: false } : null,
    waiting: !r.resolved && (p.dir === 'in' || (r.needsHuman && p.state !== 'sent')),
    followUp: null,
    resolved: r.resolved || null,
    overdue: false,
    replyUntil: r.replyUntil ?? null,
  };
}

export function fromCall(r) {
  const callBack = !!r.callback?.needed && !r.callback?.doneAt;
  const mins = r.durationSec ? `${Math.floor(r.durationSec / 60)}:${String(r.durationSec % 60).padStart(2, '0')}` : null;
  return {
    key: `call:${r.id}`,
    kind: 'call',
    id: r.id,
    name: r.customerName || r.phone,
    phone: r.phone,
    preview: join(r.status === 'missed' ? 'Missed call' : 'Call', mins, r.hasRecording ? 'recorded' : null),
    at: at(r.startedAt),
    status: callBack ? 'call_back' : r.status === 'missed' ? 'missed' : 'call',
    owner: r.agent ? { name: r.agent.name, mine: false } : null,
    waiting: callBack,
    followUp: null,
    overdue: false,
  };
}

/** The owner names the API returns carry no "mine" for chats and calls: fill it in. */
function markMine(row, actor, ownerId) {
  if (row.owner && ownerId && String(ownerId) === String(actor._id)) row.owner.mine = true;
  return row;
}

// ── Sources ───────────────────────────────────────────────────────────────────

/** On the Resolved tab a lead's time is when it was closed. Chats page by their last message, so they keep that. */
const byClosed = (row) => ({ ...row, at: at(row.resolved?.at) ?? row.at });

/** Each source: may this person read it, and one page of it as inbox rows. */
function sourcesFor(actor, { view, q, resolved = false }) {
  const mine = view === 'mine';
  return {
    website: {
      can: canViewLeads(actor),
      page: async (cursor) => {
        const r = await listTeamLeads(actor, resolved
          ? { view: 'resolved', channel: 'any', ...(mine && { rep: 'me' }), q, cursor }
          : { view: mine ? 'mine' : 'all', sort: 'updated', q, cursor });
        const rows = r.leads.map((l) => fromLead(l, l.source === PARTNER_SOURCE ? 'partner' : 'website'));
        return { rows: resolved ? rows.map(byClosed) : rows, next: r.nextCursor };
      },
    },
    partners: {
      can: canViewLeads(actor),
      page: async (cursor) => {
        const r = await listTeamLeads(actor, { view: mine ? 'mine' : 'all', sort: 'updated', source: PARTNER_SOURCE, q, cursor });
        return { rows: r.leads.map((l) => fromLead(l, 'partner')), next: r.nextCursor };
      },
    },
    meta: {
      can: canViewMetaLeads(actor),
      page: async (cursor) => {
        const r = await listMetaLeads(actor, resolved
          ? { view: 'resolved', ...(mine && { owner: String(actor._id) }), q, cursor }
          : { view: mine ? 'mine' : 'all', q, cursor });
        const rows = r.leads.map(fromMeta);
        return { rows: resolved ? rows.map(byClosed) : rows, next: r.nextCursor };
      },
    },
    whatsapp: {
      can: canSeeChats(actor),
      page: async (cursor) => {
        const r = await listChats({ filter: resolved ? 'resolved' : mine ? 'mine' : undefined, mine: resolved && mine, cursor, user: actor, q });
        return { rows: r.chats.map((c) => markMine(fromChat(c), actor, c.owner?.id)), next: r.nextCursor };
      },
    },
    instagram: {
      can: canSeeDms(actor),
      page: async (cursor) => {
        const r = await listDms({ filter: resolved ? 'resolved' : mine ? 'mine' : undefined, mine: resolved && mine, cursor, user: actor, q });
        return { rows: r.chats.map((c) => markMine(fromDm(c), actor, c.owner?.id)), next: r.nextCursor };
      },
    },
    calls: {
      // Calls have no search: with a search, they are left out rather than listed unfiltered.
      can: canSeeCalls(actor) && !q,
      page: async (cursor) => {
        const agent = mine && canSeeAllCalls(actor) ? String(actor._id) : undefined;
        const r = await listCalls(actor, { view: 'calls', agent, cursor });
        return { rows: r.calls.map((c) => markMine(fromCall(c), actor, c.agent?.id)), next: r.nextCursor };
      },
    },
  };
}

// ── Cursor ────────────────────────────────────────────────────────────────────

const SOURCE_KEYS = ['website', 'partners', 'meta', 'whatsapp', 'instagram', 'calls'];

export function encodeInboxCursor(tab, state) {
  return Buffer.from(JSON.stringify({ v: 1, tab, s: state }), 'utf8').toString('base64url');
}

export function decodeInboxCursor(raw, tab) {
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
  } catch {
    throw fail('This list is out of date. Reload it.', 400);
  }
  const ok = parsed && parsed.v === 1 && parsed.tab === tab && parsed.s && typeof parsed.s === 'object'
    && Object.entries(parsed.s).every(([k, v]) => SOURCE_KEYS.includes(k) && v && typeof v === 'object'
      && (v.c === null || typeof v.c === 'string') && Number.isInteger(v.k) && v.k >= 0 && v.k <= 100 && typeof v.d === 'boolean');
  if (!ok) throw fail('This list is out of date. Reload it.', 400);
  return parsed.s;
}

// ── List ──────────────────────────────────────────────────────────────────────

/**
 * GET /staff/sales-inbox?tab=&view=all|mine&q=&cursor=
 * → { rows, nextCursor, tab, sources } — newest activity first across the tab's sources.
 */
export async function listInbox(actor, params = {}) {
  assertInbox(actor);
  const f = plainQuery(params);
  const tab = INBOX_TABS.includes(f.tab) ? f.tab : 'all';
  const view = INBOX_VIEWS.includes(f.view) ? f.view : 'all';
  const q = typeof f.q === 'string' ? f.q.trim().slice(0, 100) : '';
  const all = sourcesFor(actor, { view, q, resolved: tab === 'resolved' });
  const keys = TAB_SOURCES[tab].filter((k) => all[k].can);
  const saved = decodeInboxCursor(f.cursor, tab);

  // Per source: the cursor of the page in hand, how much of it was shown, done?
  const state = {};
  const buf = {};
  const fetches = {};
  for (const k of keys) {
    state[k] = saved ? (saved[k] ?? { c: null, k: 0, d: true }) : { c: null, k: 0, d: false };
    buf[k] = { rows: [], next: null };
    fetches[k] = 0;
  }

  /** Make sure source `k`'s buffer holds its next row, unless the source is finished. */
  async function fill(k) {
    while (!buf[k].rows.length && !state[k].d) {
      if (fetches[k] > 0) {
        // The page in hand is used up: move to the source's next page.
        if (!buf[k].next) { state[k].d = true; break; }
        state[k] = { c: buf[k].next, k: 0, d: false };
      }
      if (fetches[k] >= MAX_FETCHES) break;
      fetches[k] += 1;
      const page = await all[k].page(state[k].c);
      buf[k] = { rows: page.rows.slice(state[k].k), next: page.next };
      if (!page.rows.length || (!buf[k].rows.length && !page.next)) state[k].d = true;
    }
  }

  await Promise.all(keys.map(fill));
  const rows = [];
  while (rows.length < INBOX_PAGE_SIZE) {
    let best = null;
    for (const k of keys) {
      const head = buf[k].rows[0];
      if (head && (!best || (head.at?.getTime() ?? 0) > (buf[best].rows[0].at?.getTime() ?? 0))) best = k;
    }
    if (!best) break;
    rows.push(buf[best].rows.shift());
    state[best].k += 1;
    if (!buf[best].rows.length) await fill(best);
  }

  const more = keys.some((k) => buf[k].rows.length || !state[k].d);
  return {
    rows: tab === 'all' ? mergeSamePerson(rows) : rows,
    nextCursor: more ? encodeInboxCursor(tab, state) : null,
    tab,
    view,
    // Which sources this person's tab actually read (the screen explains a missing one).
    sources: keys,
    searchSkipsCalls: !!q && TAB_SOURCES[tab].includes('calls'),
  };
}

/**
 * On "All", one person who wrote on WhatsApp, called and filled a Meta form shows once
 * on a page: the newest row stays, the others become its `also` list. Only rows whose
 * number this person may see can be matched; an Instagram chat and its lead share a username.
 */
export function mergeSamePerson(rows) {
  const byPhone = new Map();
  const out = [];
  for (const row of rows) {
    const key = digits10(row.phone) || (row.username ? `@${row.username.toLowerCase()}` : null);
    const first = key ? byPhone.get(key) : null;
    if (first) {
      if (!first.also.includes(row.kind) && row.kind !== first.kind) first.also.push(row.kind);
      if (row.waiting) first.waiting = true;
      if (row.overdue) first.overdue = true;
      continue;
    }
    const kept = { ...row, also: [] };
    if (key) byPhone.set(key, kept);
    out.push(kept);
  }
  return out;
}

// ── Tab badges ────────────────────────────────────────────────────────────────

/**
 * GET /staff/sales-inbox/counts → { tabs: { whatsapp, meta, calls, website, partners, all } }
 * Each is the number of NEW things waiting on that tab, capped at INBOX_BADGE_CAP:
 *   website / partners  leads nobody has taken, status new, from the last INBOX_NEW_DAYS
 *   meta                Meta rows nobody has taken, from the last INBOX_NEW_DAYS
 *   whatsapp            chats that need a person (the same count the WhatsApp page shows)
 *   instagram           Instagram chats that need a person
 *   calls               calls waiting for a call back (the Calls page badge)
 *   reviews             delivered customers still to ask for a Google review: exactly
 *                       the customers the Reviews list shows (reviewAskService)
 * A tab this person cannot read is left out (not 0).
 *
 * `overdue` { website, meta }: follow-ups past the "next follow-up by" the team set —
 * this person's own, or everyone's for the GTM head and admin (who hold few leads
 * themselves). The same rule as the daily target card. Not capped: it is a to-do count.
 */
export async function inboxCounts(actor, { now = new Date() } = {}) {
  assertInbox(actor);
  const since = new Date(now.getTime() - INBOX_NEW_DAYS * DAY);
  const cap = INBOX_BADGE_CAP;
  const jobs = {};
  if (canViewLeads(actor)) {
    jobs.website = countFreeNewLeads(actor, { since, cap });
    jobs.partners = countFreeNewLeads(actor, { sources: [PARTNER_SOURCE], since, cap });
  }
  if (canViewMetaLeads(actor)) jobs.meta = metaLeadRepository.countFreeSince(since, cap);
  if (canSeeChats(actor)) jobs.whatsapp = whatsappConversationRepository.countNeedsHuman();
  if (canSeeDms(actor)) jobs.instagram = instagramConversationRepository.countNeedsHuman();
  if (canSeeCalls(actor)) jobs.calls = callsSummary(actor, { now }).then((s) => s.toCallBack);
  jobs.reviews = countReviewAsks(cap); // every inbox user sees the Reviews list
  const names = Object.keys(jobs);
  const [values, overdue] = await Promise.all([Promise.all(Object.values(jobs)), overdueCounts(actor, now)]);
  const tabs = {};
  names.forEach((n, i) => { tabs[n] = Math.min(Number(values[i]) || 0, cap); });
  // Partners are website leads too, so "all" leaves them out to avoid counting them twice.
  tabs.all = Math.min(['website', 'meta', 'whatsapp', 'instagram', 'calls'].reduce((s, n) => s + (tabs[n] ?? 0), 0), cap);
  return { tabs, cap, newDays: INBOX_NEW_DAYS, role: gtmRoleOf(actor), overdue };
}

async function overdueCounts(actor, now) {
  const out = {};
  const jobs = [];
  if (canViewLeads(actor)) {
    jobs.push(countOverdueLeads(actor, { now, everyone: canReassign(actor) }).then((n) => { out.website = n; }));
  }
  if (canViewMetaLeads(actor)) {
    jobs.push(metaLeadRepository.countOverdue(now, canManageMetaLeads(actor) ? null : actor._id).then((n) => { out.meta = n; }));
  }
  await Promise.all(jobs);
  return out;
}
