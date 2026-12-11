import { listTasks, summaryFor, teamOverview } from '../staffTaskService.js';
import { loadProjectAccess } from '../staffProjectService.js';
import { myDelays, teamDelays } from '../myDelaysService.js';
import { mySoup, board } from '../hotSoup/board.js';
import { listTeamLeads } from '../teamLeadService.js';
import { listMetaLeads } from '../metaLeadService.js';
import { getOrder } from '../teamWorkflowService.js';
import { pipelineCounts, waitingBoard } from '../teamActivityService.js';
import SearchService from '../searchService.js';
import orderRepository from '../../repositories/orderRepository.js';
import { effectivePrice } from '../../utils/productPrice.js';
import { istStartOfDay, formatIsoDateIST } from '../../utils/datetime.js';
import * as paymentRequests from '../paymentRequestService.js';
import { BASE_CURRENCY } from '../../config/expenseCategories.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES } from '../../config/staff.js';
import { rankLeads } from './leadRank.js';
import { lookupFacts } from './facts.js';
import { FACT_TOPIC_VALUES } from '../../config/sprocket.js';
import { hrRunners, TEAM_ATTENDANCE_VIEWS } from './hrTools.js';
import { teamWork, TEAM_WORK_LISTS } from './workTools.js';

/**
 * Sprocket's tools. READ ONLY, and every one runs as the signed-in person:
 * each calls the same service the panel page calls, passing `user` exactly as
 * the route passes `req.user`, so the service's own role and team checks
 * decide what comes back. No tool queries a model directly, and none can write.
 *
 * Results are small, bounded JSON for the model:
 *   - lists are capped (the model sees at most a page; counts say how many more)
 *   - customer details are cut to a first name (no phone, email or address)
 *   - every linkable item carries a `ref` ("ref_3") from the RefBook; the panel
 *     turns [[ref_3]] in the reply into a link for THIS viewer. The model never
 *     writes a URL itself, and a ref it invents matches nothing.
 */

const LIST_CAP = 8;

// ── helpers ─────────────────────────────────────────────────────────────────

const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;
const isHead = (u) => isActiveStaff(u) && u.staff.isHead === true;
const teamOf = (u) => (isActiveStaff(u) ? u.staff.team : null);

/** First name only, phone numbers and emails removed from any free text. */
const firstNameOnly = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const PHONE = /\+?\d[\d\s-]{8,}\d/g;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
export const scrub = (text, max = 120) => String(text ?? '')
  .replace(EMAIL, '[email]').replace(PHONE, '[phone]').replace(/\s+/g, ' ').trim().slice(0, max);

const iso = (d) => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
};

/** Links the model may cite. One book per reply. */
export class RefBook {
  constructor() { this.refs = []; }

  /** { type: 'order'|'task'|'lead', id?, query? } for panel pages, or { href } for a fixed path. */
  add(ref) {
    const key = `ref_${this.refs.length + 1}`;
    this.refs.push({ key, ...ref, label: scrub(ref.label, 80) });
    return key;
  }

  list() { return this.refs; }
}

/** A service said no (403/404) — a normal answer the model explains kindly. */
function refusal(err) {
  const code = err?.statusCode;
  if (code === 403) return { notAllowed: true, message: 'This is outside your access in the panel.' };
  if (code === 404) return { notFound: true };
  throw err;
}

const tryRead = async (fn) => {
  try { return await fn(); } catch (err) { return refusal(err); }
};

// ── tools ───────────────────────────────────────────────────────────────────

const taskRow = (t, refs) => ({
  ref: refs.add({ type: 'task', id: t.id, label: `${t.code} ${t.title}` }),
  code: t.code,
  title: scrub(t.title),
  status: t.statusLabel || t.status,
  priority: t.priorityLabel || t.priority || null,
  dueOn: t.dueOn || null,
  dueTime: t.dueTime || null,
  overdue: !!t.overdue,
  dueToday: !!t.dueToday,
  waitingOnOtherTasks: t.waitingOn || 0,
});

async function myTasks(user, _input, { refs }) {
  await loadProjectAccess(user);
  const [summary, late, today, approvals] = await Promise.all([
    summaryFor(user),
    listTasks(user, { view: 'mine', due: 'overdue' }).catch(refusal),
    listTasks(user, { view: 'mine', due: 'today' }).catch(refusal),
    listTasks(user, { view: 'approvals', scope: 'mine' }).catch(refusal),
  ]);
  const rows = (page) => (page?.tasks || []).slice(0, LIST_CAP).map((t) => taskRow(t, refs));
  return {
    counts: {
      overdue: summary?.late ?? 0,
      dueToday: summary?.today ?? 0,
      inProgress: summary?.inProgress ?? 0,
      unreadUpdates: summary?.inbox ?? 0,
      commentsAssignedToMe: summary?.assignedComments ?? 0,
      waitingForMyApproval: summary?.approvals ?? 0,
      doneThisWeek: summary?.doneWeek ?? 0,
    },
    overdue: rows(late),
    dueToday: rows(today),
    waitingForMyApproval: rows(approvals),
  };
}

const soupRow = (i, user, refs) => {
  const href = isAdmin(user) ? i.hrefAdmin : i.hrefTeam;
  return {
    ...(href ? { ref: refs.add({ href, label: i.refLabel || i.itemName }) } : {}),
    what: scrub(i.itemName || i.refLabel),
    step: i.stageLabel || null,
    heat: i.heat || null,
    dueAt: iso(i.dueAt),
  };
};

async function myFollowUps(user, _input, { refs }) {
  const delays = await tryRead(() => myDelays(user, { limit: LIST_CAP }));
  const result = {
    summary: delays?.summary
      ? { late: delays.summary.late, dueToday: delays.summary.today, pending: delays.summary.pending, lateWithNoReason: delays.summary.noReason }
      : null,
    items: (delays?.items || []).slice(0, LIST_CAP).map((i) => ({
      ...(i.order?.id
        ? { ref: refs.add({ type: 'order', id: i.order.id, query: i.order.number, label: i.order.number }) }
        : i.kind === 'task' && i.key ? { ref: refs.add({ type: 'task', id: String(i.key).split(':')[1], label: i.title }) } : {}),
      what: scrub(i.title),
      step: i.stageLabel || null,
      state: i.bucket, // late | today | pending
      minutesLate: i.minutesLate || 0,
      dueAt: iso(i.dueAt),
      reasonGiven: !!i.reason,
    })),
  };
  // The admin never holds soup — they oversee it (team_issues). Everyone else: what I hold.
  if (isAdmin(user)) {
    result.hotSoup = { note: 'Admins do not hold hot soup; they oversee it. Use team_issues for the company view.' };
  } else {
    const soup = await tryRead(() => mySoup(user));
    result.hotSoup = soup?.items
      ? { counts: soup.counts, hottest: soup.items.slice(0, LIST_CAP).map((i) => soupRow(i, user, refs)) }
      : soup;
  }
  return result;
}

const LEAD_VIEWS = { mine: 'mine', unclaimed: 'free' };

async function myLeads(user, input, { refs, now }) {
  const view = LEAD_VIEWS[input.view] || 'mine';
  const [web, meta] = await Promise.all([
    tryRead(() => listTeamLeads(user, { view, status: 'open', sort: 'score' })),
    tryRead(() => listMetaLeads(user, { view })),
  ]);
  const normal = [];
  for (const l of web?.leads || []) {
    normal.push({
      key: `w:${l.id}`, kind: 'website', id: l.id, name: l.name,
      createdAt: l.createdAt, status: l.status, followUpStatus: l.followUpStatus?.status,
      lastContactAt: l.followUpStatus?.at || null, nextFollowUpAt: null,
      crmScore: l.score, product: l.detail?.productName || '', vehicle: l.detail?.makeModel || '',
    });
  }
  for (const l of meta?.leads || []) {
    normal.push({
      key: `m:${l.id}`, kind: 'meta', id: l.id, name: l.name,
      createdAt: l.leadDate || null, status: '', followUpStatus: l.followUpStatus?.status,
      lastContactAt: l.followUpStatus?.at || null,
      nextFollowUpAt: l.nextFollowUp?.at ?? (l.nextFollowUp instanceof Date || typeof l.nextFollowUp === 'string' ? l.nextFollowUp : null),
      product: l.product, campaign: l.campaign, hasPhone: !!l.phone || !!l.contactHidden,
    });
  }
  const ranked = rankLeads(normal, now).filter((l) => l.score > 0);
  const metaHref = isAdmin(user) ? '/admin/meta-leads' : '/team/meta-leads';
  return {
    view: input.view === 'unclaimed' ? 'unclaimed (nobody following up yet)' : 'mine',
    howScored: 'Fixed formula: freshness (30) + stage (20) + buying signal (30) + last contact (20).',
    websiteLeads: web?.notAllowed ? 'not in your access' : (web?.leads || []).length,
    metaLeads: meta?.notAllowed ? 'not in your access' : (meta?.leads || []).length,
    top: ranked.slice(0, LIST_CAP).map((l) => ({
      ref: l.kind === 'website'
        ? refs.add({ type: 'lead', id: l.id, query: firstNameOnly(l.name), label: firstNameOnly(l.name) || 'Lead' })
        : refs.add({ href: metaHref, label: firstNameOnly(l.name) || 'Meta lead' }),
      firstName: firstNameOnly(l.name) || null,
      from: l.kind === 'website' ? 'website' : 'Meta ads',
      score: l.score,
      why: l.reasons,
      interestedIn: scrub(l.product || l.vehicle, 60) || null,
    })),
  };
}

async function findOrder(user, input, { refs }) {
  const ids = await orderRepository.findIdsByNumber(input.number, 3);
  if (ids.length === 0) return { found: false, note: 'No order has that number. Check the digits.' };
  const opened = [];
  for (const id of ids) {
    const o = await tryRead(() => getOrder(user, String(id)));
    if (o && !o.notFound && !o.notAllowed) { opened.push(o); break; }
  }
  if (opened.length === 0) return { found: false, note: 'Either no such order, or it is not in your lists in the panel.' };
  const o = opened[0];
  return {
    found: true,
    ref: refs.add({ type: 'order', id: o.id, query: o.orderNumber, label: `#${o.orderNumber}` }),
    orderNumber: `#${o.orderNumber}`,
    placedAt: iso(o.createdAt),
    paidAt: iso(o.paidAt),
    status: o.status,
    paymentStatus: o.paymentStatus,
    totalRupees: o.totalAmount ?? null,
    soldBy: o.source === 'sales' ? 'Sales team' : 'Website',
    customerFirstName: firstNameOnly(typeof o.customer === 'string' ? o.customer : o.customer?.name),
    city: scrub(o.city, 60),
    whereItIs: scrub(o.summary, 160) || null,
    items: (o.lines || []).slice(0, 10).map((l) => ({
      name: scrub(l.name, 80), quantity: l.quantity, step: l.stageLabel || null,
    })),
    parcels: (o.parcels || []).slice(0, 5).map((p) => ({
      status: p.status, courier: p.courier || null, trackingNumber: p.trackingNumber || null,
      shippedAt: iso(p.shippedAt), deliveredAt: iso(p.deliveredAt),
    })),
    eta: o.eta || null,
  };
}

const productRow = (p, refs, now) => {
  const price = effectivePrice(p, now);
  return {
    ref: refs.add({ href: `/products/${encodeURIComponent(p.slug)}`, label: p.name }),
    name: scrub(p.name, 100),
    brand: scrub(p.brand?.name || p.brand, 40) || null,
    priceRupees: Number.isFinite(Number(price)) ? Number(price) : null,
    mrpRupees: typeof p.originalPrice === 'number' && p.originalPrice > price ? p.originalPrice : null,
    stock: p.stock || null,
  };
};

/** Exported for the customer assistant (services/rexa/tools.js): one catalogue read, two audiences. */
export async function searchProducts(user, input, { refs, now }) {
  const result = await SearchService.searchProducts({
    q: input.query,
    limit: LIST_CAP,
    page: 1,
    ...(input.vehicle_make ? { vehicleMake: input.vehicle_make } : {}),
    ...(input.vehicle_model ? { vehicleModel: input.vehicle_model } : {}),
  });
  const products = (result?.products || []).filter((p) => p?.slug && p.isActive !== false);
  return {
    total: result?.pagination?.total ?? products.length,
    products: products.slice(0, LIST_CAP).map((p) => productRow(p, refs, now)),
    ...(result?.corrections?.length ? { searchedInstead: result.corrections } : {}),
  };
}

export async function vehicleFitment(user, input, ctx) {
  const out = await searchProducts(user, {
    query: input.category || '', vehicle_make: input.make, vehicle_model: input.model,
  }, ctx);
  return {
    vehicle: [input.make, input.model].filter(Boolean).join(' '),
    ...(input.year ? { yearNote: 'The catalogue records fitment by make and model, not by year. Mention that the year is not checked.' } : {}),
    ...out,
  };
}

async function teamIssues(user, _input, { refs }) {
  if (!isAdmin(user) && !isHead(user)) {
    return { notAllowed: true, message: 'Team issues are for team heads and the admin. You can see your own work with my_tasks and my_follow_ups.' };
  }
  const [delays, soup] = await Promise.all([
    tryRead(() => teamDelays(user, { limit: LIST_CAP })),
    tryRead(() => board(user, { limit: LIST_CAP })),
  ]);
  const result = {
    scope: isAdmin(user) ? 'whole company' : `${STAFF_TEAM_LABELS[teamOf(user)] || teamOf(user)} team`,
    delays: delays?.people
      ? {
        totals: delays.totals,
        mostLate: delays.people.slice(0, LIST_CAP).map((p) => ({
          person: p.id ? firstNameOnly(p.name) : 'Nobody (unassigned)', team: p.teamLabel || p.team, late: p.late, dueToday: p.today,
        })),
      }
      : delays,
    hotSoup: soup?.totals
      ? {
        totals: soup.totals,
        hottestHolders: (soup.hottestHolders || []).slice(0, LIST_CAP).map((h) => ({
          person: h.id === 'admins' ? 'Nobody (waiting for the admin to give it out)' : firstNameOnly(h.name), ...pickCounts(h),
        })),
        hottest: (soup.items || []).slice(0, LIST_CAP).map((i) => soupRow(i, user, refs)),
      }
      : soup,
  };
  if (isAdmin(user)) {
    const waiting = await tryRead(() => waitingBoard(user));
    result.lateOrders = waiting?.teams
      ? {
        byTeam: waiting.teams.map((t) => ({ team: STAFF_TEAM_LABELS[t.team] || t.team, waiting: t.waiting, overdue: t.overdue })),
        oldestOverdue: (waiting.rows || []).filter((r) => r.overdue).sort((a, b) => b.waitingHours - a.waitingHours).slice(0, LIST_CAP)
          .map((r) => ({
            ref: refs.add({ type: 'order', id: r.orderId, query: r.orderNumber, label: r.orderNumber }),
            order: r.orderNumber, team: STAFF_TEAM_LABELS[r.team] || r.team, step: r.stage, waitingHours: Math.round(r.waitingHours),
          })),
      }
      : waiting;
  } else {
    const tasks = await tryRead(async () => { await loadProjectAccess(user); return teamOverview(user, {}); });
    result.teamTasks = tasks?.counts
      ? {
        counts: tasks.counts,
        people: (tasks.people || []).slice(0, LIST_CAP).map((p) => ({ person: firstNameOnly(p.name), open: p.open, late: p.late })),
      }
      : tasks;
  }
  return result;
}

// ── date ranges (shared by the order and payment reports) ─────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const PERIODS = [
  'today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'last_month',
  'this_quarter', 'last_quarter', 'this_year', 'last_year',
];
/** Widest range one question may ask for: two years, so a report stays one quick aggregation. */
export const MAX_RANGE_DAYS = 731;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
const validDay = (d) => ISO_DAY.test(d) && formatIsoDateIST(istStartOfDay(d)) === d;

/** A named period → [from, to] as IST calendar days (YYYY-MM-DD, both inclusive), or [] for "any". */
export function periodRange(period, today) {
  const [y, m] = today.split('-').map(Number);
  const back = (days) => formatIsoDateIST(new Date(istStartOfDay(today).getTime() - days * DAY_MS));
  const q0 = Math.floor((m - 1) / 3) * 3 + 1; // first month of this quarter
  switch (period) {
    case 'today': return [today, today];
    case 'yesterday': return [back(1), back(1)];
    case 'last_7_days': return [back(6), today];
    case 'last_30_days': return [back(29), today];
    case 'this_month': return [`${y}-${pad(m)}-01`, today];
    case 'last_month': {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      return [`${ly}-${pad(lm)}-01`, `${ly}-${pad(lm)}-${pad(lastDay(ly, lm))}`];
    }
    case 'this_quarter': return [`${y}-${pad(q0)}-01`, today];
    case 'last_quarter': {
      const qy = q0 === 1 ? y - 1 : y;
      const qm = q0 === 1 ? 10 : q0 - 3;
      return [`${qy}-${pad(qm)}-01`, `${qy}-${pad(qm + 2)}-${pad(lastDay(qy, qm + 2))}`];
    }
    case 'this_year': return [`${y}-01-01`, today];
    case 'last_year': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    default: return [];
  }
}

/**
 * The range a report covers, from a named period and/or explicit from/to days
 * (explicit days win). Never runs past today. { from, to, days } or { error }.
 * Exported for tests.
 */
export function resolveRange({ period, from, to } = {}, today, { defaultPeriod = 'today' } = {}) {
  if (from && !validDay(from)) return { error: `"${from}" is not a date. Use YYYY-MM-DD.` };
  if (to && !validDay(to)) return { error: `"${to}" is not a date. Use YYYY-MM-DD.` };
  const named = from || to ? [] : periodRange(period || defaultPeriod, today);
  let start = from || named[0] || null;
  let end = to || named[1] || null;
  if (!start && !end) return { error: 'Say which dates you mean.' };
  if (!end || end > today) end = today;
  if (!start) start = formatIsoDateIST(new Date(istStartOfDay(end).getTime() - (MAX_RANGE_DAYS - 1) * DAY_MS));
  if (start > end) return { error: `The start date ${start} is after the end date ${end}.` };
  const days = Math.round((istStartOfDay(end).getTime() - istStartOfDay(start).getTime()) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) {
    return { tooLong: true, error: `That is ${days} days. One question can cover at most 2 years (${MAX_RANGE_DAYS} days). Ask for a shorter range, or split it into two.` };
  }
  return { from: start, to: end, days };
}

const isAccountsStaff = (u) => isActiveStaff(u) && u.staff.team === 'accounts';
/** Rupee totals are for the people who handle money: the admin and the Accounts team. */
const seesMoney = (u) => isAdmin(u) || isAccountsStaff(u);

// ── orders summary ──────────────────────────────────────────────────────────

const SOURCE_LABEL = { website: 'website', sales: 'sales team' };
const NO_ORDERS = { orders: 0, gross: 0, refunds: 0 };

/**
 * Paid orders over any range (today by default; up to 2 years), by status,
 * by source and by day (or month, past 62 days) — the admin overview's
 * meaning of "an order came in", in one aggregation. Everyone gets counts and
 * the pipeline right now; the admin and Accounts also get gross, refunds, net
 * and average order value. The money check is here, not in the prompt.
 */
async function ordersSummary(user, input, { now }) {
  const today = formatIsoDateIST(now);
  const asked = input.days
    ? { from: formatIsoDateIST(new Date(istStartOfDay(today).getTime() - (input.days - 1) * DAY_MS)), to: today }
    : input;
  const range = resolveRange(asked, today);
  if (range.error) return { ...(range.tooLong ? { tooLong: true } : { invalidDates: true }), message: range.error };
  const money = seesMoney(user);
  const bucket = range.days > 62 ? 'month' : 'day';
  const [report, pipeline] = await Promise.all([
    orderRepository.salesReport({
      from: istStartOfDay(range.from),
      to: new Date(istStartOfDay(range.to).getTime() + DAY_MS),
      money,
      bucket,
    }),
    tryRead(() => pipelineCounts(now.getTime())),
  ]);
  const t = report?.totals?.[0] || NO_ORDERS;
  const row = (r) => ({
    orders: r.orders,
    ...(money ? { grossRupees: round2(r.gross), refundsRupees: round2(r.refunds), netRupees: round2(r.gross - r.refunds) } : {}),
  });
  const bySource = Object.fromEntries((report?.bySource || []).map((r) => [SOURCE_LABEL[r._id] || r._id, row(r)]));
  const periodKey = bucket === 'month' ? 'month' : 'date';
  return {
    period: range.from === range.to
      ? `${range.from} (India time)${range.from === today ? ', today so far' : ''}`
      : `${range.from} to ${range.to} (India time, ${range.days} days)`,
    counts: 'Paid orders that came in (website and sales team), dated by when the order was placed. Unpaid checkouts are not orders.',
    orders: t.orders,
    ...(money
      ? {
        grossSalesRupees: round2(t.gross),
        refundsRupees: round2(t.refunds),
        netSalesRupees: round2(t.gross - t.refunds),
        averageOrderRupees: t.orders ? round2(t.gross / t.orders) : 0,
        moneyNote: 'Gross is what customers paid for these orders; refunds are money returned on them so far (item cancellations, returns and payment refunds).',
      }
      : { value: 'Rupee totals are for the admin and the Accounts team. Ask them for sales value.' }),
    fromWebsite: bySource.website || row(NO_ORDERS),
    fromSalesTeam: bySource['sales team'] || row(NO_ORDERS),
    byStatus: Object.fromEntries((report?.byStatus || []).map((r) => [r._id || 'unknown', row(r)])),
    ...(range.days > 1
      ? { [bucket === 'month' ? 'byMonth' : 'byDay']: (report?.byPeriod || []).map((r) => ({ [periodKey]: r._id, ...row(r) })) }
      : {}),
    pipelineNow: pipeline?.byStage
      ? { meaning: 'Orders in the team workflow right now (not delivered yet), by the step each is at.', ...pipeline }
      : pipeline,
  };
}

// ── payment requests waiting ────────────────────────────────────────────────

const APPROVALS_CAP = 10;

/** One request, as counts and names only — no bank details, payee contact or customer. */
const requestRow = (r, refs) => ({
  ref: refs.add({ type: 'payment', id: r.id, label: r.number }),
  number: r.number,
  status: r.statusLabel || r.status,
  team: r.teamLabel || r.team,
  what: scrub(r.categoryLabel, 60) || null,
  raisedBy: firstNameOnly(r.requestedBy) || null,
  amountRupees: r.rupeesPending ? null : (r.amount ?? null),
  ...(r.currency && r.currency !== BASE_CURRENCY && r.foreignAmount != null ? { foreign: `${r.currency} ${r.foreignAmount}` } : {}),
  ...(r.order?.number ? { forOrder: r.order.number } : {}),
  raisedAt: iso(r.createdAt),
});

/** One queue of the Payments page, read exactly as the page reads it (same roles, same scope). */
async function queue(user, params, refs) {
  const page = await tryRead(() => paymentRequests.list(user, { ...params, sort: 'oldest' }));
  if (page?.notAllowed || page?.notFound) return { notAllowed: true };
  const summary = page?.summary || { count: 0, total: 0, capped: false };
  return {
    count: summary.count,
    ...(summary.capped ? { atLeast: true } : {}),
    totalRupees: summary.total ?? null,
    oldestFirst: (page?.requests || []).slice(0, APPROVALS_CAP).map((r) => requestRow(r, refs)),
  };
}

/**
 * Payment and expense requests waiting for this person. Accounts: the ones
 * waiting for approval. The admin: those, plus the approved ones waiting to be
 * paid. Anyone else: their own requests that are not finished yet. The
 * Payments page's list decides the scope, so Sprocket sees no more than it.
 */
async function myApprovals(user, _input, { refs }) {
  const me = String(user?._id || '');
  if (isAdmin(user)) {
    const [toApprove, toPay] = await Promise.all([
      queue(user, { status: 'to_approve' }, refs),
      queue(user, { status: 'to_pay' }, refs),
    ]);
    return {
      scope: 'whole company',
      note: 'Amounts are in rupees. A foreign bill not yet paid has no rupee amount yet and is not in the total.',
      waitingForAccountsApproval: toApprove,
      approvedWaitingForYouToPay: toPay,
    };
  }
  if (isAccountsStaff(user)) {
    return {
      scope: 'every team (accounts approves)',
      waitingForYourApproval: await queue(user, { status: 'to_approve' }, refs),
    };
  }
  if (!isActiveStaff(user)) return { notAllowed: true, message: 'This is outside your access in the panel.' };
  return {
    scope: 'requests you raised',
    note: 'Accounts approves payment requests and the admin pays them; nothing is waiting for your approval.',
    yourOpenRequests: await queue(user, { status: 'open', by: me }, refs),
  };
}

// ── payments (any status, any period) ───────────────────────────────────────

const PAY_STATUS = Object.freeze({
  paid: { status: 'paid', label: 'paid' },
  waiting_approval: { status: 'to_approve', label: 'waiting for accounts approval' },
  waiting_payment: { status: 'to_pay', label: 'approved, waiting to be paid' },
  open: { status: 'open', label: 'not finished yet' },
  all: { status: '', label: 'any status' },
});
/**
 * Payment and expense requests in any state over any range (up to 2 years):
 * count, the biggest (or newest) few, and a split by team — one grouped
 * aggregation plus one page read. Scope is the Payments page's: accounts and
 * the admin see every team, anyone else their own team. Rupee amounts only for
 * the admin and Accounts (seesMoney); others get counts.
 */
async function paymentsSummary(user, input, { refs, now }) {
  if (!isAdmin(user) && !isActiveStaff(user)) return { notAllowed: true, message: 'This is outside your access in the panel.' };
  const statusKey = input.status || 'paid';
  const which = PAY_STATUS[statusKey];
  const today = formatIsoDateIST(now);
  const range = resolveRange(input, today, { defaultPeriod: 'this_month' });
  if (range.error) return { ...(range.tooLong ? { tooLong: true } : { invalidDates: true }), message: range.error };
  const money = seesMoney(user);
  const seesAllTeams = money;
  const base = {
    ...(which.status ? { status: which.status } : {}),
    from: range.from,
    to: range.to,
    // A paid list is dated by when the money went; anything else by when it was raised.
    dateOf: statusKey === 'paid' ? 'paid' : 'raised',
    ...(input.team && seesAllTeams ? { team: input.team } : {}),
    ...(input.search ? { q: input.search } : {}),
    sort: input.sort === 'newest' ? (which.status === 'paid' ? 'paid_recent' : 'newest') : 'amount_desc',
  };
  const [teams, page] = await Promise.all([
    tryRead(() => paymentRequests.totalsByTeam(user, base)),
    tryRead(() => paymentRequests.list(user, base)),
  ]);
  if (teams?.notAllowed || page?.notAllowed) return { notAllowed: true, message: 'This is outside your access in the panel.' };
  const rows = Array.isArray(teams) ? teams : [];
  const count = rows.reduce((n, r) => n + r.count, 0);
  const total = round2(rows.reduce((n, r) => n + r.total, 0));
  const listed = (page?.requests || []).slice(0, APPROVALS_CAP).map((r) => {
    const out = requestRow(r, refs);
    if (!money) delete out.amountRupees;
    return out;
  });
  return {
    scope: seesAllTeams ? (input.team ? `${STAFF_TEAM_LABELS[input.team] || input.team} team` : 'every team') : `your team (${STAFF_TEAM_LABELS[teamOf(user)] || teamOf(user)})`,
    status: which.label,
    period: `${range.from} to ${range.to} (India time, ${which.status === 'paid' ? 'by the date the money went' : 'by the date it was raised'})`,
    ...(input.search ? { matching: input.search } : {}),
    count,
    ...(money
      ? { totalRupees: total, note: 'Rupees. A foreign bill not yet paid has no rupee amount yet and is not in the total.' }
      : { value: 'Rupee totals are for the admin and the Accounts team. You can see each request of your team on the Payments page.' }),
    ...(seesAllTeams && !input.team
      ? {
        byTeam: rows
          .map((r) => ({ team: STAFF_TEAM_LABELS[r._id] || r._id, count: r.count, totalRupees: round2(r.total) }))
          .sort((x, y) => y.totalRupees - x.totalRupees),
      }
      : {}),
    [input.sort === 'newest' ? 'newest' : 'biggest']: listed,
  };
}

const pickCounts = (h) => Object.fromEntries(
  Object.entries(h || {}).filter(([k, v]) => typeof v === 'number' && k !== 'id'),
);

// ── definitions ─────────────────────────────────────────────────────────────

const str = (max) => ({ type: 'string', maxLength: max });

/**
 * Tool definitions, in a FIXED order — they are the start of the cached
 * prompt prefix, so they must be byte-identical on every request.
 */
export const TOOL_DEFS = Object.freeze([
  {
    name: 'my_tasks',
    description: 'The signed-in person\'s own tasks: counts, overdue tasks, tasks due today, and date requests waiting for their approval. Use for "my day", "what\'s due", "what should I do first".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'my_follow_ups',
    description: 'The signed-in person\'s late and due follow-ups (orders, parcels, tasks, projects they own) and their hot soup (work they are holding, by how hot it is). Use for "late follow-ups", "what am I holding".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'my_leads',
    description: 'Website and Meta-ad leads ranked by a fixed call-priority score (freshness, stage, buying signal, last contact). view "mine" = leads the person follows up; "unclaimed" = open leads nobody has taken. Only GTM/sales (and the admin; the marketing head sees Meta leads) have access.',
    input_schema: {
      type: 'object',
      properties: { view: { type: 'string', enum: ['mine', 'unclaimed'] } },
      additionalProperties: false,
    },
  },
  {
    name: 'find_order',
    description: 'Look up one order by the number staff see, e.g. "#5ADAB5BF", "AB-5ADAB5BF" or "5adab5bf". Returns status, items, where it is in the workflow and parcels — only if this person may open the order in the panel.',
    input_schema: {
      type: 'object', properties: { number: str(40) }, required: ['number'], additionalProperties: false,
    },
  },
  {
    name: 'search_products',
    description: 'Search the live catalogue. Returns real product names, current prices in rupees, stock and a ref to the product page. Optional vehicle_make / vehicle_model limit results to products that fit that car.',
    input_schema: {
      type: 'object',
      properties: { query: str(100), vehicle_make: str(40), vehicle_model: str(40) },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'vehicle_fitment',
    description: 'Products in the catalogue that fit a vehicle, e.g. make "Mahindra", model "Thar". Optional category narrows it ("seat covers", "lights"). The catalogue records fitment by make and model only, not by year.',
    input_schema: {
      type: 'object',
      properties: { make: str(40), model: str(40), year: { type: 'integer', minimum: 1980, maximum: 2100 }, category: str(60) },
      required: ['make'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_issues',
    description: 'For team heads (their own team) and the admin (whole company): who is most late, hot soup totals and the hottest held items, unassigned work, and for the admin the orders waiting too long at each team.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'orders_summary',
    description: 'Paid orders over ANY date range up to 2 years (India time): how many, split by status, by website vs sales team and by day (or month for long ranges), plus pipelineNow: orders in the team workflow right now at each step and how many are overdue. The admin and Accounts also get gross sales, refunds, net sales and average order value in rupees. Work out the dates from the question: "November" → from 2026-11-01 to 2026-11-30; "last quarter" → period last_quarter. Default is today. Use for "how many orders today", "sales in November", "orders this year", "orders in the pipeline".',
    input_schema: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: PERIODS, maxLength: 20 },
        from: str(10),
        to: str(10),
        days: { type: 'integer', minimum: 1, maximum: MAX_RANGE_DAYS },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'my_approvals',
    description: 'Payment and expense requests waiting for the signed-in person, oldest first (up to 10), with the count and rupee total. Accounts: requests waiting for approval. The admin: those plus approved ones waiting to be paid. Anyone else: their own requests not finished yet. Use for "any payment requests", "what is waiting for my approval".',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'payments_summary',
    description: 'Payment and expense requests in any state over ANY date range up to 2 years (India time): how many, the biggest (or newest) few and a split by team. Paid ones are dated by when the money went. The admin and Accounts see every team with rupee totals; anyone else sees counts for their own team. Use for "total paid last month", "payments made in November", "how much did marketing spend this quarter", "what is waiting to be paid". status defaults to paid, period to this_month; from/to (YYYY-MM-DD) override the period. search matches payee, category, order number, request number.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: Object.keys(PAY_STATUS), maxLength: 20 },
        period: { type: 'string', enum: PERIODS, maxLength: 20 },
        from: str(10),
        to: str(10),
        team: { type: 'string', enum: [...STAFF_TEAM_VALUES], maxLength: 20 },
        search: str(60),
        sort: { type: 'string', enum: ['biggest', 'newest'], maxLength: 10 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'team_work',
    description: 'The work lists of each team\'s panel, read as this person (the panel\'s own access rules apply; a list outside their role comes back notAllowed). list: GTM sellers → "quotations" (status open | on_hold | approval | accepted | cancelled), "sales_orders" (status unpaid | paid | on_hold), "bank_transfers" (status pending = waiting for Accounts), "roav_points" (my points for a month, YYYY-MM), "google_reviews", "customer_decisions"; Accounts → "bank_transfers", "pay_later" (money owed after dispatch), "refunds", "gst_invoices" (status missing | unsent); Procurement → "procurement" (orders to source; status overdue | due_today), "supplier_enquiries", "deliveries"; Operations → "deliveries" (parcels; status overdue | due_today), "returns" (queue: review | pickup | inspect | supplier_pickup | supplier | refund | mine | all; no queue = counts per queue); Developer → "site_errors" (status open | resolved). search narrows by order number, customer or text. Returns a count, up to 8 items and refs to open them.',
    input_schema: {
      type: 'object',
      properties: {
        list: { type: 'string', enum: [...TEAM_WORK_LISTS], maxLength: 20 },
        status: str(20),
        queue: str(20),
        month: str(7),
        search: str(60),
      },
      required: ['list'],
      additionalProperties: false,
    },
  },
  {
    name: 'my_attendance',
    description: 'The signed-in person\'s OWN attendance and leave: today (shift, clocked in or not, first in, late minutes), a month (present, absent, late days with dates, days they forgot to clock out, late marks and loss of pay from marks, overtime) and leave balances by type (in days) with their recent leave requests. month is YYYY-MM, default this month. Use for "was I late", "did I clock out yesterday", "my attendance this month", "how many leaves do I have".',
    input_schema: {
      type: 'object',
      properties: { month: str(7) },
      additionalProperties: false,
    },
  },
  {
    name: 'team_attendance',
    description: 'Attendance and leave of OTHER people, from the HR records. The server decides who is visible: HR and the admin see everyone (optional team filter), a team head their team, a manager their reports; others only their own team\'s leave calendar. view: "day" = who was present, late, not in or on leave on a date (default today); "missed_clock_out" = who did not clock out on a date (default yesterday; today also lists people still clocked in after their shift); "month_late" = who was late most in a month (YYYY-MM); "on_leave" = who is on leave from/to (default the next 7 days); "leave_requests" = leave waiting for this person\'s approval; "overtime" = overtime waiting for approval; "person" = one named person\'s month and leave balance. Dates are YYYY-MM-DD in India time. Leave reasons, salary and personal details are never returned.',
    input_schema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: [...TEAM_ATTENDANCE_VIEWS], maxLength: 20 },
        date: str(10),
        from: str(10),
        to: str(10),
        month: str(7),
        team: { type: 'string', enum: [...STAFF_TEAM_VALUES], maxLength: 20 },
        name: str(60),
      },
      required: ['view'],
      additionalProperties: false,
    },
  },
  {
    name: 'business_facts',
    description: 'The admin-kept facts sheet about the business: delivery time and charges, cash on delivery, returns and refunds, warranty, fitting service, store address and hours, payment options, GST bill. Optional topic narrows it; optional query ranks by words. Each fact has the owner team and the date it was last checked. The ONLY source for these answers — if it has nothing, say you are not sure and name the team to ask.',
    input_schema: {
      type: 'object',
      properties: { topic: { type: 'string', enum: [...FACT_TOPIC_VALUES] }, query: str(100) },
      additionalProperties: false,
    },
  },
].map((t) => ({ ...t, eager_input_streaming: true })));

/** The tools a person on a live call needs: facts, stock and fitment, one order. Fewer tools, faster answer. */
export const CALL_TOOL_NAMES = Object.freeze(['business_facts', 'search_products', 'vehicle_fitment', 'find_order']);
export const CALL_TOOL_DEFS = Object.freeze(TOOL_DEFS.filter((t) => CALL_TOOL_NAMES.includes(t.name)));

/**
 * The chat tools offered to one person. A tool whose data their role can never
 * see is left out, so the model is not tempted to call it and then explain a
 * refusal. The services still check access on every call; this only trims the
 * menu. Each variant is built once and reused, so its prompt prefix caches.
 */
const seesLeads = (u) => isAdmin(u) || teamOf(u) === 'sales' || (teamOf(u) === 'marketing' && isHead(u));
const seesTeamIssues = (u) => isAdmin(u) || isHead(u);
const toolSets = new Map();
export function toolsFor(user) {
  const key = `${seesLeads(user) ? 'L' : '-'}${seesTeamIssues(user) ? 'T' : '-'}`;
  if (!toolSets.has(key)) {
    toolSets.set(key, Object.freeze(TOOL_DEFS.filter((t) => (t.name !== 'my_leads' || key[0] === 'L')
      && (t.name !== 'team_issues' || key[1] === 'T'))));
  }
  return toolSets.get(key);
}

const RUNNERS = {
  my_tasks: myTasks,
  my_follow_ups: myFollowUps,
  my_leads: myLeads,
  find_order: findOrder,
  search_products: searchProducts,
  vehicle_fitment: vehicleFitment,
  team_issues: teamIssues,
  orders_summary: ordersSummary,
  payments_summary: paymentsSummary,
  my_approvals: myApprovals,
  business_facts: lookupFacts,
  ...hrRunners,
  team_work: teamWork,
};

/**
 * Checks a tool input against its schema (eager input streaming means the API
 * did not). Returns the cleaned input, or null when it does not fit.
 */
export function validateInput(name, input) {
  const def = TOOL_DEFS.find((t) => t.name === name);
  if (!def || !input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { properties = {}, required = [] } = def.input_schema;
  const out = {};
  for (const key of Object.keys(input)) if (!(key in properties)) return null;
  for (const key of required) if (input[key] === undefined || input[key] === '') return null;
  for (const [key, spec] of Object.entries(properties)) {
    const v = input[key];
    if (v === undefined) continue;
    if (spec.type === 'string') {
      if (typeof v !== 'string' || v.length > spec.maxLength) return null;
      if (spec.enum && !spec.enum.includes(v)) return null;
      out[key] = v.trim();
    } else if (spec.type === 'integer') {
      if (!Number.isInteger(v) || v < spec.minimum || v > spec.maximum) return null;
      out[key] = v;
    }
  }
  return out;
}

/**
 * Runs one tool as `user`. Unknown tool or bad input → an error result the
 * model can correct; never throws for those.
 */
export async function runTool(name, input, { user, refs, now = new Date() }) {
  const run = RUNNERS[name];
  if (!run) return { content: JSON.stringify({ error: 'unknown tool' }), isError: true };
  const clean = validateInput(name, input);
  if (!clean) return { content: JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null) }), isError: true };
  const result = await run(user, clean, { refs, now });
  return { content: JSON.stringify(result) };
}

/** For the daily briefing: the same reads, no model involved. */
export const briefingReads = { myTasks, myFollowUps, myLeads, teamIssues };
