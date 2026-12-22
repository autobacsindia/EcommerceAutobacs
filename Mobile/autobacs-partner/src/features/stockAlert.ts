/**
 * The pop-up when a stock change crosses the supplier's own reorder level. The
 * server decides (`move.alert`, once per crossing); this only words it.
 */
import type { Listing, StockMove } from '../api/types';

export function stockAlertText(move: Pick<StockMove, 'alert' | 'title'>, listing: Pick<Listing, 'stock'>): { title: string; message: string } | null {
  if (move.alert === 'out') return { title: 'None left', message: `${move.title} has run out.` };
  if (move.alert === 'low') return { title: 'Time to reorder', message: `${move.title}: ${listing.stock.qty} left. You asked to be told at ${listing.stock.lowAt}.` };
  return null;
}
