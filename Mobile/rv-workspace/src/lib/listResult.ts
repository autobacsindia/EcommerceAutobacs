/**
 * The line over a filtered list: how many match and what they add up to, in RV
 * web's words (components/panel/ListControls ListResultLine). Both figures are
 * the server's; nothing is added up here. Tested in tests/listFilters.test.ts.
 */
import { rupees } from './format';

export type ListCount = {
  count: number;
  capped?: boolean;
  total?: number | null;
  /** Orders in the count that are not paid yet: their amount is shown apart, never inside the total. */
  notPaid?: { count: number; total: number | null } | null;
};

const many = (n: number) => n.toLocaleString('en-IN');

/** "12 orders found · total ₹1,200". `money: false` for a list whose rows have no amounts. */
export function resultText(s: ListCount | null | undefined, noun: readonly [one: string, many: string], o: { money?: boolean; owedOnly?: boolean } = {}): string {
  if (!s) return '';
  const found = `${many(s.count)}${s.capped ? '+' : ''} ${!s.capped && s.count === 1 ? noun[0] : noun[1]} found`;
  if (o.money === false) return found;
  if (s.capped) return `${found}. Narrow the dates or filters to see the total.`;
  if (!s.count) return found;
  const parts = [found];
  if (s.total != null && !o.owedOnly) parts.push(`${s.notPaid ? 'paid orders' : 'total'} ${rupees(s.total)}`);
  if (s.notPaid && s.notPaid.total != null && (o.owedOnly || s.notPaid.count > 0)) parts.push(`not paid yet ${rupees(s.notPaid.total)}`);
  return parts.join(' · ');
}

/** A list the server does not count: what is loaded, with a "+" while there is more. */
export const loadedCount = (pages: readonly { orders: readonly unknown[] }[] | undefined, more: boolean): ListCount | null =>
  pages ? { count: pages.reduce((n, p) => n + p.orders.length, 0), capped: more } : null;

/** Bills in another currency: counted, and never part of the rupee total. */
export function foreignText(s: { capped?: boolean; pending?: number; foreign?: { currency: string; amount: number }[] | null } | null | undefined): string {
  if (!s || s.capped || !s.pending) return '';
  const sums = (s.foreign ?? []).map((x) => `${x.currency} ${x.amount.toLocaleString('en-IN')}`).join(' · ');
  return `+ ${sums || `${s.pending} foreign bill${s.pending === 1 ? '' : 's'}`} not in the ₹ total (foreign bills with no rupees)`;
}
