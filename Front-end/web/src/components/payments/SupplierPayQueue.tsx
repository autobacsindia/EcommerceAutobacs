'use client';

import EntityLink from '@/components/ui/EntityLink';
import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronLeft, Loader2, Paperclip } from 'lucide-react';
import { STATUS_TONE, errorMessage, fileHref, paymentKeys, postForm, rupees, toLocalInput, fromLocalInput, type PaymentRequest } from './api';
import { DealLine } from './DealSummary';
import FilePicker from './FilePicker';
import HoldLine from './HoldLine';
import { PayLaterLine } from './SupplierPayLater';
import { useSlipReader } from './slipReader';
import SlipReadStatus, { SlipFieldTag } from './SlipReadStatus';
import PayProofCheck, { payProofAllows, payProofState } from './PayProofCheck';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import { getPayGroup, listPayGroups, payQueueKeys, sumRupees } from './suppliers';
import { formatDateIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { ListClear, ListResultLine, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { DateTimeField } from '@/components/ui/DateField';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Waiting longest first' },
  { value: 'total_desc', label: 'Most to pay first' },
  { value: 'count_desc', label: 'Most payments first' },
  { value: 'name', label: 'Supplier name A–Z' },
];
const PAID_TO = [{ value: 'bank', label: 'Bank account' }, { value: 'upi', label: 'UPI' }];

type GroupData = Awaited<ReturnType<typeof getPayGroup>>;

/** A fresh key per Pay click: sent again on a retry, it records nothing twice (the server answers with that payment). */
const newClickKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

/**
 * One payee's approved payments: tick some, pay them in one transfer. Suppliers by
 * default; the courier queue passes its own `load` / `queryKey` / wording.
 */
/**
 * Paid by QR (no UPI ID — e.g. a courier partner's saved QR): the picture to scan.
 * The server only lets one transfer cover payments with the same saved QR, so the
 * first ticked payment's QR is the one for all of them.
 */
function ScanQr({ rows }: { rows: PaymentRequest[] }) {
  const r = rows.find((x) => x.payee?.method === 'upi' && !x.payee?.upiId && x.files?.some((f) => f.kind === 'qr'));
  const f = r?.files.find((x) => x.kind === 'qr');
  if (!r || !f) return null;
  return (
    <div className="flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- a private picture streamed by our API */}
      <img src={fileHref(r.id, f.id)} alt={`${r.payee.name} payment QR`} className="h-40 w-40 rounded-lg border border-gray-200 bg-white object-contain" />
      <p className="text-sm text-gray-700">Scan this QR to pay <strong>{r.payee.name}</strong>.</p>
    </div>
  );
}

export function GroupDetail({
  id, canPay, onBack, load = getPayGroup, queryKey = payQueueKeys.group(id), backLabel = 'All suppliers', noun = 'supplier',
}: {
  id: string; canPay: boolean; onBack: () => void;
  load?: (id: string) => Promise<GroupData>; queryKey?: readonly unknown[]; backLabel?: string; noun?: string;
}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey, queryFn: () => load(id), retry: false });
  // One key per intended transfer: kept while retrying the same ticked set, new after a success.
  const clickKey = useRef<{ key: string; ids: string } | null>(null);
  const rows = useMemo(() => q.data?.group.requests ?? [], [q.data]);
  const [ticked, setTicked] = useState<string[]>([]);
  const [method, setMethod] = useState<'bank' | 'upi' | 'razorpay' | 'other'>('bank');
  const [reference, setReference] = useState('');
  const [at, setAt] = useState(toLocalInput());
  const [proof, setProof] = useState<File[]>([]);
  const [proofReason, setProofReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const chosen = rows.filter((r) => ticked.includes(r.id));
  const total = sumRupees(chosen.map((r) => r.amount));
  // A held payment cannot be paid until accounts or the admin releases it (the
  // server refuses it too): it is listed, with why, but cannot be ticked.
  const ready = rows.filter((r) => r.status !== 'on_hold');
  const heldCount = rows.length - ready.length;
  const allTicked = ready.length > 0 && ready.every((r) => ticked.includes(r.id));
  // The payment screenshot is read as it is attached; the boxes fill in to be checked.
  const slip = useSlipReader({
    files: proof,
    onRead: (f) => {
      if (f.reference) setReference((now) => now.trim() || f.reference);
      if (f.transactionAt && new Date(f.transactionAt).getTime() <= Date.now()) setAt(toLocalInput(f.transactionAt));
    },
  });

  // The screenshot must show exactly the ticked total (checked again by the server).
  const proofCheck = payProofState({ slip, hasFiles: proof.length > 0, expectedAmount: total });
  const proofOk = payProofAllows(proofCheck, proofReason);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!chosen.length) { setError('Tick the payments you are paying.'); return; }
    if (!proofOk) return;
    if (!window.confirm(`Record ONE transfer of ${rupees(total)} to ${q.data?.group.name} for ${chosen.length} payment${chosen.length === 1 ? '' : 's'}?`)) return;
    const form = new FormData();
    const ids = JSON.stringify(chosen.map((r) => r.id));
    if (!clickKey.current || clickKey.current.ids !== ids) clickKey.current = { key: newClickKey(), ids };
    form.append('ids', ids);
    form.append('batchKey', clickKey.current.key);
    form.append('expectedTotal', String(total));
    form.append('method', method);
    form.append('reference', reference.trim());
    form.append('transactionAt', fromLocalInput(at));
    if (slip.token) form.append('slipRead', slip.token);
    if (proofCheck.kind === 'reason') form.append('proofReason', proofReason.trim());
    for (const f of proof) form.append('proof', f);
    setBusy(true);
    try {
      await postForm('/payment-requests/pay-batch', form);
      setDone(`Recorded ${rupees(total)} for ${chosen.length} payment${chosen.length === 1 ? '' : 's'}.`);
      setTicked([]); setReference(''); setProof([]); setProofReason('');
      clickKey.current = null;
      await qc.invalidateQueries({ queryKey: paymentKeys.all });
    } catch (err) {
      setError(errorMessage(err, 'Could not record the payment. Refresh and try again.'));
      await qc.invalidateQueries({ queryKey });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"><ChevronLeft className="h-4 w-4" /> {backLabel}</button>
      {done && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{done}</p>}
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">{errorMessage(q.error, `Nothing left to pay this ${noun}.`)}</p>}
      {q.isSuccess && (
        <>
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{q.data.group.name}</h2>
            <p className="text-sm text-gray-600">{q.data.group.destination} · {ready.length} to pay · {rupees(q.data.group.total)}</p>
            {heldCount > 0 && (
              <p className="mt-1 inline-flex rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">
                {heldCount} on hold · {rupees(q.data.group.onHoldTotal ?? 0)} — not in the total; release the hold to pay
              </p>
            )}
          </div>
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="p-3">{canPay && <input type="checkbox" aria-label="Tick all" checked={allTicked} onChange={(e) => setTicked(e.target.checked ? ready.map((r) => r.id) : [])} />}</th>
                  <th className="p-3">Request</th><th className="p-3">Order · item</th><th className="p-3">Customer</th><th className="p-3">Status</th><th className="p-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r) => (
                  <tr key={r.id} className={ticked.includes(r.id) ? 'bg-blue-50' : r.status === 'on_hold' ? 'bg-orange-50/60' : ''}>
                    <td className="p-3">{canPay && <input type="checkbox" aria-label={`Pay ${r.number}`} checked={ticked.includes(r.id)}
                      disabled={r.status === 'on_hold'} title={r.status === 'on_hold' ? 'On hold — release the hold to pay it' : undefined}
                      onChange={(e) => setTicked(e.target.checked ? [...ticked, r.id] : ticked.filter((x) => x !== r.id))} />}</td>
                    <td className="p-3"><EntityLink type="payment" id={r.id} value={r.number} label="Payment number" className="font-medium text-gray-900" /><span className="block text-xs text-gray-500">{formatDateIST(r.createdAt)} · {r.requestedBy}</span>
                      {r.bankNotice && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Bank details changed recently</span>}</td>
                    <td className="p-3">
                      {r.order?.number && <EntityLink type="order" id={r.order.id} value={r.order.number} label="Order number" />}
                      {r.order?.number ? ' · ' : ''}{r.courierPartner ? 'Courier charges' : r.itemNames.length ? r.itemNames.join(', ') : 'Stock / not for one order'}{r.deal && <DealLine d={r.deal} />}
                    </td>
                    <td className="p-3">{r.customer?.name}</td>
                    <td className="p-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[r.status]}`}>{r.statusLabel}</span>
                      <HoldLine hold={r.hold ?? (r.status === 'on_hold' ? { note: r.decisionNote, byName: '', role: '', at: null } : null)} className="mt-1" />
                      <PayLaterLine payLater={r.payLater} className="mt-1" />
                    </td>
                    <td className="p-3 text-right font-semibold">{rupees(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canPay && (
            <form onSubmit={pay} aria-label="Pay ticked payments" className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
              <ScanQr rows={chosen} />
              <p className="text-sm text-gray-800">Ticked: <strong>{chosen.length}</strong> · Total to send: <strong className="text-lg">{rupees(total)}</strong></p>
              <p className="text-xs text-gray-500">Send this amount in one transfer from the company bank / Razorpay, then record it. Unticked payments stay here for later.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label className={label} htmlFor="pb-method">Paid by</label>
                  <select id="pb-method" className={input} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                    <option value="bank">Bank transfer</option><option value="upi">UPI</option><option value="card">Card</option><option value="razorpay">Razorpay payout</option><option value="other">Other</option>
                  </select></div>
                <div><label className={label} htmlFor="pb-ref">Reference (UTR / payout ID) — optional<SlipFieldTag source={slip.tag('reference', reference)} /></label>
                  <input id="pb-ref" className={input} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></div>
                <div className="sm:col-span-2"><label className={label} htmlFor="pb-at">Transaction date &amp; time (when the money was sent)<SlipFieldTag source={slip.tag('transactionAt', at)} /></label>
                  <DateTimeField id="pb-at" className={input} required max={toLocalInput()} value={at} onChange={(v) => setAt(v)} /></div>
              </div>
              <FilePicker files={proof} onChange={setProof} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF} label="Attach payment screenshots" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
              <SlipReadStatus slip={slip} expectedAmount={chosen.length ? total : undefined} />
              {chosen.length > 0 && <PayProofCheck state={proofCheck} expectedAmount={total} reason={proofReason} onReason={setProofReason} />}
              {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              <button type="submit" disabled={busy || !chosen.length || !proofOk} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Record payment of {rupees(total)}
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Approved supplier payments, one row per supplier account with the total to
 * pay. The admin opens one, ticks what to pay now, and records one transfer.
 * Search / "Paid to" / sort are done by the server and kept in the page address
 * (the page wraps this in <Suspense>); a found supplier shows ALL it is owed.
 */
export default function SupplierPayQueue({ canPay }: { canPay: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const { values: v, set, clear } = useListParams({ q: '', method: '', sort: 'newest' });
  const sort = SORTS.some((x) => x.value === v.sort) ? v.sort : 'newest';
  const params: Record<string, string> = {
    ...(v.q ? { q: v.q } : {}),
    ...(v.method ? { method: v.method } : {}),
    ...(sort !== 'newest' ? { sort } : {}),
  };
  const filtered = !!(v.q || v.method);
  const q = useQuery({
    queryKey: payQueueKeys.groups(params),
    queryFn: () => listPayGroups(params),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  if (open) return <GroupDetail id={open} canPay={canPay} onBack={() => setOpen(null)} />;
  const groups = q.data?.groups ?? [];
  const summary = q.data?.summary;
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500">
        Rupee payments only. A supplier bill in another currency (THB, USD…) is paid on its own from Payments, where you record the rupees the bank debited — or the amount sent, if it was paid from a foreign account.
      </p>
      <div role="search" aria-label="Search supplier payments" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch value={v.q} onChange={(text) => set({ q: text.trim() })} label="Search suppliers to pay"
            placeholder="Search supplier, UPI ID, bank, account digits, PR or order no., amount" />
          <ListSelect label="Paid to" value={v.method} onChange={(m) => set({ method: m })} options={PAID_TO} allLabel="Bank or UPI" />
          <ListSelect label="Sort" value={sort} onChange={(x) => set({ sort: x })} options={SORTS} />
        </div>
        <div className="flex min-h-[1.75rem] flex-wrap items-center justify-between gap-2">
          {summary
            ? (
              <span className="flex flex-wrap items-center gap-2">
                <ListResultLine count={summary.count} capped={false} total={summary.total} noun={['supplier', 'suppliers']} formatTotal={rupees} />
                {!!summary.onHoldTotal && <span className="text-xs font-semibold text-orange-800">+ {rupees(summary.onHoldTotal)} on hold (not counted)</span>}
              </span>
            )
            : <span />}
          {filtered && <ListClear onClear={() => clear(['sort'])} />}
        </div>
      </div>
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(q.error, 'Could not load supplier payments.')}</p>}
      {q.isSuccess && groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
          {filtered ? 'No supplier to pay matches — try fewer words or clear the search.' : 'No approved supplier payments to pay.'}
        </p>
      )}
      {q.data?.truncated && <p className="text-xs text-amber-700">Showing the oldest 500 supplier payments — pay some to see the rest.</p>}
      <ul className={`space-y-2 ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
        {groups.map((g) => (
          <li key={g.id}>
            <button type="button" onClick={() => setOpen(g.id)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white p-4 text-left hover:border-blue-300 hover:bg-blue-50/40">
              <span className="min-w-0">
                <span className="block font-semibold text-gray-900">{g.name}</span>
                <span className="block text-sm text-gray-600">{g.destination}</span>
                {g.bankNotice && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3 w-3" /> Bank details changed recently</span>}
              </span>
              <span className="text-right">
                <span className="block text-lg font-bold text-gray-900">{rupees(g.total)}<span className="sr-only"> to pay</span></span>
                <span className="block text-xs text-gray-500">{g.count - g.onHold} to pay</span>
                {g.onHold > 0 && (
                  <span className="mt-1 inline-flex rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">
                    {g.onHold} on hold{g.onHoldTotal ? ` · ${rupees(g.onHoldTotal)}` : ''}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
