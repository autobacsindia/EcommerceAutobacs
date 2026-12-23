'use client';

import { useContext, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, FileText, Loader2, Plane, Ship, Undo2 } from 'lucide-react';
import AuthContext from '@/context/AuthContext';
import EntityLink from '@/components/ui/EntityLink';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { ListSelect } from '@/components/panel/ListControls';
import { useListParams } from '@/lib/hooks/useListParams';
import { errorMessage, paymentKeys } from './api';
import {
  IMPORT_STAGES, STAGE_TONE, correctImport, getImport, importFileHref, importKeys, listImports, moveImport, stageLabel, startImport, updateImport,
  type ImportMode, type ImportShipment, type ImportStage, type ImportSummary,
} from './imports';

const field = 'rounded-md border border-gray-300 px-2 py-1 text-sm';
const MODES = [{ value: 'air', label: 'Air' }, { value: 'sea', label: 'Sea' }] as const;
const DESTINATION: Record<string, string> = { storage: 'to our storage', customer: 'straight to the customer' };

/** The import stage pill on a list row or a PR row: plane / ship and where it is. */
export function ImportBadge({ s }: { s: Pick<ImportSummary, 'stage' | 'mode'> & { stageLabel?: string } }) {
  const Icon = s.mode === 'sea' ? Ship : Plane;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_TONE[s.stage] ?? 'bg-gray-100 text-gray-800'}`}
      title="Import shipment stage">
      <Icon className="h-3 w-3" aria-hidden /> Import · {s.stageLabel || stageLabel(s.stage)}
    </span>
  );
}

/** Procurement (and the admin) move a tracker; the server re-checks every call.
 *  Reads the context softly: screens rendered without an AuthProvider just show no buttons. */
function useMayUpdate() {
  const user = useContext(AuthContext)?.user;
  return user?.role === 'admin' || user?.staff?.team === 'procurement';
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: importKeys.all });
  qc.invalidateQueries({ queryKey: paymentKeys.all });
}

/** "Track as import": marks the PR an overseas purchase and starts at "Purchased from supplier". */
function StartImport({ requestId }: { requestId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ImportMode>('');
  const [trackingNumber, setTracking] = useState('');
  const [carrier, setCarrier] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-white px-2.5 py-1 text-xs font-medium text-sky-800 hover:bg-sky-50">
        <Plane className="h-3.5 w-3.5" aria-hidden /> Track as import
      </button>
    );
  }
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await startImport(requestId, { mode, trackingNumber, carrier });
      invalidateAll(qc);
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e, 'Could not start the import tracker.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-sky-200 bg-sky-50/60 p-3 text-sm">
      <p className="font-medium text-gray-900">Track this purchase as an import</p>
      <p className="text-xs text-gray-600">It starts at “Purchased from supplier”. Air / Sea and the AWB / BL can be added now or later.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as ImportMode)} className={field}>
          <option value="">Air or Sea (later)</option>
          {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
        <input aria-label="AWB / BL / tracking number" placeholder="AWB / BL / tracking no." value={trackingNumber} maxLength={80} onChange={(e) => setTracking(e.target.value)} className={field} />
        <input aria-label="Carrier" placeholder="Carrier (DHL, Maersk…)" value={carrier} maxLength={80} onChange={(e) => setCarrier(e.target.value)} className={field} />
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={save} className="rounded-md bg-sky-700 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
          {busy ? 'Saving…' : 'Start tracking'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-gray-300 bg-white px-3 py-1 text-xs text-gray-700">Cancel</button>
      </div>
    </div>
  );
}

/** Move it on: the next stage, a note and one file (customs paper, AWB / BL). */
function MoveForm({ s }: { s: ImportShipment }) {
  const qc = useQueryClient();
  const [stage, setStage] = useState<ImportStage | ''>('');
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<ImportMode>(s.mode);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!s.nextStages.length) return null;
  const needsMode = !!stage && IMPORT_STAGES.findIndex((x) => x.value === stage) >= 2 && !s.mode;
  const save = async () => {
    if (!stage) return;
    setBusy(true);
    setError('');
    try {
      await moveImport(s.id, { stage, rev: s.rev, note, ...(needsMode ? { mode } : {}) }, file);
      invalidateAll(qc);
      setStage('');
      setNote('');
      setFile(null);
    } catch (e) {
      setError(errorMessage(e, 'Could not move it.'));
      qc.invalidateQueries({ queryKey: importKeys.one(s.id) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Move to</p>
      <div className="flex flex-wrap gap-1.5">
        {s.nextStages.map((x) => (
          <button key={x} type="button" aria-pressed={stage === x} onClick={() => setStage(x)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${stage === x ? 'border-sky-700 bg-sky-700 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {x === 'dispatched' && s.stage === 'customs' && !s.destination ? 'Dispatched to customer' : stageLabel(x)}
          </button>
        ))}
      </div>
      {s.followsOrder && <p className="text-xs text-gray-500">Dispatched and Delivered follow this order’s parcel — ship it from the order as usual.</p>}
      {stage && (
        <div className="space-y-2">
          {needsMode && (
            <select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as ImportMode)} className={field}>
              <option value="">Air or Sea?</option>
              {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          )}
          <input aria-label="Note" placeholder="Note (optional)" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className={`${field} w-full`} />
          <input aria-label="File" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block text-xs" />
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          <button type="button" disabled={busy || (needsMode && !mode)} onClick={save}
            className="rounded-md bg-sky-700 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
            {busy ? 'Saving…' : `Mark “${stageLabel(stage)}”`}
          </button>
        </div>
      )}
    </div>
  );
}

/** Mode / AWB / carrier, editable by procurement any time (kept in the history). */
function DetailsForm({ s, onDone }: { s: ImportShipment; onDone: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<ImportMode>(s.mode);
  const [trackingNumber, setTracking] = useState(s.trackingNumber);
  const [carrier, setCarrier] = useState(s.carrier);
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try {
      await updateImport(s.id, { mode, trackingNumber, carrier, rev: s.rev });
      invalidateAll(qc);
      onDone();
    } catch (e) {
      setError(errorMessage(e, 'Could not save.'));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white p-2">
      <select aria-label="Mode" value={mode} onChange={(e) => setMode(e.target.value as ImportMode)} className={field}>
        <option value="">Air or Sea</option>
        {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
      </select>
      <input aria-label="AWB / BL / tracking number" placeholder="AWB / BL / tracking no." value={trackingNumber} maxLength={80} onChange={(e) => setTracking(e.target.value)} className={field} />
      <input aria-label="Carrier" placeholder="Carrier" value={carrier} maxLength={80} onChange={(e) => setCarrier(e.target.value)} className={field} />
      <button type="button" onClick={save} className="rounded-md bg-gray-900 px-3 py-1 text-xs font-semibold text-white">Save</button>
      <button type="button" onClick={onDone} className="text-xs text-gray-600 hover:underline">Cancel</button>
      {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    </div>
  );
}

/** Admin / procurement head: set any stage (usually back) with a reason. */
function CorrectForm({ s, onDone }: { s: ImportShipment; onDone: () => void }) {
  const qc = useQueryClient();
  const [stage, setStage] = useState<ImportStage | ''>('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const options = IMPORT_STAGES.filter((x) => x.value !== s.stage && !(s.followsOrder && (x.value === 'dispatched' || x.value === 'delivered')));
  const save = async () => {
    if (!stage) return;
    setError('');
    try {
      await correctImport(s.id, { stage, reason, rev: s.rev });
      invalidateAll(qc);
      onDone();
    } catch (e) {
      setError(errorMessage(e, 'Could not correct it.'));
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-sm">
      <p className="text-xs text-amber-900">Correct the stage (it is kept in the history with your reason).</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Correct to stage" value={stage} onChange={(e) => setStage(e.target.value as ImportStage)} className={field}>
          <option value="">Stage…</option>
          {options.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <input aria-label="Reason" placeholder="Why?" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} className={`${field} min-w-[12rem] flex-1`} />
        <button type="button" disabled={!stage || reason.trim().length < 3} onClick={save} className="rounded-md bg-amber-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60">Correct</button>
        <button type="button" onClick={onDone} className="text-xs text-gray-600 hover:underline">Cancel</button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

const SOURCE_NOTE: Record<string, string> = { correction: 'Corrected', order: 'From the order’s parcel', details: 'Details changed', start: 'Started tracking' };

/** The stage timeline with who / when / note / file, and the controls this viewer has. */
export function ImportTimeline({ id }: { id: string }) {
  const q = useQuery({ queryKey: importKeys.one(id), queryFn: () => getImport(id) });
  const [editing, setEditing] = useState<'' | 'details' | 'correct'>('');
  if (q.isPending) return <p className="flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading import…</p>;
  if (q.isError) return <p role="alert" className="text-xs text-red-700">{errorMessage(q.error, 'Could not load the import.')}</p>;
  const s = q.data.shipment;
  const reachedAt = IMPORT_STAGES.findIndex((x) => x.value === s.stage);
  const path = IMPORT_STAGES.filter((x) => (s.destination === 'customer' ? x.value !== 'in_storage' : true));
  return (
    <div className="space-y-3 rounded-lg border border-sky-200 bg-sky-50/40 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ImportBadge s={s} />
        <span className="text-xs text-gray-700">
          {s.mode ? (s.mode === 'air' ? 'Air' : 'Sea') : 'Air / Sea not set'}
          {s.trackingNumber ? ` · ${s.trackingNumber}` : ''}{s.carrier ? ` · ${s.carrier}` : ''}
          {s.destination ? ` · ${DESTINATION[s.destination]}` : ''}
        </span>
        {s.can.update && !editing && (
          <button type="button" onClick={() => setEditing('details')} className="ml-auto text-xs text-sky-800 hover:underline">Edit details</button>
        )}
        {s.can.correct && !editing && (
          <button type="button" onClick={() => setEditing('correct')} className={`${s.can.update ? '' : 'ml-auto '}inline-flex items-center gap-1 text-xs text-amber-800 hover:underline`}>
            <Undo2 className="h-3 w-3" aria-hidden /> Correct stage
          </button>
        )}
      </div>
      {editing === 'details' && <DetailsForm s={s} onDone={() => setEditing('')} />}
      {editing === 'correct' && <CorrectForm s={s} onDone={() => setEditing('')} />}

      {/* The road: done / now / to come. */}
      <ol aria-label="Import stages" className="flex flex-wrap gap-1">
        {path.map((x) => {
          const i = IMPORT_STAGES.findIndex((y) => y.value === x.value);
          const state = i < reachedAt ? 'done' : i === reachedAt ? 'now' : 'next';
          return (
            <li key={x.value} aria-current={state === 'now' ? 'step' : undefined}
              className={`rounded px-1.5 py-0.5 text-[11px] ${state === 'now' ? 'bg-sky-700 font-semibold text-white' : state === 'done' ? 'bg-sky-100 text-sky-900' : 'bg-white text-gray-400'}`}>
              {x.label}
            </li>
          );
        })}
      </ol>

      <ul aria-label="Import history" className="space-y-1.5 border-l-2 border-sky-200 pl-3">
        {[...s.history].reverse().map((h) => (
          <li key={h.id} className="text-xs">
            <p className="text-gray-900">
              <span className="font-semibold">{h.source === 'details' ? 'Details' : h.stageLabel}</span>
              {SOURCE_NOTE[h.source] ? <span className={h.source === 'correction' ? 'text-amber-800' : 'text-gray-500'}> · {SOURCE_NOTE[h.source]}{h.source === 'correction' && h.from ? ` from ${stageLabel(h.from)}` : ''}</span> : null}
            </p>
            <p className="text-gray-500">{formatDateTimeIST(h.at)}{h.byName ? ` · ${h.byName}` : ''}</p>
            {h.note && <p className="text-gray-700">{h.note}</p>}
            {h.file && (
              <a href={importFileHref(s.id, h.file.id)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-800 hover:underline">
                <FileText className="h-3 w-3" aria-hidden /> {h.file.name}
              </a>
            )}
          </li>
        ))}
      </ul>
      <MoveForm key={`${s.id}:${s.rev}`} s={s} />
    </div>
  );
}

/**
 * The import part of a procurement record: its timeline when it is tracked, else
 * "Track as import" for procurement / the admin on a supplier (or procurement) payment.
 */
export function ImportSection({ requestId, summary, importable, defaultOpen = true, title }: {
  requestId: string; summary?: ImportSummary | null; importable: boolean; defaultOpen?: boolean;
  /** A heading, shown only when there is something under it. */
  title?: string;
}) {
  const mayUpdate = useMayUpdate();
  const [open, setOpen] = useState(defaultOpen);
  const heading = title ? <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3> : null;
  if (summary) {
    return (
      <div className="space-y-2">
        {heading}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-900">
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden />
          <ImportBadge s={summary} />
        </button>
        {open && <ImportTimeline id={summary.id} />}
      </div>
    );
  }
  return importable && mayUpdate ? <div>{heading}<StartImport requestId={requestId} /></div> : null;
}

/** The import tracker list (Payments → Imports): filter by stage and mode, 25 a page. */
export function ImportList() {
  const { values: v, set } = useListParams({ stage: '', mode: '', openImport: '' });
  const params: Record<string, string> = { ...(v.stage ? { stage: v.stage } : {}), ...(v.mode ? { mode: v.mode } : {}) };
  const q = useInfiniteQuery({
    queryKey: importKeys.list(params),
    queryFn: ({ pageParam }) => listImports(params, pageParam || undefined),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = (q.data?.pages ?? []).flatMap((p) => p.shipments);
  return (
    <div className="space-y-3">
      <div role="search" aria-label="Filter imports" className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <ListSelect label="Stage" value={v.stage} onChange={(s) => set({ stage: s })} options={IMPORT_STAGES} allLabel="Every stage" />
        <ListSelect label="Mode" value={v.mode} onChange={(m) => set({ mode: m })} options={MODES} allLabel="Air + Sea" />
      </div>
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load imports.')}</p>}
      {!q.isPending && !q.isError && rows.length === 0 && (
        <p className="rounded-lg border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
          {v.stage || v.mode ? 'No imports at this stage.' : 'No imports yet. Open a supplier payment and choose “Track as import”.'}
        </p>
      )}
      {rows.length > 0 && (
        <ul className={`divide-y overflow-hidden rounded-lg border border-gray-200 bg-white ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          {rows.map((s) => (
            <li key={s.id} className="px-4 py-3">
              <button type="button" aria-expanded={v.openImport === s.id} onClick={() => set({ openImport: v.openImport === s.id ? '' : s.id })}
                className="flex w-full flex-wrap items-center gap-2 text-left">
                <span className="text-sm font-medium text-gray-900">{s.number}</span>
                <ImportBadge s={s} />
                <span className="min-w-0 flex-1 truncate text-xs text-gray-600">
                  {s.itemNames.join(', ')}{s.order ? ` · ${s.order.number}` : ''}{s.trackingNumber ? ` · ${s.trackingNumber}` : ''}
                </span>
                <span className="text-xs text-gray-500">since {formatDateIST(s.stageAt)}</span>
              </button>
              {v.openImport === s.id && s.order && (
                <p className="mt-2 text-xs text-gray-600">Order <EntityLink type="order" id={s.order.id} value={s.order.number} label="Order number" /></p>
              )}
              {v.openImport === s.id && <div className="mt-2"><ImportTimeline id={s.id} /></div>}
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="w-full rounded-lg border border-gray-300 py-2 text-sm text-gray-700 hover:bg-gray-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
