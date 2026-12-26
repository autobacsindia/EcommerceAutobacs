'use client';

import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';

/** Who closed it, when and why, as the server sends it on every lead and chat. */
export type Resolved = { at: string | null; by: string | null; reason: string | null; label: string; note: string };
/** One line of a chat's own resolve history, newest first. A lead's is in its History. */
export type ResolutionEntry = { type: 'resolve' | 'reopen'; at: string; by: string | null; label: string | null; note: string };
type ResolveInfo = {
  reasons: { key: string; label: string; needsNote: boolean }[];
  noteMax: number;
  otherOpenLeads: number;
  openQuotations: string[];
};

const outline = 'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';

/** "Resolved by Priya, 27 Dec: Wrong number". */
export function ResolvedNote({ resolved, hint }: { resolved: Resolved; hint?: string }) {
  return (
    <div className="mt-3 flex items-start gap-2 rounded-lg bg-gray-100 p-2.5 text-sm text-gray-800">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-gray-600" aria-hidden />
      <div className="min-w-0">
        <p>
          <span className="font-semibold">Resolved</span>{resolved.by ? ` by ${resolved.by}` : ''}{resolved.at ? `, ${formatDateTimeIST(resolved.at)}` : ''}: {resolved.label}
        </p>
        {resolved.note && <p className="break-words text-gray-700">{resolved.note}</p>}
        {hint && <p className="text-gray-600">{hint}</p>}
      </div>
    </div>
  );
}

/** Earlier times a chat was resolved or opened again (the banner already shows the current one). */
export function ResolutionLog({ log, resolved }: { log?: ResolutionEntry[]; resolved: boolean }) {
  const earlier = (log ?? []).slice(resolved ? 1 : 0);
  if (!earlier.length) return null;
  return (
    <ul aria-label="Resolved before" className="mt-2 space-y-1 text-xs text-gray-600">
      {earlier.map((e) => (
        <li key={`${e.type}-${e.at}`} className="break-words">
          {e.type === 'resolve' ? 'Resolved' : 'Opened again'}{e.by ? ` by ${e.by}` : ''}, {formatDateTimeIST(e.at)}{e.label ? `: ${e.label}` : ''}{e.note ? `. ${e.note}` : ''}
        </li>
      ))}
    </ul>
  );
}

/**
 * Resolve (pick why, optional note) or, once resolved, Open again. The same control on
 * Website leads, Meta leads, WhatsApp and Instagram chats; put it in a flex-wrap row:
 * the form takes a line of its own. Never optimistic: `onSaved` gets the server's
 * answer. `path` is the lead's or chat's API path.
 */
export default function ResolveControl<R>({ path, what, resolved, extra, onSaved, onError }: {
  path: string;
  what: 'lead' | 'chat';
  resolved: Resolved | null | undefined;
  /** Sent with the resolve (a chat: the newest customer message on screen). */
  extra?: Record<string, unknown>;
  onSaved: (res: R) => void;
  onError: (e: unknown) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const close = () => { setOpen(false); setReason(''); setNote(''); };

  const info = useQuery({
    queryKey: ['staff', 'resolve-info', path],
    queryFn: () => apiClient.get<ResolveInfo>(`${path}/resolve`),
    enabled: open && !resolved,
    staleTime: 0,
  });
  const resolve = useMutation({
    mutationFn: () => apiClient.post<R>(`${path}/resolve`, { reason, note: note.trim(), ...extra }),
    onSuccess: (res) => { close(); onSaved(res); },
    onError: (e) => {
      // It changed meanwhile: the card now shows where it stands, so the form goes.
      if ((e as { status?: number })?.status === 409) close();
      onError(e);
    },
  });
  const reopen = useMutation({
    mutationFn: () => apiClient.post<R>(`${path}/reopen`, {}),
    onSuccess: onSaved,
    onError,
  });

  if (resolved) {
    return (
      <button type="button" disabled={reopen.isPending} onClick={() => reopen.mutate()} className={outline}>
        {reopen.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />} Open again
      </button>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={outline}>
        <CheckCircle2 className="h-4 w-4" aria-hidden /> Resolve
      </button>
    );
  }

  const d = info.data;
  const chosen = d?.reasons.find((r) => r.key === reason);
  const missing = !chosen || (chosen.needsNote && !note.trim());
  return (
    <form aria-label={`Resolve this ${what}`} className="w-full basis-full space-y-3 rounded-lg border border-gray-300 bg-gray-50 p-3 text-left"
      onSubmit={(e) => { e.preventDefault(); if (!missing && !resolve.isPending) resolve.mutate(); }}>
      {info.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
      {info.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(info.error, 'Could not load this. Please try again.')}</p>}
      {d && (
        <>
          <div>
            <p id={`${id}-why`} className="text-sm font-semibold text-gray-900">Why are you resolving this {what}?</p>
            <p className="text-xs text-gray-600">
              {what === 'chat'
                ? 'It moves to Resolved. Nothing is deleted, and it comes back when the customer writes again.'
                : 'It moves to Resolved and nobody is reminded about it. Nothing is deleted, and you can open it again.'}
            </p>
            <div role="radiogroup" aria-labelledby={`${id}-why`} className="mt-2 flex flex-wrap gap-2">
              {d.reasons.map((r) => (
                <button key={r.key} type="button" role="radio" aria-checked={reason === r.key} onClick={() => setReason(r.key)}
                  className={`rounded-full border px-3 py-1.5 text-sm font-medium ${reason === r.key ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          {chosen && (
            <div>
              <label htmlFor={`${id}-note`} className="block text-sm font-medium text-gray-800">{chosen.needsNote ? 'What happened? (required)' : 'Note (optional)'}</label>
              <textarea id={`${id}-note`} rows={2} maxLength={d.noteMax} value={note} onChange={(e) => setNote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900" />
            </div>
          )}
          {d.otherOpenLeads > 0 && (
            <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              {what === 'chat' ? 'This customer also has an open lead. It stays open: resolve it separately if you are done with it.'
                : `This customer has ${d.otherOpenLeads} other open lead${d.otherOpenLeads === 1 ? '' : 's'}. Only this one is resolved.`}
            </p>
          )}
          {d.openQuotations.length > 0 && (
            <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              Quotation {d.openQuotations.join(', ')} is still open and is not changed. Cancel it separately if it is not needed.
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={missing || resolve.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50">
          {resolve.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} {what === 'chat' ? 'Resolve chat' : 'Resolve lead'}
        </button>
        <button type="button" onClick={close} className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
      </div>
    </form>
  );
}
