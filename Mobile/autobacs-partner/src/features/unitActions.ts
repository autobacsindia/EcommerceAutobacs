/**
 * What can be done with one scanned unit, by where it stands. Plain logic, so it
 * is tested without a phone; the server checks every change again.
 */
import type { SerialUnit, StockMoveInput } from '../api/types';

export type UnitAction = 'sell' | 'move' | 'damage' | 'return';

export const UNIT_ACTION: Record<UnitAction, { label: string; save: string }> = {
  sell: { label: 'Sold', save: 'Mark sold' },
  move: { label: 'Move', save: 'Move it' },
  damage: { label: 'Damaged', save: 'Mark damaged' },
  return: { label: 'Returned to you', save: 'Take it back' },
};

/** A missing or damaged unit comes back only through a count, so it has no actions here. */
export function unitActions(status: SerialUnit['status'], manyGodowns: boolean): UnitAction[] {
  if (status === 'in_stock') return manyGodowns ? ['sell', 'move', 'damage'] : ['sell', 'damage'];
  return status === 'sold' ? ['return'] : [];
}

/** The stock change for one unit. `to`: the godown it goes to (move) or comes back to (return). */
export function unitMove(unit: Pick<SerialUnit, 'serial' | 'variantId' | 'godownId'>, action: UnitAction, to: string, key: string): StockMoveInput {
  const base = { serials: [unit.serial], key, ...(unit.variantId ? { variantId: unit.variantId } : {}) };
  if (action === 'return') return { ...base, type: 'in', reason: 'returned', godown: to };
  if (action === 'move') return { ...base, type: 'transfer', godown: unit.godownId, toGodown: to };
  return { ...base, type: 'out', reason: action === 'sell' ? 'sold' : 'damaged', godown: unit.godownId };
}
