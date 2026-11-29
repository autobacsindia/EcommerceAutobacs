/**
 * Supplier stock — procurement's READ-ONLY view of what suppliers say they hold.
 *
 *   list    every supplier's tracked products (or one supplier's), newest change
 *           first, filterable by low / out / ok. Keyset paged.
 *   moves   one product's stock history (received / sold / count), newest first.
 *
 * These quantities live ONLY on the supplier's records (SupplierListing.qty,
 * SupplierStockMove). Nothing here writes Product.stock: the storefront stays on
 * the manual in / low / out the admin sets (owner, 2026-11-29: "ask me before
 * making supplier quantity drive storefront availability automatically").
 */
import listingsRepo from '../../repositories/supplierListingRepository.js';
import stockRepo from '../../repositories/supplierStockRepository.js';
import repo from '../../repositories/supplierPartnerAdminRepository.js';
import { stockOf, toSupplierStockMoveView } from '../../utils/supplierPortalView.js';
import { PAGE_SIZE, fail, guard, idOf, iso, requireId } from './shared.js';

export const STOCK_STATES = Object.freeze(['low', 'out', 'ok']);
export const RECENT_MOVES = 10;

const encode = (at, id) => Buffer.from(JSON.stringify({ t: new Date(at).toISOString(), i: String(id) })).toString('base64url');
function decode(cursor, field) {
  if (!cursor) return null;
  try {
    const { t, i } = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    const at = new Date(t);
    if (Number.isNaN(at.getTime()) || !/^[a-f0-9]{24}$/i.test(String(i))) throw new Error('bad');
    return { [field]: at, id: i };
  } catch {
    throw fail('That page link is not valid. Reload the list.', 400, 'BAD_CURSOR');
  }
}

function stockRow(l, companyName) {
  return {
    id: idOf(l._id),
    companyName,
    supplierAccountId: idOf(l.supplierAccount),
    status: l.status,
    title: l.title,
    brand: l.brand || '',
    sku: l.sku || '',
    partNumber: l.partNumber || '',
    costPaise: l.costPaise,
    variants: (l.variants || []).map((v) => ({ name: v.name, sku: v.sku || '', qty: v.qty || 0 })),
    stock: stockOf(l),
    productId: idOf(l.productId),
    updatedAt: iso(l.updatedAt),
  };
}

export async function list(actor, params = {}) {
  guard(actor);
  const accountId = params.account ? requireId(params.account, 'supplier') : null;
  const stock = STOCK_STATES.includes(params.stock) ? params.stock : null;
  const rows = await listingsRepo.trackedStockPage({ accountId, stock, after: decode(params.after, 'updatedAt'), limit: PAGE_SIZE + 1 });
  const page = rows.slice(0, PAGE_SIZE);
  // One read for the page's company names (no N+1).
  const ids = [...new Set(page.map((l) => String(l.supplierAccount)))];
  const accounts = ids.length ? await repo.findAccountsByIds(ids) : [];
  const names = new Map(accounts.map((a) => [String(a._id), a.companyName]));
  const last = page[page.length - 1];
  return {
    stock,
    items: page.map((l) => stockRow(l, names.get(String(l.supplierAccount)) || '')),
    nextCursor: rows.length > PAGE_SIZE ? encode(last.updatedAt, last._id) : null,
  };
}

/** The last few moves for the listing review screen. */
export async function recentMoves(listing) {
  const rows = await stockRepo.pageMoves(listing.supplierAccount, { listingId: listing._id, limit: RECENT_MOVES });
  return rows.map(toSupplierStockMoveView);
}

export async function moves(actor, id, params = {}) {
  guard(actor);
  const l = await repo.findListing(requireId(id, 'listing'));
  if (!l) throw fail('That listing was not found.', 404);
  const rows = await stockRepo.pageMoves(l.supplierAccount, { listingId: l._id, after: decode(params.after, 'createdAt'), limit: PAGE_SIZE + 1 });
  const page = rows.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  return { items: page.map(toSupplierStockMoveView), nextCursor: rows.length > PAGE_SIZE ? encode(last.createdAt, last._id) : null };
}
