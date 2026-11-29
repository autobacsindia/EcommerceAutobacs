/**
 * The supplier's home screen: products by status, their own stock (units, value
 * at THEIR cost, low / out), what needs them (open enquiries, products to fix),
 * what we owe them, and the latest stock changes.
 *
 * Every figure is the server's. Stock value is at the supplier's own cost — never
 * our selling price (no price or margin is read here).
 */
import listingsRepo, { LISTING_STATUS as L } from '../../repositories/supplierListingRepository.js';
import enquiriesRepo from '../../repositories/supplierEnquiryRepository.js';
import stockRepo from '../../repositories/supplierStockRepository.js';
import { toSupplierStockMoveView } from '../../utils/supplierPortalView.js';
import * as payments from './payments.js';

const WAITING_CAP = 100;

export async function get(account) {
  const [agg, waiting, owed, moves] = await Promise.all([
    listingsRepo.dashboard(account._id),
    account.supplierId ? enquiriesRepo.waitingForSupplier(account.supplierId, WAITING_CAP) : 0,
    account.supplierId ? payments.summary(account).then((s) => s.owed) : null,
    stockRepo.pageMoves(account._id, { limit: 5 }),
  ]);
  const by = Object.fromEntries((agg?.byStatus ?? []).map((r) => [r._id, r.n]));
  const st = agg?.stock?.[0] ?? { tracked: 0, units: 0, valuePaise: 0, low: 0, out: 0 };
  return {
    linked: !!account.supplierId,
    products: {
      total: Object.values(by).reduce((a, b) => a + b, 0) - (by[L.WITHDRAWN] || 0),
      live: by[L.LIVE] || 0,
      waiting: by[L.SUBMITTED] || 0,
      needsFix: by[L.CHANGES_REQUESTED] || 0,
      drafts: by[L.DRAFT] || 0,
    },
    stock: { tracked: st.tracked, units: st.units, valuePaise: st.valuePaise, low: st.low, out: st.out },
    lowStock: (agg?.lowest ?? []).map((r) => ({ id: String(r._id), title: r.title, sku: r.sku || '', qty: r.total, lowAt: r.lowAt, state: r.total <= 0 ? 'out' : 'low' })),
    enquiriesWaiting: waiting,
    enquiriesWaitingMore: waiting >= WAITING_CAP,
    owedPaise: owed ? owed.totalPaise : null,
    recentMoves: moves.map(toSupplierStockMoveView),
  };
}
