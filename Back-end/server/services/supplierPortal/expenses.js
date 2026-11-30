/**
 * The supplier's PRIVATE expenses ledger + monthly report (Autobacs Partner app).
 *
 * Their own bookkeeping: what they spent on rent, salaries, transport… Only the
 * supplier reads or writes it — no staff route exists. It is never mixed with
 * what Autobacs owes them (payments.js, read-only, from PaymentRequest).
 *
 *   list    newest day first, keyset (day, _id); optional month + category
 *   create  idempotent by the app's `key` (a retried save adds ONE line)
 *   update  any field; delete removes the line (it is their own private note)
 *   report  totals per month and per category for up to 12 months, server-summed
 */
import repo from '../../repositories/supplierExpenseRepository.js';
import {
  EXPENSES_PAGE_MAX, EXPENSE_CATEGORIES, EXPENSE_METHODS, EXPENSE_REPORT_MAX_MONTHS, MAX_EXPENSE_PAISE,
} from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { int, onlyKeys, oneOf, str } from './validate.js';

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const FIELDS = ['day', 'category', 'amountPaise', 'method', 'paidTo', 'note'];

/** Today in India as YYYY-MM-DD (the server may run in UTC). */
export function todayIst(now = new Date()) {
  return new Date(now.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function day(value, now) {
  const m = typeof value === 'string' ? DAY_RE.exec(value) : null;
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  // Round-trip catches 2026-02-30; the year floor stops typos like 0202.
  if (!d || d.toISOString().slice(0, 10) !== value || +m[1] < 2000) throw fail(400, 'INVALID_FIELD', 'Date must be a real day (YYYY-MM-DD).', { field: 'day' });
  if (value > todayIst(now)) throw fail(400, 'INVALID_FIELD', 'Date cannot be in the future.', { field: 'day' });
  return value;
}

/** "2026-11" → { from: "2026-11-01", to: "2026-12-01" } (string range over `day`). */
export function monthRange(month) {
  const m = typeof month === 'string' ? MONTH_RE.exec(month) : null;
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 2000) throw fail(400, 'INVALID_FIELD', 'Month must be YYYY-MM.', { field: 'month' });
  return { from: `${month}-01`, to: addMonths(month, 1) + '-01' };
}

function addMonths(month, n) {
  const [y, mo] = month.split('-').map(Number);
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

function clean(body, { partial, now }) {
  onlyKeys(body, partial ? FIELDS : [...FIELDS, 'key']);
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('day')) out.day = day(body.day, now);
  if (!partial || has('category')) out.category = oneOf(body.category, 'Category', EXPENSE_CATEGORIES);
  if (!partial || has('amountPaise')) out.amountPaise = int(body.amountPaise, 'Amount', { min: 1, max: MAX_EXPENSE_PAISE });
  if (has('method')) out.method = oneOf(body.method, 'Paid by', EXPENSE_METHODS);
  if (has('paidTo')) out.paidTo = str(body.paidTo, 'Paid to', { max: 80 });
  if (has('note')) out.note = str(body.note, 'Note', { max: 200 });
  if (partial && !Object.keys(out).length) throw fail(400, 'BAD_BODY', 'Nothing to change.');
  return out;
}

export function toExpenseView(e) {
  return {
    id: String(e._id),
    day: e.day,
    category: e.category,
    amountPaise: e.amountPaise,
    method: e.method || 'cash',
    paidTo: e.paidTo || '',
    note: e.note || '',
    createdAt: e.createdAt ? new Date(e.createdAt).toISOString() : null,
  };
}

export async function create(ownerId, body = {}, now = new Date()) {
  const doc = clean(body, { partial: false, now });
  let key = null;
  if (body.key !== undefined) {
    if (typeof body.key !== 'string' || !KEY_RE.test(body.key)) throw fail(400, 'INVALID_FIELD', 'key must be 8 to 64 letters, digits, - or _.', { field: 'key' });
    key = body.key;
    const earlier = await repo.findByKey(ownerId, key);
    if (earlier) return { expense: toExpenseView(earlier), replayed: true };
  }
  try {
    const made = await repo.create({ ...doc, supplierAccount: ownerId, ...(key ? { key } : {}) });
    return { expense: toExpenseView(made), replayed: false };
  } catch (err) {
    // Two copies of the same save raced: the unique key kept one — answer with it.
    if (err?.code === 11000 && key) {
      const earlier = await repo.findByKey(ownerId, key);
      if (earlier) return { expense: toExpenseView(earlier), replayed: true };
    }
    throw err;
  }
}

export async function update(ownerId, id, body = {}, now = new Date()) {
  if (!isId(id)) throw notFound();
  const set = clean(body, { partial: true, now });
  const row = await repo.updateOwned(ownerId, id, set);
  if (!row) throw notFound();
  return { expense: toExpenseView(row) };
}

export async function remove(ownerId, id) {
  if (!isId(id)) throw notFound();
  const { deletedCount } = await repo.deleteOwned(ownerId, id);
  if (!deletedCount) throw notFound();
  return { deleted: true };
}

const encode = (row) => Buffer.from(JSON.stringify({ d: row.day, i: String(row._id) })).toString('base64url');
function decode(cursor) {
  if (!cursor) return null;
  try {
    const { d, i } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    if (!DAY_RE.test(String(d)) || !isId(i)) throw new Error('bad');
    return { day: d, id: i };
  } catch {
    throw fail(400, 'BAD_CURSOR', 'That page link is not valid. Reload the list.');
  }
}

export async function list(ownerId, { month, category, cursor, limit } = {}) {
  let size = 30;
  if (limit !== undefined && limit !== '') {
    size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > EXPENSES_PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${EXPENSES_PAGE_MAX}.`, { field: 'limit' });
  }
  const range = month ? monthRange(month) : null;
  const cat = category ? oneOf(category, 'Category', EXPENSE_CATEGORIES) : null;
  const rows = await repo.page(ownerId, { fromDay: range?.from, toDay: range?.to, category: cat, after: decode(cursor), limit: size + 1 });
  const page = rows.slice(0, size);
  return { items: page.map(toExpenseView), nextCursor: rows.length > size ? encode(page[page.length - 1]) : null };
}

/**
 * Totals for the `months` months ending with `to` (default: this month), oldest
 * first, every month present (0 when nothing was spent), plus per-category totals
 * for the whole span. All sums are the server's.
 */
export async function report(ownerId, { to, months } = {}, now = new Date()) {
  const last = to ? (monthRange(to), to) : todayIst(now).slice(0, 7);
  let span = 6;
  if (months !== undefined && months !== '') {
    span = Number(months);
    if (!Number.isInteger(span) || span < 1 || span > EXPENSE_REPORT_MAX_MONTHS) {
      throw fail(400, 'INVALID_FIELD', `months must be 1 to ${EXPENSE_REPORT_MAX_MONTHS}.`, { field: 'months' });
    }
  }
  const first = addMonths(last, -(span - 1));
  const rows = await repo.totals(ownerId, `${first}-01`, `${addMonths(last, 1)}-01`);
  const monthsOut = Array.from({ length: span }, (_, i) => addMonths(first, i)).map((month) => {
    const mine = rows.filter((r) => r._id.month === month);
    return {
      month,
      totalPaise: mine.reduce((n, r) => n + r.totalPaise, 0),
      count: mine.reduce((n, r) => n + r.count, 0),
      byCategory: EXPENSE_CATEGORIES.map((c) => ({ category: c, totalPaise: mine.find((r) => r._id.category === c)?.totalPaise || 0 }))
        .filter((c) => c.totalPaise > 0),
    };
  });
  const byCategory = EXPENSE_CATEGORIES
    .map((c) => ({ category: c, totalPaise: rows.filter((r) => r._id.category === c).reduce((n, r) => n + r.totalPaise, 0) }))
    .filter((c) => c.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise);
  return { from: first, to: last, months: monthsOut, byCategory, totalPaise: monthsOut.reduce((n, m) => n + m.totalPaise, 0) };
}
