/**
 * The stock report screen's plain logic: the date ranges it offers and the
 * spreadsheet (CSV) it shares. Numbers come from the server; this only lays
 * them out. Tested without a phone.
 */
import type { StockReport } from '../api/types';

export type RangeKey = 'month' | 'last' | 'three';
export const RANGES: { value: RangeKey; label: string }[] = [
  { value: 'month', label: 'This month' },
  { value: 'last', label: 'Last month' },
  { value: 'three', label: 'Last 3 months' },
];

const IST_MS = 330 * 60 * 1000;
/** Today's date in India, YYYY-MM-DD (the server reads dates as India days). */
export const istToday = (now = new Date()) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);

const ymd = (y: number, m0: number, d: number) => new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10);

/** The from / to days (inclusive) for a range, counted from today in India. */
export function rangeDays(key: RangeKey, now = new Date()): { from: string; to: string } {
  const today = istToday(now);
  const y = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7)) - 1;
  if (key === 'last') return { from: ymd(y, m0 - 1, 1), to: ymd(y, m0, 0) };
  if (key === 'three') return { from: ymd(y, m0 - 2, 1), to: today };
  return { from: ymd(y, m0, 1), to: today };
}

/** "1 Dec – 9 Dec 2026" */
export function rangeLabel(from: string, to: string): string {
  const fmt = (d: string, year: boolean) => {
    const [y, m, day] = d.split('-').map(Number);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
    return `${day} ${mon}${year ? ` ${y}` : ''}`;
  };
  return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}`;
}

/**
 * One spreadsheet cell. Quoted when it holds a comma, quote or line break; a
 * leading = + - @ is made plain text, so a product named "=SUM(...)" cannot run
 * as a formula when the file is opened in Excel or Sheets.
 */
export function csvCell(v: string | number): string {
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const rupees = (paise: number) => (paise / 100).toFixed(2);
const STATE = { ok: 'In stock', low: 'Running low', out: 'None left' } as const;

/** "What you have now" as a CSV, one row per product or variant, with a total line. */
export function stockCsv(report: StockReport): string {
  const head = ['Product', 'Variant', 'SKU', 'Quantity', 'Alert at', 'Cost per unit (Rs)', 'Stock value (Rs)', 'State'];
  const lines = [head.map(csvCell).join(',')];
  for (const r of report.onHand.rows) {
    lines.push([r.title, r.variant, r.sku, r.qty, r.lowAt || '', rupees(r.costPaise), rupees(r.valuePaise), STATE[r.state]].map(csvCell).join(','));
  }
  lines.push(['Total', '', '', report.onHand.units, '', '', rupees(report.onHand.valuePaise), ''].map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

export const csvFileName = (report: StockReport) => `stock-${report.to}.csv`;
