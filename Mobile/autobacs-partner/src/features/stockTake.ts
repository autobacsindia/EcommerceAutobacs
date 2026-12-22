/** The stock-take report as a spreadsheet, and its short lines. Numbers are the server's. */
import type { StockTakeReport, StockTakeTotals } from '../api/types';
import { csvCell } from './stockReport.ts';

const rupees = (paise: number) => (paise / 100).toFixed(2);

export const diffLabel = (n: number) => (n > 0 ? `${n} over` : n < 0 ? `${-n} short` : 'Correct');

/** "3 short, 1 over" / "Everything matched". */
export function takeSummary(t: StockTakeTotals): string {
  if (!t.products) return 'Nothing counted yet';
  const parts = [t.missing ? `${t.missing} short` : '', t.found ? `${t.found} over` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Everything matched';
}

export function takeCsv(r: StockTakeReport): string {
  const rows: (string | number)[][] = [['Product', 'Variant', 'Expected', 'Counted', 'Difference', 'Difference value (Rs)']];
  for (const x of r.rows) rows.push([x.title, x.variantName, x.expected, x.counted, x.diff, rupees(x.diffPaise)]);
  for (const x of r.notCounted) rows.push([x.title, x.variantName, x.qty, 'Not counted', '', '']);
  return `${rows.map((c) => c.map((v) => (typeof v === 'string' && /^-?\d+\.\d\d$/.test(v) ? v : csvCell(v))).join(',')).join('\r\n')}\r\n`;
}
