/**
 * Export the orders list to a file (RV web components/staff/OrderExportButton).
 * Same quick ranges, checks and words. Pure, tested in tests/marketingOrders.test.ts.
 */
import { addDays, formatDay, istDate } from './dates';

export type ExportFormat = 'xlsx' | 'csv';
export type QuickRange = 'last7' | 'last30' | 'thisMonth' | 'lastMonth';
export type ExportRange = { from: string; to: string };

/** The server's limit for one file. */
export const MAX_EXPORT_DAYS = 366;
export const QUICK_RANGES: readonly { value: QuickRange; label: string }[] = [
  { value: 'last7', label: 'Last 7 days' }, { value: 'last30', label: 'Last 30 days' }, { value: 'thisMonth', label: 'This month' }, { value: 'lastMonth', label: 'Last month' },
];
export const EXPORT_MIME: Record<ExportFormat, string> = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv' };

/** India's calendar days, as the server reads them. */
export function quickRange(key: QuickRange, today = istDate()): ExportRange {
  if (key === 'last7') return { from: addDays(today, -6), to: today };
  if (key === 'last30') return { from: addDays(today, -29), to: today };
  const first = `${today.slice(0, 7)}-01`;
  if (key === 'thisMonth') return { from: first, to: today };
  const to = addDays(first, -1);
  return { from: `${to.slice(0, 7)}-01`, to };
}

export function exportProblem({ from, to }: ExportRange): string | null {
  if (!from || !to) return 'Choose a From and a To date.';
  if (from > to) return 'The From date is after the To date.';
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  return days > MAX_EXPORT_DAYS ? `That is ${days} days. Export at most ${MAX_EXPORT_DAYS} days at a time.` : null;
}

export const exportPath = ({ from, to }: ExportRange, format: ExportFormat) => `/staff/orders/export?from=${from}&to=${to}&format=${format}`;
export const exportFileName = ({ from, to }: ExportRange, format: ExportFormat) => `autobacs-orders-${from}-to-${to}.${format}`;

/** The phone's downloader reports only the answer's number, so the words are chosen from it. */
export function exportErrorText(err: unknown, { from, to }: ExportRange): string {
  const status = /(?:status|HTTP)\D{0,3}(\d{3})/i.exec(err instanceof Error ? err.message : '')?.[1];
  if (status === '404') return `No orders between ${formatDay(from)} and ${formatDay(to)}. Try a wider range.`;
  if (status === '401') return 'Your session has expired. Pull down to refresh the list, then try again.';
  if (status === '403') return 'You cannot export orders.';
  if (status === '429') return 'Too many exports in a short time. Wait a few minutes, then try again.';
  return 'Could not prepare the export. Check your connection and try again.';
}
