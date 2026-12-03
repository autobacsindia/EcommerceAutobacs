/**
 * Every Roav Points ledger entry, for everyone (admin and Accounts, read-only):
 * who earned it, the points, the order (or Google review) it came from, when,
 * and whether it was earned or reversed. Filters: person, date range, status.
 *
 * The list is keyset-paginated on (eventAt desc, _id desc) and bounded; the
 * totals are ONE aggregate over exactly the same filter, so they are the sum of
 * every entry the list can page through — never just the page on screen.
 *
 * Points are integer centi-points in the ledger (100 = 1 point); sums stay in
 * integers until the response.
 */
import mongoose from 'mongoose';
import * as repo from '../../repositories/incentiveRepository.js';
import AppError from '../../utils/AppError.js';
import { monthOf } from './months.js';

const PAGE = 50;
const MAX_PAGE = 100;
const MAX_RANGE_DAYS = 370;
const MAX_PEOPLE = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const EARNER_RE = /^[ur]:[a-f0-9]{24}$/i;

export const ENTRY_STATUSES = Object.freeze({ earned: 'earn', reversed: 'reverse' });

/** 00:00 IST of a 'YYYY-MM-DD' day, as a UTC instant. */
const istDay = (d) => new Date(`${d}T00:00:00+05:30`);
/** Today in IST as 'YYYY-MM-DD'. */
const todayIST = (now) => new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

const bad = (msg) => new AppError(msg, 400, { expose: true });

/**
 * Query string → validated filter. Defaults to this IST month so far.
 * `to` is inclusive (the whole day).
 */
export function parseEntryFilters(q = {}, now = new Date()) {
  const from = q.from ? String(q.from) : `${monthOf(now)}-01`;
  const to = q.to ? String(q.to) : todayIST(now);
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) throw bad('Dates must look like 2026-11-30');
  const start = istDay(from);
  const end = new Date(istDay(to).getTime() + DAY_MS);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw bad('Invalid date');
  if (end <= start) throw bad('The "from" date must be on or before the "to" date');
  if (end - start > MAX_RANGE_DAYS * DAY_MS) throw bad(`Pick a range of ${MAX_RANGE_DAYS} days or less`);

  let person = null;
  if (q.person) {
    if (!EARNER_RE.test(String(q.person))) throw bad('Invalid person');
    person = String(q.person);
  }
  let type = null;
  if (q.status) {
    type = ENTRY_STATUSES[String(q.status)];
    if (!type) throw bad('Status must be earned or reversed');
  }
  return { from, to, start, end, person, type };
}

/** The Mongo match for a filter. `withPerson=false` drops person + status (the people picker). */
function matchOf(f, { withPerson = true } = {}) {
  const m = { eventAt: { $gte: f.start, $lt: f.end } };
  if (withPerson && f.person) m.earnerKey = f.person;
  if (withPerson && f.type) m.type = f.type;
  return m;
}

/** Cursor = `<eventAt ms>_<_id>` of the last entry on the previous page. */
function parseCursor(cursor) {
  const m = /^(\d{1,15})_([a-f0-9]{24})$/i.exec(String(cursor));
  if (!m) throw new AppError('Invalid cursor', 400);
  return { at: new Date(Number(m[1])), id: new mongoose.Types.ObjectId(m[2]) };
}
const cursorOf = (r) => `${new Date(r.eventAt).getTime()}_${r._id}`;

const ENTRY_FIELDS = 'type month earnerKey earnerName order orderNumber component centi reason eventAt '
  + 'inputs.valueExGst inputs.discountPercent inputs.discountKeep inputs.specialSourcing inputs.isB2B '
  + 'inputs.label inputs.quantity inputs.landedLate inputs.earnMonth inputs.customerName inputs.stars';

/** One page of entries, newest first. */
export async function listEntries(filters, { cursor = null, limit = PAGE } = {}) {
  const size = Math.min(Math.max(Number(limit) || PAGE, 1), MAX_PAGE);
  const q = matchOf(filters);
  if (cursor) {
    const c = parseCursor(cursor);
    q.$or = [{ eventAt: { $lt: c.at } }, { eventAt: c.at, _id: { $lt: c.id } }];
  }
  const rows = await repo.ledgerKeysetPage(q, ENTRY_FIELDS, size + 1);
  const more = rows.length > size;
  const page = more ? rows.slice(0, size) : rows;

  // The month each entry is paid in, and whether that month is closed (≤ 1–2 docs a page).
  const months = [...new Set(page.map((r) => r.month))];
  const docs = months.length ? await repo.monthStatuses(months) : [];
  const statusOf = new Map(docs.map((d) => [d.month, d.status]));

  return {
    entries: page.map(({ centi, earnerKey, earnerName, order, ...r }) => ({
      ...r,
      order: order ? String(order) : null,
      person: { earnerKey, name: earnerName || '' },
      points: centi / 100,
      status: r.type === 'earn' ? 'earned' : 'reversed',
      monthStatus: statusOf.get(r.month) || 'open',
    })),
    nextCursor: more ? cursorOf(page[page.length - 1]) : null,
  };
}

/**
 * Totals over the WHOLE filter (all pages), plus the people who have entries
 * in the date range (for the person picker).
 *
 * Order value counts each order once per filter: an order's earn rows all carry
 * the same order-level `inputs.valueExGst` snapshot, so it is the max, not the sum.
 */
export async function entriesTotals(filters) {
  const isEarn = { $eq: ['$type', 'earn'] };
  const [people, [agg]] = await Promise.all([
    repo.ledgerAggregate([
      { $match: matchOf(filters, { withPerson: false }) },
      { $group: { _id: '$earnerKey', name: { $max: '$earnerName' } } },
      { $sort: { name: 1, _id: 1 } },
      { $limit: MAX_PEOPLE },
    ]),
    repo.ledgerAggregate([
      { $match: matchOf(filters) },
      {
        // One row per (person, order); a Google review row has order null.
        $group: {
          _id: { e: '$earnerKey', o: '$order' },
          name: { $max: '$earnerName' },
          centi: { $sum: '$centi' },
          earnedCenti: { $sum: { $cond: [isEarn, '$centi', 0] } },
          reversedCenti: { $sum: { $cond: [isEarn, 0, '$centi'] } },
          entries: { $sum: 1 },
          earned: { $sum: { $cond: [isEarn, 1, 0] } },
          value: { $max: { $cond: [isEarn, '$inputs.valueExGst', null] } },
        },
      },
      {
        $facet: {
          byPerson: [
            {
              $group: {
                _id: '$_id.e',
                name: { $max: '$name' },
                centi: { $sum: '$centi' },
                earnedCenti: { $sum: '$earnedCenti' },
                reversedCenti: { $sum: '$reversedCenti' },
                entries: { $sum: '$entries' },
                orders: { $sum: { $cond: [{ $and: [{ $ne: ['$_id.o', null] }, { $gt: ['$earned', 0] }] }, 1, 0] } },
              },
            },
            { $sort: { centi: -1, _id: 1 } },
            { $limit: MAX_PEOPLE },
          ],
          // Orders across everyone, each counted once (a split order has one row per earner).
          orders: [
            { $match: { '_id.o': { $ne: null }, earned: { $gt: 0 } } },
            { $group: { _id: '$_id.o', value: { $max: '$value' } } },
            { $group: { _id: null, n: { $sum: 1 }, valuePaise: { $sum: { $round: [{ $multiply: [{ $ifNull: ['$value', 0] }, 100] }, 0] } } } },
          ],
          all: [
            {
              $group: {
                _id: null, centi: { $sum: '$centi' }, earnedCenti: { $sum: '$earnedCenti' },
                reversedCenti: { $sum: '$reversedCenti' }, entries: { $sum: '$entries' },
              },
            },
          ],
        },
      },
    ]),
  ]);
  const all = agg?.all?.[0] || { centi: 0, earnedCenti: 0, reversedCenti: 0, entries: 0 };
  const orders = agg?.orders?.[0] || { n: 0, valuePaise: 0 };
  return {
    from: filters.from,
    to: filters.to,
    totals: {
      entries: all.entries,
      points: all.centi / 100,
      earnedPoints: all.earnedCenti / 100,
      reversedPoints: all.reversedCenti / 100,
      orders: orders.n,
      orderValue: orders.valuePaise / 100,
    },
    byPerson: (agg?.byPerson || []).map((p) => ({
      earnerKey: p._id, name: p.name || '', points: p.centi / 100, earnedPoints: p.earnedCenti / 100,
      reversedPoints: p.reversedCenti / 100, entries: p.entries, orders: p.orders,
    })),
    people: people.map((p) => ({ earnerKey: p._id, name: p.name || '' })),
  };
}
