'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { formatIsoDateIST } from '@/lib/datetime';

/**
 * "Export" on a staff orders list: pick a date range and CSV or Excel, and the
 * file downloads. The server builds it (GET /staff/orders/export) and decides
 * which orders and columns this person gets — exactly what their own list shows —
 * so this component never filters or totals anything itself.
 *
 * On Order processing / Delivered (`list`) it can also export just the orders on the
 * screen: the list's filters go to the server, which applies the same rules there.
 */

const ENDPOINT = '/api/v1/staff/orders/export';
export const MAX_RANGE_DAYS = 366;

/** The list the button sits on: its filters as the server reads them, and whether any is set. */
export type ExportList = { params: Record<string, string>; filtered: boolean };
/** The list filters the export understands (the dates are the dialog's own). */
const LIST_KEYS = ['stage', 'payment', 'q', 'source', 'min', 'max'] as const;

export type ExportFormat = 'csv' | 'xlsx';
export type QuickRange = 'last7' | 'last30' | 'thisMonth' | 'lastMonth';

export const QUICK_RANGES: ReadonlyArray<{ key: QuickRange; label: string }> = [
  { key: 'last7', label: 'Last 7 days' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'thisMonth', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
];

const DAY_MS = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utcOf = (isoDay: string) => new Date(`${isoDay}T00:00:00Z`);

/** Today in India as YYYY-MM-DD, whatever the computer's own time zone. */
export const todayIST = (now: Date = new Date()) => formatIsoDateIST(now);

/** A quick pick's From/To, as IST calendar days (the server reads them the same way). */
export function quickRange(key: QuickRange, now: Date = new Date()): { from: string; to: string } {
  const today = todayIST(now);
  const t = utcOf(today);
  const daysBack = (n: number) => ymd(new Date(t.getTime() - n * DAY_MS));
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  switch (key) {
    case 'last7': return { from: daysBack(6), to: today };
    case 'last30': return { from: daysBack(29), to: today };
    case 'thisMonth': return { from: ymd(new Date(Date.UTC(y, m, 1))), to: today };
    case 'lastMonth': return { from: ymd(new Date(Date.UTC(y, m - 1, 1))), to: ymd(new Date(Date.UTC(y, m, 0))) };
    default: return { from: today, to: today };
  }
}

/** The same checks the server makes, so most mistakes are caught before a request. */
export function rangeProblem(from: string, to: string): string | null {
  if (!from || !to) return 'Choose a From and a To date.';
  if (from > to) return 'The From date is after the To date.';
  const days = Math.round((utcOf(to).getTime() - utcOf(from).getTime()) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) return `That is ${days} days. Export at most ${MAX_RANGE_DAYS} days at a time.`;
  return null;
}

const longDay = (isoDay: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(utcOf(isoDay));

/** Server's file name (it carries the range), else a sensible default. */
export function fileNameFrom(disposition: string | null, fallback: string): string {
  const match = disposition?.match(/filename="([^"]+)"/);
  return match?.[1] || fallback;
}

/** With no dates chosen on the list, "this list" reaches back as far as one export may. */
const wholeList = (): { from: string; to: string } => {
  const to = todayIST();
  return { from: ymd(new Date(utcOf(to).getTime() - (MAX_RANGE_DAYS - 1) * DAY_MS)), to };
};

async function download(from: string, to: string, format: ExportFormat, list?: ExportList): Promise<void> {
  const qs = new URLSearchParams({ from, to, format });
  if (list) {
    qs.set('match', 'list');
    for (const k of LIST_KEYS) if (list.params[k]) qs.set(k, list.params[k]);
  }
  const res = await fetch(`${ENDPOINT}?${qs}`, { credentials: 'include', cache: 'no-store' });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { message?: string; code?: string } | null;
    if (res.status === 401) throw new Error('Your session has expired. Please sign in again.');
    if (res.status === 404 && body?.code === 'NO_ORDERS') {
      throw new Error(`No orders between ${longDay(from)} and ${longDay(to)}. Try a wider range.`);
    }
    throw new Error(body?.message || 'Could not prepare the export. Please try again.');
  }
  // A dropped connection mid-file rejects here, so a cut-off file is never saved.
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFrom(res.headers.get('content-disposition'), `autobacs-orders-${from}-to-${to}.${format}`);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ExportDialog({ onClose, list }: { onClose: () => void; list?: ExportList }) {
  const titleId = useId();
  // On a filtered list, what the person sees is what they mean to export.
  const [onlyList, setOnlyList] = useState(!!list);
  const listRange = () => {
    const whole = wholeList();
    return { from: list?.params.from || whole.from, to: list?.params.to || whole.to };
  };
  const [range, setRange] = useState(() => (list ? listRange() : quickRange('last30')));
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const firstField = useRef<HTMLInputElement>(null);
  const today = todayIST();

  useEffect(() => { firstField.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const problem = rangeProblem(range.from, range.to);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      await download(range.from, range.to, format, onlyList ? list : undefined);
      setDone('Downloaded. Check your Downloads folder.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare the export. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<typeof range>) => { setRange((r) => ({ ...r, ...patch })); setError(''); setDone(''); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-gray-900">Export orders</h2>
            <p className="text-xs text-gray-500">
              {onlyList
                ? 'The orders on this list, paid in these dates (or placed, if not paid yet). One row each, with payment, delivery, refunds, returns and extras.'
                : 'Every order placed in these dates (India time), one row each, with payment, delivery, refunds, returns and extras.'}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50">
            <X className="h-4 w-4" />
          </button>
        </div>

        {list && (
          <fieldset>
            <legend className="text-sm text-gray-700">Which orders</legend>
            <div className="mt-1 space-y-1 text-sm">
              <label className="flex items-center gap-1.5">
                <input type="radio" name="which" checked={onlyList} onChange={() => { setOnlyList(true); set(listRange()); }} />
                This list{list.filtered ? ', with the filters I set' : ''}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="which" checked={!onlyList} onChange={() => { setOnlyList(false); set(quickRange('last30')); }} />
                Every paid order, processing and delivered
              </label>
            </div>
          </fieldset>
        )}

        <div className="flex flex-wrap gap-2" aria-label="Quick ranges">
          {QUICK_RANGES.map((q) => {
            const r = quickRange(q.key);
            const active = r.from === range.from && r.to === range.to;
            return (
              <button key={q.key} type="button" onClick={() => set(r)} aria-pressed={active}
                className={`rounded-full px-3 py-1 text-xs font-medium ${active ? 'bg-blue-600 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
                {q.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm text-gray-700">
            From
            <input ref={firstField} type="date" value={range.from} max={today} required
              onChange={(e) => set({ from: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
          <label className="text-sm text-gray-700">
            To
            <input type="date" value={range.to} max={today} required
              onChange={(e) => set({ to: e.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
          </label>
        </div>

        <fieldset>
          <legend className="text-sm text-gray-700">File type</legend>
          <div className="mt-1 flex gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" name="format" value="xlsx" checked={format === 'xlsx'} onChange={() => setFormat('xlsx')} />
              Excel (.xlsx) — with an Items sheet
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="format" value="csv" checked={format === 'csv'} onChange={() => setFormat('csv')} />
              CSV
            </label>
          </div>
        </fieldset>

        {(problem || error) && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error || problem}</p>}
        {done && <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{done}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            Close
          </button>
          <button type="submit" disabled={busy || Boolean(problem)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {busy ? 'Preparing…' : 'Download'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function OrderExportButton({ className = '', list }: { className?: string; list?: ExportList }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className={className || 'inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900'}>
        <Download className="h-3.5 w-3.5" /> Export
      </button>
      {open && <ExportDialog onClose={() => setOpen(false)} list={list} />}
    </>
  );
}
