'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Paperclip, Pencil, Plus, Truck } from 'lucide-react';
import EntityLink from '@/components/ui/EntityLink';
import { formatDateIST } from '@/lib/datetime';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { STATUS_TONE, errorMessage, paymentKeys, postForm, rupees, type PaymentRequest } from './api';
import FilePicker from './FilePicker';
import HoldLine from './HoldLine';
import { SupplierForm } from './SupplierDirectory';
import {
  COURIER_TABS, courierKeys, courierPayLine, courierQrHref, uploadCourierQr, listCourierPartners, listCourierPayments, saveCourierPartner, setCourierActive,
  type CourierPartner,
} from './couriers';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';
const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium ${on ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/**
 * Record one payment owed to a courier partner: the amount, what it is for, and
 * the courier's bill. It waits for accounts to approve; the admin pays it. The
 * partner's pay details are copied by the server, never typed here.
 */
export function RecordCourierPayment({ partner, onDone, onCancel }: {
  partner: CourierPartner; onDone: (r: PaymentRequest) => void; onCancel: () => void;
}) {
  const ids = useId();
  const [amount, setAmount] = useState('');
  const [details, setDetails] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One key per form: a double-clicked Save is saved once (the server keeps the first).
  const clientId = useRef(newKey());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) { setError('Enter the amount owed, in rupees.'); return; }
    // Compare in rupees: n * 100 is often not whole in floating point (1100.1 * 100).
    if (Math.round(n * 100) / 100 !== n) { setError('Rupees with at most two decimals (paise).'); return; }
    if (details.trim().length < 3) { setError('Say what it is for (e.g. pickups 1–7 December).'); return; }
    const form = new FormData();
    form.append('amount', String(n));
    form.append('description', details.trim());
    form.append('clientId', clientId.current);
    for (const f of files) form.append('bill', f);
    setBusy(true);
    try {
      const res = await postForm<{ request: PaymentRequest }>(`/courier-partners/${encodeURIComponent(partner.id)}/payments`, form);
      onDone(res.request);
    } catch (err) {
      setError(errorMessage(err, 'Could not record the payment. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={`Record a payment to ${partner.name}`} className="space-y-3 rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="text-base font-semibold text-gray-900">Record a payment to {partner.name}</h3>
      <p className="text-sm text-gray-600">Paid to: {courierPayLine(partner) || 'pay details not saved yet — accounts fills them in'}</p>
      {partner.bankChangedAt && <p className="flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Bank details changed on {formatDateIST(partner.bankChangedAt)}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor={`${ids}-amt`}>Amount owed (₹)</label>
          <input id={`${ids}-amt`} className={input} required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="850" /></div>
        <div><label className={label} htmlFor={`${ids}-what`}>What it is for</label>
          <input id={`${ids}-what`} className={input} required maxLength={300} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Pickups 1–7 December, invoice D-2231" /></div>
      </div>
      <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach the courier's bill" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Record payment
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
  );
}

/** Courier payments, newest first, by tab (pending / paid…) and partner. Approve / hold / pay from the payment itself. */
export function CourierPaymentsList({ partners }: { partners: CourierPartner[] }) {
  const [tab, setTab] = useState<string>('pending');
  const [partner, setPartner] = useState('');
  const params = useMemo(() => ({ tab, ...(partner ? { partner } : {}) }), [tab, partner]);
  const q = useInfiniteQuery({
    queryKey: courierKeys.payments(params),
    queryFn: ({ pageParam }) => listCourierPayments(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });
  const rows = q.data?.pages.flatMap((p) => p.requests) ?? [];
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Courier payments" className="flex flex-wrap gap-2">
        {COURIER_TABS.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => setTab(t.value)} className={pill(tab === t.value)}>{t.label}</button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-700">Courier partner
        <select className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" value={partner} onChange={(e) => setPartner(e.target.value)}>
          <option value="">All partners</option>
          {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load courier payments.')}</p>}
      {q.isSuccess && rows.length === 0 && <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">No courier payments here.</p>}
      {rows.length > 0 && (
        <div className={`overflow-x-auto rounded-xl border border-gray-200 bg-white ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr><th className="p-3">Payment</th><th className="p-3">Courier partner</th><th className="p-3">Recorded by</th><th className="p-3">Status</th><th className="p-3 text-right">Amount</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-3"><EntityLink type="payment" id={r.id} value={r.number} label="Payment number" className="font-medium text-gray-900" />
                    <span className="block text-xs text-gray-500">{formatDateIST(r.createdAt)}</span></td>
                  <td className="p-3">{r.payee?.name}</td>
                  <td className="p-3">{r.requestedBy} <span className="text-xs text-gray-500">· {r.teamLabel}</span></td>
                  <td className="p-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`}>{r.statusLabel}</span>
                    {r.status === 'paid' && r.payment?.reference && <span className="block text-xs text-gray-500">Ref {r.payment.reference}</span>}
                    <HoldLine hold={r.hold ?? null} className="mt-1" />
                  </td>
                  <td className="p-3 text-right font-semibold">{rupees(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/**
 * Courier partners (kept apart from suppliers): the list with what each is owed,
 * add / edit, and "Record payment". `canEdit` only shapes the screen — the server
 * decides (procurement, operations, admin manage; accounts views).
 */
export default function CourierPartners({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const [view, setView] = useState<'partners' | 'payments'>('partners');
  const [editing, setEditing] = useState<CourierPartner | 'new' | null>(null);
  const [recording, setRecording] = useState<CourierPartner | null>(null);
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [notice, setNotice] = useState('');
  const params = useMemo(() => ({ status }), [status]);
  const q = useInfiniteQuery({
    queryKey: courierKeys.list(params),
    queryFn: ({ pageParam }) => listCourierPartners(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    placeholderData: keepPreviousData,
  });
  const partners = q.data?.pages.flatMap((p) => p.partners) ?? [];
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: courierKeys.all }), qc.invalidateQueries({ queryKey: paymentKeys.all })]);

  if (editing) {
    return (
      <SupplierForm<CourierPartner> noun="courier partner" supplier={editing === 'new' ? undefined : editing} save={saveCourierPartner} qr={{ upload: uploadCourierQr, href: courierQrHref }}
        onDone={async (p) => { setEditing(null); setNotice(`Saved ${p.name}.`); await refresh(); }} onCancel={() => setEditing(null)} />
    );
  }
  if (recording) {
    return (
      <RecordCourierPayment partner={recording} onCancel={() => setRecording(null)}
        onDone={async (r) => { setRecording(null); setNotice(`Recorded ${r.number} — ${rupees(r.amount)} to ${r.payee.name}. It waits for accounts to approve.`); await refresh(); }} />
    );
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Courier partners view" className="flex flex-wrap gap-2">
        <button type="button" role="tab" aria-selected={view === 'partners'} onClick={() => setView('partners')} className={pill(view === 'partners')}>Partners</button>
        <button type="button" role="tab" aria-selected={view === 'payments'} onClick={() => setView('payments')} className={pill(view === 'payments')}>Payments</button>
      </div>
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {view === 'payments' ? <CourierPaymentsList partners={partners} /> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select aria-label="Show" className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="active">Active partners</option><option value="inactive">Inactive</option><option value="all">All</option>
            </select>
            {canEdit && (
              <button type="button" onClick={() => { setNotice(''); setEditing('new'); }} className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700">
                <Plus className="h-4 w-4" /> Add courier partner
              </button>
            )}
          </div>
          {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
          {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load courier partners.')}</p>}
          {q.isSuccess && partners.length === 0 && (
            <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
              <Truck className="mx-auto mb-2 h-6 w-6 text-gray-400" />No courier partners yet.{canEdit ? ' Add the couriers you pay (Delhivery, DTDC…).' : ''}
            </p>
          )}
          <ul className="space-y-2">
            {partners.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900">{p.name}{!p.active && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">Inactive</span>}</p>
                  <p className="text-sm text-gray-600">{courierPayLine(p) || 'Pay details not saved yet'}{p.phone ? ` · ${p.phone}` : ''}</p>
                  {p.bankChangedAt && <p className="mt-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Bank details changed {formatDateIST(p.bankChangedAt)}{p.bankChangedBy ? ` by ${p.bankChangedBy}` : ''}</p>}
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold text-gray-900">{rupees(p.totals?.outstanding ?? 0)}<span className="ml-1 text-xs font-normal text-gray-500">outstanding</span></p>
                  {!!p.totals && (
                    <p className="text-xs text-gray-500">
                      {rupees(p.totals.waiting)} waiting for accounts · {rupees(p.totals.approved)} approved{p.totals.onHold ? ` · ${rupees(p.totals.onHold)} on hold` : ''} · {rupees(p.totals.paid)} paid
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap justify-end gap-2">
                    {p.can.recordPayment && (
                      <button type="button" onClick={() => { setNotice(''); setRecording(p); }} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-800">Record payment</button>
                    )}
                    {p.can.edit && (
                      <>
                        <button type="button" onClick={() => { setNotice(''); setEditing(p); }} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                        <button type="button" onClick={async () => {
                          if (p.active && !window.confirm(`Hide ${p.name} from the list? Its payments stay as they are.`)) return;
                          try { await setCourierActive(p.id, !p.active); await refresh(); } catch (err) { setNotice(errorMessage(err, 'Could not change it.')); }
                        }} className="rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">{p.active ? 'Deactivate' : 'Reactivate'}</button>
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {q.hasNextPage && (
            <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
