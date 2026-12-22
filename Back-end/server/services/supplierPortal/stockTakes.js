/**
 * Stock takes with a variance report (Autobacs Partner app, 2026-12-22).
 *
 *   start    one open take per godown; starting again returns the open one
 *   count    POST /listings/:id/stock { type: 'count', take, … } (stock.js): the
 *            stock is corrected at once, and the move is tagged with the take
 *   report   per product: expected, counted, difference, and its value at cost
 *   finish   closes it (safe to repeat) and fixes the "not counted" list
 *
 * expected = counted − difference, where difference = Σ delta of the take's counts.
 * So a sale recorded between two counts of the same product is never shown as missing.
 */
import takeRepo from '../../repositories/supplierStockTakeRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import accounts from '../../repositories/supplierAccountRepository.js';
import { STOCK_REPORT_MAX_ROWS, STOCK_TAKES_PAGE_MAX, STOCK_TAKE_NOT_COUNTED_MAX } from '../../config/supplierPortal.js';
import { fail, notFound } from './errors.js';
import { onlyKeys } from './validate.js';
import { godownName, resolveGodown } from './godowns.js';
import { MAIN, qtyAt } from './godownStock.js';

const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const date = (d) => (d ? new Date(d).toISOString() : null);
const NO_TOTALS = Object.freeze({ products: 0, counted: 0, found: 0, missing: 0, foundPaise: 0, missingPaise: 0 });
const totalsView = (t) => Object.fromEntries(Object.keys(NO_TOTALS).map((k) => [k, t?.[k] || 0]));

function takeView(t, acct) {
  return {
    id: String(t._id),
    status: t.status,
    godownId: t.godown ? String(t.godown) : MAIN,
    godownName: godownName(acct, t.godown),
    counts: t.counts || 0,
    startedAt: date(t.createdAt),
    finishedAt: date(t.finishedAt),
    totals: t.status === 'finished' ? totalsView(t.totals) : null,
  };
}

async function account(ownerId) {
  const a = await accounts.findById(ownerId);
  if (!a) throw notFound();
  return a;
}

/** POST /partner/stock-takes { godown? } */
export async function start(ownerId, body) {
  onlyKeys(body, ['godown']);
  const acct = await account(ownerId);
  const godown = resolveGodown(acct, body.godown, { label: 'godown' });
  const { take, created } = await takeRepo.openOrCreate(ownerId, godown);
  return { take: takeView(take, acct), created };
}

/** GET /partner/stock-takes — newest first, keyset on _id. */
export async function list(ownerId, { cursor, limit } = {}) {
  const size = limit === undefined || limit === '' ? 20 : Number(limit);
  if (!Number.isInteger(size) || size < 1 || size > STOCK_TAKES_PAGE_MAX) throw fail(400, 'INVALID_FIELD', `limit must be 1 to ${STOCK_TAKES_PAGE_MAX}.`, { field: 'limit' });
  if (cursor && !isId(cursor)) throw fail(400, 'BAD_CURSOR', 'That page link is not valid. Reload the list.');
  const [acct, rows] = await Promise.all([account(ownerId), takeRepo.page(ownerId, cursor || null, size + 1)]);
  const page = rows.slice(0, size);
  return { items: page.map((t) => takeView(t, acct)), nextCursor: rows.length > size ? String(page[page.length - 1]._id) : null };
}

const rowKey = (listing, variantId) => `${listing}:${variantId || ''}`;

/** What holds stock at this godown and has no count in the take. */
export function notCountedRows(listings, godown, countedKeys) {
  const out = [];
  for (const l of listings) {
    const variants = l.variants || [];
    for (const v of variants.length ? variants : [null]) {
      const qty = qtyAt(l, v?._id ?? null, godown);
      if (qty > 0 && !countedKeys.has(rowKey(l._id, v?._id))) out.push({ listing: l._id, title: l.title, variantName: v?.name || '', qty });
    }
  }
  return out;
}

async function notCountedNow(ownerId, take, session = null) {
  const [listings, keys] = [
    await listingRepo.stockRows(ownerId, STOCK_REPORT_MAX_ROWS, session),
    await takeRepo.countedKeys(ownerId, take._id, session),
  ];
  return notCountedRows(listings, take.godown, new Set(keys.map((k) => rowKey(k._id.listing, k._id.variantId))));
}

/** GET /partner/stock-takes/:id — the variance report, biggest difference first. */
export async function report(ownerId, takeId) {
  if (!isId(takeId)) throw notFound();
  const [acct, take] = await Promise.all([account(ownerId), takeRepo.find(ownerId, takeId)]);
  if (!take) throw notFound();
  const { rows, totals } = await takeRepo.variance(ownerId, take._id, STOCK_REPORT_MAX_ROWS + 1);
  const open = take.status === 'open';
  const left = open ? await notCountedNow(ownerId, take) : take.notCounted || [];
  return {
    take: takeView(take, acct),
    totals: totalsView(totals),
    rows: rows.slice(0, STOCK_REPORT_MAX_ROWS).map((r) => ({
      listingId: String(r._id.listing),
      variantId: r._id.variantId ? String(r._id.variantId) : null,
      title: r.title || '',
      variantName: r.variantName || '',
      expected: r.counted - r.diff,
      counted: r.counted,
      diff: r.diff,
      diffPaise: r.diffPaise || 0,
      countedAt: date(r.at),
    })),
    more: rows.length > STOCK_REPORT_MAX_ROWS,
    notCounted: left.slice(0, STOCK_TAKE_NOT_COUNTED_MAX).map((r) => ({ listingId: String(r.listing), title: r.title, variantName: r.variantName, qty: r.qty })),
    notCountedTotal: open ? left.length : take.notCountedTotal || 0,
  };
}

/** POST /partner/stock-takes/:id/finish — a repeat returns the finished take unchanged. */
export async function finish(ownerId, takeId) {
  if (!isId(takeId)) throw notFound();
  const acct = await account(ownerId);
  const take = await takeRepo.finish(ownerId, takeId, async (open, session) => {
    const { totals } = await takeRepo.variance(ownerId, open._id, 1, session);
    const left = await notCountedNow(ownerId, open, session);
    return { totals: totalsView(totals), notCounted: left.slice(0, STOCK_TAKE_NOT_COUNTED_MAX), notCountedTotal: left.length };
  });
  if (!take) throw notFound();
  return { take: takeView(take, acct) };
}
