/**
 * GET /staff/calendar: one month (at most six weeks) from every record that has a date.
 *
 *   events        models/CalendarEvent.js                       scope: access.js
 *   lead / meta   the "next follow-up" on the two lead sheets   own; GTM head and admin: everyone's
 *   due           orders shipped before payment, still unpaid   own sales; GTM head and admin: everyone's
 *   task          the viewer's own open tasks, on their due day
 *
 * Read only. A lead, a due or a task is changed where it lives, by its own service, so
 * there is no second copy to keep in step. Phone numbers are never in the month view:
 * they come from the lead itself (item.js), which decides who may see them.
 *
 * A source that fails is named in `missing` and the rest still shows: a slow lead
 * sheet must not hide today's meetings.
 */
import mongoose from 'mongoose';
import calendarRepo from '../../repositories/calendarEventRepository.js';
import metaLeadRepository from '../../repositories/metaLeadRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import salesRepRepository from '../../repositories/salesRepRepository.js';
import orderRepository from '../../repositories/orderRepository.js';
import staffTaskRepository from '../../repositories/staffTaskRepository.js';
import { orderNumber } from '../invoiceService.js';
import { payLaterDueFilter } from '../../config/payLater.js';
import { FOLLOW_UP_STATUSES } from '../../config/leadConstants.js';
import { SOURCE_CAP } from '../../config/salesCalendar.js';
import { istEndOfDay, istStartOfDay } from '../../utils/datetime.js';
import { assertCalendar, fail, idOf, mayAssign, scopeQuery, seesTeamRecords } from './access.js';
import { salesTeam, salesTeamEver } from './people.js';
import { shapeEvent } from './events.js';
import { addDays, readRange, timeIST, todayIST } from './when.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const PEOPLE_MAX = 60;

function readPeopleFilter(actor, raw) {
  if (raw == null || raw === '' || !mayAssign(actor)) return null;
  const ids = [...new Set(String(raw).split(',').filter(Boolean))];
  if (ids.length > PEOPLE_MAX || !ids.every((x) => /^[a-f\d]{24}$/i.test(x))) throw fail('Pick people from the list.');
  return ids;
}

/** Whose records to read: null = everyone's. */
const ownersFor = (actor, people) => (seesTeamRecords(actor) ? people : [idOf(actor._id)]);
const stamp = (at) => ({ day: todayIST(new Date(at)), time: timeIST(at) });
/** Nobody has recorded how a call went yet: it is a new lead to ring, not a follow-up. */
const leadCategory = (status) => (status ? 'follow_up' : 'lead');

async function metaItems(actor, span, owners, now) {
  const rows = await metaLeadRepository.calendarRange(span.start, span.end, owners?.map(oid) ?? null, SOURCE_CAP + 1);
  return rows.map((d) => ({
    key: `meta:${idOf(d._id)}`, kind: 'meta', id: idOf(d._id),
    title: [d.name || 'Customer', d.product].filter(Boolean).join(' · '),
    category: leadCategory(d.followUpStatus), colour: null, ...stamp(d.nextFollowUpAt), endTime: null,
    done: false, late: new Date(d.nextFollowUpAt) < now, wholeTeam: false,
    people: [{ id: idOf(d.followingUpBy), name: d.followingUpName || 'Someone', left: false }],
    lastStatus: FOLLOW_UP_STATUSES[d.followUpStatus] || null,
  }));
}

async function leadItems(actor, span, owners, now) {
  let repIds = null;
  if (owners) {
    repIds = (await salesRepRepository.findByUsers(owners.map(oid))).map((r) => r._id);
    if (!repIds.length) return [];
  }
  const rows = await leadRepository.calendarRange(span.start, span.end, repIds, SOURCE_CAP + 1);
  return rows.map((l) => ({
    key: `lead:${idOf(l._id)}`, kind: 'lead', id: idOf(l._id),
    title: l.name || 'Customer',
    category: leadCategory(l.followUpStatus), colour: null, ...stamp(l.nextFollowUpAt), endTime: null,
    done: false, late: new Date(l.nextFollowUpAt) < now, wholeTeam: false,
    people: [{ id: l.assignedRep?.user ? idOf(l.assignedRep.user) : '', name: l.assignedRep?.name || 'Someone', left: false }],
    lastStatus: FOLLOW_UP_STATUSES[l.followUpStatus] || null,
  }));
}

async function dueItems(actor, span, owners, now) {
  const rows = await orderRepository.model.find({
    ...payLaterDueFilter(),
    'payLater.dueAt': { $gte: span.start, $lte: span.end },
    ...(owners ? { salesUser: { $in: owners.map(oid) } } : {}),
  }).select('orderNumber wpId totalAmount cancellations payLater.dueAt user salesUser shippingAddress.fullName')
    .populate({ path: 'user', select: 'name' }).populate({ path: 'salesUser', select: 'name' })
    .sort({ 'payLater.dueAt': 1, _id: 1 }).limit(SOURCE_CAP + 1).lean();
  return rows.map((o) => {
    const customer = o.user?.name || o.shippingAddress?.fullName || 'Customer';
    return {
      key: `due:${idOf(o._id)}`, kind: 'due', id: idOf(o._id),
      title: `Balance due: ${customer}`,
      category: 'due', colour: null, day: todayIST(new Date(o.payLater.dueAt)), time: null, endTime: null,
      done: false, late: new Date(o.payLater.dueAt) < now, wholeTeam: false,
      people: o.salesUser ? [{ id: idOf(o.salesUser._id), name: o.salesUser.name || 'Someone', left: false }] : [],
      order: {
        number: orderNumber(o),
        // Part of it was cancelled: what is owed is not the order total, so no figure is shown.
        amount: (o.cancellations || []).length ? null : o.totalAmount,
      },
    };
  });
}

/** The viewer's own open tasks; the company calendar shows these to every team. */
export async function taskItems(actor, range, now) {
  const today = todayIST(now);
  const clock = timeIST(now);
  const rows = await staffTaskRepository.page(
    { bucket: 'open', 'assignees.user': actor._id },
    { limit: SOURCE_CAP + 1, range: { $gte: range.from, $lt: addDays(range.to, 1) } },
  );
  return rows.map((t) => ({
    key: `task:${idOf(t._id)}`, kind: 'task', id: idOf(t._id),
    title: t.title, code: `T-${t.number}`, category: 'task', colour: null,
    day: t.dueOn, time: t.dueTime || null, endTime: null,
    done: false, late: t.dueOn < today || (t.dueOn === today && !!t.dueTime && t.dueTime < clock), wholeTeam: false,
    people: [{ id: idOf(actor._id), name: actor.name || '', left: false }],
  }));
}

export const byWhen = (a, b) => a.day.localeCompare(b.day) || (a.time || '').localeCompare(b.time || '') || a.key.localeCompare(b.key);

export async function calendarFeed(actor, params = {}) {
  const role = assertCalendar(actor);
  const range = readRange(params.from, params.to);
  const people = readPeopleFilter(actor, params.people);
  const now = new Date();
  const span = { start: istStartOfDay(range.from), end: istEndOfDay(range.to) };
  const [members, gtm] = await Promise.all([salesTeam(), salesTeamEver()]);
  const active = new Set(members.map((p) => p.id));
  const owners = ownersFor(actor, people);

  const sources = {
    events: async () => (await calendarRepo.inRange(range.from, range.to, scopeQuery(actor, [...gtm].map(oid), people?.map(oid) ?? null), SOURCE_CAP + 1))
      .map((e) => shapeEvent(e, actor, { gtm, active, now })),
    // Marketing sees the team's meetings and activities here, not its customers or money.
    ...(role === 'marketing' ? {} : {
      meta: () => metaItems(actor, span, owners, now),
      leads: () => leadItems(actor, span, owners, now),
      dues: () => dueItems(actor, span, owners, now),
    }),
    tasks: () => taskItems(actor, range, now),
  };
  const names = Object.keys(sources);
  const results = await Promise.allSettled(names.map((n) => sources[n]()));
  const missing = [];
  const capped = [];
  const items = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.error(`[Calendar] reading ${names[i]} failed:`, r.reason?.message);
      missing.push(names[i]);
      return;
    }
    if (r.value.length > SOURCE_CAP) capped.push(names[i]);
    items.push(...r.value.slice(0, SOURCE_CAP));
  });
  if (missing.length === names.length) throw fail('Could not load the calendar. Try again.', 503);
  for (const it of items) for (const p of it.people) if (p.id && gtm.has(p.id) && !active.has(p.id)) p.left = true;
  return {
    ...range, today: todayIST(now), items: items.sort(byWhen), missing, capped,
    you: { id: idOf(actor._id), name: actor.name || '', role, canAssign: mayAssign(actor) },
    people: mayAssign(actor) ? withLeavers(members, items) : [],
  };
}

/** The team, then anyone who has left but still has something on these days. */
function withLeavers(members, items) {
  const out = new Map(members.map((p) => [p.id, { ...p, left: false }]));
  for (const it of items) for (const p of it.people) if (p.id && p.left && !out.has(p.id)) out.set(p.id, { id: p.id, name: p.name, left: true });
  return [...out.values()];
}
