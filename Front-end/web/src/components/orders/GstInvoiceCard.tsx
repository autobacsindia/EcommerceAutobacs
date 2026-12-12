'use client';

import { useContext, useRef, useState } from 'react';
import Link from 'next/link';
import AuthContext from '@/context/AuthContext';
import { gstInvoiceQueueHref, viewerOf } from '@/lib/entityLinks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Mail, RefreshCw, Upload } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { postForm } from '@/lib/postForm';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { DateField } from '@/components/ui/DateField';

/**
 * The REAL GST invoice for a dispatched order (accounts and the admin).
 *
 * The website does not issue tax invoices: Accounts makes the invoice in Zoho
 * after dispatch, uploads the PDF here with its number and date, and sends it to
 * the customer. The server decides everything (who may, dispatched or not, PDF or
 * not, whether a send is a duplicate); this card only shows its answers.
 */

export type GstInvoiceState = {
  orderId: string;
  orderRef: string;
  status: string;
  dispatched: boolean;
  customerEmail: string;
  uploaded: boolean;
  number: string;
  date: string;
  fileName: string;
  version: number;
  uploadedByName: string;
  uploadedAt: string | null;
  sendCount: number;
  sentCount: number;
  sending: boolean;
  lastSendFailed: boolean;
  /** Why the newest send has not gone out: the final error, or the latest one while it retries. */
  sendError?: string | null;
  lastSentAt: string | null;
  lastSentTo: string;
  sentFileIsOld: boolean;
  history: { at: string; byName: string; action: string; number: string; date: string; version: number | null; note: string }[];
};

type ApiError = { rawData?: { message?: string; code?: string } };
const messageOf = (e: unknown, fallback: string) => (e as ApiError)?.rawData?.message || (e as Error)?.message || fallback;
const codeOf = (e: unknown) => (e as ApiError)?.rawData?.code;

const MAX_MB = 10;
const ACTION_TEXT: Record<string, string> = {
  uploaded: 'Uploaded',
  replaced: 'Replaced the file',
  details_changed: 'Changed the number / date',
  send_requested: 'Asked to email the customer',
  resend_requested: 'Asked to email it again',
  sent: 'Emailed to',
  send_failed: 'Email failed',
};

const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
/** "2026-12-03" shown as a date, without shifting a day across time zones. */
const ymdText = (ymd: string) => (ymd ? formatDateIST(`${ymd}T12:00:00+05:30`) : '');

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
const primary = `${btn} bg-blue-600 text-white hover:bg-blue-700`;
const secondary = `${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

export default function GstInvoiceCard({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const viewer = viewerOf(useContext(AuthContext)?.user);
  const key = staffKeys.gstInvoice(orderId);
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiClient.get<{ invoice: GstInvoiceState }>(`/gst-invoices/orders/${orderId}`),
    // While an email is queued, look again shortly so "Sending…" turns into "Sent".
    refetchInterval: (query) => (query.state.data?.invoice?.sending ? 5000 : false),
  });
  const [editing, setEditing] = useState(false);
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const done = (invoice: GstInvoiceState) => {
    setError('');
    queryClient.setQueryData(key, { invoice });
    queryClient.invalidateQueries({ queryKey: [...staffKeys.all, 'gst-invoices-pending'] });
  };

  const save = useMutation({
    mutationFn: async (inv: GstInvoiceState) => {
      const form = new FormData();
      form.append('number', number.trim());
      form.append('date', date);
      if (inv.uploaded) {
        form.append('replace', 'true');
        form.append('version', String(inv.version));
        if (note.trim()) form.append('note', note.trim());
      }
      if (file) form.append('invoice', file, file.name);
      return postForm<{ invoice: GstInvoiceState }>(`/gst-invoices/orders/${orderId}`, form);
    },
    onSuccess: (res) => {
      done(res.invoice);
      setEditing(false); setFile(null); setNote('');
      setInfo(res.invoice.version > 1 ? 'Saved. Send it to the customer again if they had the old one.' : 'Uploaded. Now send it to the customer.');
    },
    onError: (e) => setError(messageOf(e, 'Could not upload the invoice. Please try again.')),
  });

  const send = useMutation({
    mutationFn: ({ inv, confirmResend }: { inv: GstInvoiceState; confirmResend: boolean }) =>
      apiClient.post<{ invoice: GstInvoiceState; duplicate?: boolean }>(`/gst-invoices/orders/${orderId}/send`, {
        expectedSends: inv.sendCount, confirmResend,
      }),
    onSuccess: (res) => {
      done(res.invoice);
      // While it is sending (or if it failed) the status line under the invoice says so and
      // keeps itself current; a note here would go stale once the send finishes.
      setInfo(res.duplicate ? 'Already sent — no second email went out.'
        : res.invoice.sending || res.invoice.lastSendFailed ? '' : `Emailed to ${res.invoice.lastSentTo}.`);
    },
    onError: (e) => {
      setError(codeOf(e) === 'confirm_resend' ? 'Already sent. Use "Send again" to email it a second time.' : messageOf(e, 'Could not send the invoice. Please try again.'));
      queryClient.invalidateQueries({ queryKey: key });
    },
  });

  // The GST invoices list (accounts / admin), on the list this order sits in.
  const queueHref = q.data ? gstInvoiceQueueHref(viewer, orderId, q.data.invoice.uploaded && q.data.invoice.sentCount === 0 ? 'unsent' : 'missing') : null;

  if (q.isPending) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading GST invoice…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{messageOf(q.error, 'Could not load the GST invoice.')}</p>;
  const inv = q.data.invoice;

  const startEdit = () => {
    setNumber(inv.number); setDate(inv.date || todayIst()); setFile(null); setNote(''); setError(''); setInfo(''); setEditing(true);
  };
  const pickFile = (f: File | undefined) => {
    setError('');
    if (!f) { setFile(null); return; }
    if (f.type && f.type !== 'application/pdf') { setError('Only a PDF can be uploaded. Download the invoice from Zoho as a PDF.'); return; }
    if (f.size > MAX_MB * 1024 * 1024) { setError(`The PDF is too large (${MAX_MB} MB maximum).`); return; }
    setFile(f);
  };
  const canSave = number.trim() && date && (inv.uploaded || file);
  const busy = save.isPending || send.isPending;

  const sendNow = () => {
    setInfo('');
    if (inv.sentCount > 0) {
      const old = inv.sentFileIsOld ? ' The file has been replaced since, so they will get the new one.' : '';
      if (!window.confirm(`The customer was already emailed this invoice${inv.lastSentAt ? ` on ${formatDateTimeIST(inv.lastSentAt)}` : ''}.${old} Send it again to ${inv.customerEmail}?`)) return;
      send.mutate({ inv, confirmResend: true });
    } else {
      if (!window.confirm(`Email GST invoice ${inv.number} to ${inv.customerEmail}?`)) return;
      send.mutate({ inv, confirmResend: false });
    }
  };

  return (
    <section aria-labelledby={`gst-${orderId}`} className="space-y-3 rounded-lg border border-gray-200 bg-white p-3 text-sm">
      <h3 id={`gst-${orderId}`} className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-gray-500">
        <FileText className="h-4 w-4" aria-hidden /> GST invoice (Zoho)
        {queueHref && (
          <Link href={queueHref} className="ml-auto normal-case tracking-normal text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">
            All GST invoices
          </Link>
        )}
      </h3>

      {!inv.dispatched && !inv.uploaded && (
        <p className="text-gray-600">Upload the GST invoice once this order is dispatched.</p>
      )}

      {inv.uploaded && !editing && (
        <div className="space-y-1">
          <p className="text-gray-900">
            <span className="font-mono font-medium">{inv.number}</span> · {ymdText(inv.date)}
            {' · '}
            <a href={`/api/v1/gst-invoices/orders/${orderId}/file`} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">View PDF</a>
          </p>
          <p className="text-xs text-gray-500">Uploaded by {inv.uploadedByName || '—'}{inv.uploadedAt ? ` · ${formatDateTimeIST(inv.uploadedAt)}` : ''}{inv.version > 1 ? ` · version ${inv.version}` : ''}</p>
          {inv.sending ? (
            <p className="flex items-center gap-1 text-xs text-blue-800">
              <Loader2 className="h-3 w-3 animate-spin" /> Sending to {inv.customerEmail}…
              {inv.sendError && <span className="text-amber-800"> Retrying: {inv.sendError}</span>}
            </p>
          ) : inv.lastSendFailed ? (
            <p role="alert" className="text-xs text-red-700">
              Not sent to the customer. {inv.sendError || 'The email did not go through.'}
              {inv.sentCount > 0 && <span className="text-gray-600"> (An earlier email did reach {inv.lastSentTo}.)</span>}
            </p>
          ) : inv.sentCount > 0 ? (
            <p className="text-xs text-emerald-800">
              Emailed to {inv.lastSentTo}{inv.lastSentAt ? ` · ${formatDateTimeIST(inv.lastSentAt)}` : ''}{inv.sentCount > 1 ? ` · sent ${inv.sentCount} times` : ''}
              {inv.sentFileIsOld && <span className="text-amber-800"> · the customer has an older file</span>}
            </p>
          ) : (
            <p className="text-xs font-semibold text-amber-800">Not sent to the customer yet.</p>
          )}
        </div>
      )}

      {editing ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (canSave && !busy) save.mutate(inv); }}>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-xs text-gray-600">Invoice number (from Zoho)</span>
              <input className={input} value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} required />
            </label>
            <label className="block">
              <span className="text-xs text-gray-600">Invoice date</span>
              <DateField className={input} value={date} max={todayIst()} onChange={(v) => setDate(v)} required />
            </label>
          </div>
          <label className="block">
            <span className="text-xs text-gray-600">{inv.uploaded ? 'New PDF (leave empty to keep the current file)' : `Invoice PDF (up to ${MAX_MB} MB)`}</span>
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="block w-full text-xs" onChange={(e) => pickFile(e.target.files?.[0])} />
          </label>
          {inv.uploaded && (
            <label className="block">
              <span className="text-xs text-gray-600">Why are you changing it? (kept in the log)</span>
              <input className={input} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={!canSave || busy}>
              {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {inv.uploaded ? 'Save changes' : 'Upload invoice'}
            </button>
            <button type="button" className={secondary} onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {inv.dispatched && !inv.uploaded && (
            <button type="button" className={primary} onClick={startEdit}><Upload className="h-3.5 w-3.5" /> Upload invoice</button>
          )}
          {inv.uploaded && (
            <>
              <button type="button" className={primary} disabled={busy || inv.sending || !inv.customerEmail} onClick={sendNow}
                title={inv.customerEmail ? `Email it to ${inv.customerEmail}` : 'This order has no customer email'}>
                {send.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                {inv.sentCount > 0 ? 'Send again' : inv.lastSendFailed ? 'Try sending again' : 'Send to customer'}
              </button>
              <button type="button" className={secondary} disabled={busy} onClick={startEdit}><RefreshCw className="h-3.5 w-3.5" /> Replace / correct</button>
            </>
          )}
        </div>
      )}

      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {info && !error && <p role="status" className="text-xs text-gray-700">{info}</p>}

      {inv.history.length > 0 && (
        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer">History</summary>
          <ul className="mt-1 space-y-0.5">
            {inv.history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                {formatDateTimeIST(h.at)} · {ACTION_TEXT[h.action] || h.action}
                {h.action === 'sent' ? ` ${h.note}` : ''}
                {h.byName && h.action !== 'sent' ? ` · ${h.byName}` : ''}
                {h.number && h.action !== 'sent' ? ` · ${h.number}` : ''}
                {h.note && h.action !== 'sent' ? ` · “${h.note}”` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
