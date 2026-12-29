'use client';

/**
 * Changing an out-of-stock product on an order, after the customer agreed.
 *   "Roof rail X is out of stock" → customer says yes on the phone → Roof rail Y
 * The Marketing head makes the change; every team that may open the order reads the
 * history. Every amount shown is the server's (Back-end services/productChangeService.js):
 * this screen sends a choice, never a price, and sends back the difference it showed so
 * the server can refuse when that is no longer right.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Loader2, Paperclip, RefreshCw, Search, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { postForm } from '@/lib/postForm';
import { formatDateTimeIST } from '@/lib/datetime';
import { MAX_ATTACHMENTS, PHOTO_OR_PDF } from '@/lib/attachments';
import FilePicker from '@/components/payments/FilePicker';
import { extraKeys } from '@/components/payments/extras/api';
import { priceCorrectionKeys, productChangeKeys, staffKeys } from '@/hooks/queries/keys';
import { errorMessage, rupees, type SalesProduct } from '@/components/staff/sales/types';

type Side = { productId: string | null; variantId: string | null; name: string; image: string; quantity: number };
export type ProductChange = {
  id: string; lineId: string; from: Side; to: Side; by: string; at: string;
  agreement: { how: string; howLabel: string; at: string; note: string; proof: { id: string; name: string; contentType: string }[] };
  /** null for teams that see no selling prices. */
  money: { old: number; new: number; difference: number; settlement: string; extraSequence: number | null } | null;
  moneyStatus: string;
  absorbReason: string;
  waitingForPayment: boolean;
  undone: { by: string; at: string; reason: string } | null;
  canSettle: boolean;
};
type ChangesView = {
  changes: ProductChange[];
  changeable: { lineId: string; name: string; quantity: number }[];
  invoiceNeedsReplacing: boolean;
  agreementChannels: { value: string; label: string }[];
};
type Preview = {
  old: { name: string; quantity: number; amount: number };
  next: { name: string; quantity: number; unitPrice: number; amount: number };
  difference: number; settlement: string; canAbsorb: boolean;
  orderTotal: { now: number; after: number }; notes: string[];
};

const MIN_REASON = 5; // the server's MIN_REASON_CHARS (config/productChange.js)
const field = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
const secondary = `${btn} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;

const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
/** "Now", as a datetime-local value in the person's own time. */
const localNow = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
export const differenceText = (n: number) => (n > 0 ? `${rupees(n)} more to pay` : n < 0 ? `${rupees(-n)} to go back` : 'No difference');
/** A saved change. Nobody may read "more to pay" for money the customer does not owe (given away, or taken back). */
const changeMoneyText = (c: ProductChange) => {
  const { old, new: now, difference, settlement } = c.money!;
  const amounts = `${rupees(old)} → ${rupees(now)}`;
  if (c.undone) return amounts;
  const words = settlement === 'absorbed' ? `${rupees(difference)} given away` : differenceText(difference);
  return [amounts, words, c.moneyStatus].filter(Boolean).join(' · ');
};

function useSettled<T>(value: T, ms = 350) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function ChangeProductDialog({ orderId, line, channels, onClose, onSaved }: {
  orderId: string;
  line: { lineId: string; name: string; quantity: number };
  channels: { value: string; label: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const clientKey = useRef(newKey()); // one dialog = one change, however often Confirm is pressed
  const [text, setText] = useState('');
  const [product, setProduct] = useState<SalesProduct | null>(null);
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [absorb, setAbsorb] = useState(false);
  const [reason, setReason] = useState('');
  const [how, setHow] = useState('');
  const [when, setWhen] = useState(localNow);
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');

  const base = `/staff/work/orders/${orderId}/lines/${line.lineId}/change-product`;
  const q = useSettled(text.trim());
  const search = useQuery({
    queryKey: productChangeKeys.search(q),
    queryFn: () => apiClient.get<{ products: SalesProduct[] }>(`/staff/work/change-product/search?q=${encodeURIComponent(q)}`),
    enabled: !product && q.length >= 2,
    staleTime: 30_000,
  });

  const needsVariant = !!product?.variants.length && !variantId;
  const wanted = product && !needsVariant && /^[1-9]\d{0,2}$/.test(quantity)
    ? { product: product.id, variantId: variantId || null, quantity: Number(quantity), absorb } : null;
  const asked = useSettled(wanted ? JSON.stringify(wanted) : '', 250);
  const preview = useQuery({
    queryKey: [...productChangeKeys.forOrder(orderId), 'preview', line.lineId, asked],
    queryFn: () => apiClient.post<{ preview: Preview }>(`${base}/preview`, JSON.parse(asked)),
    enabled: !!asked,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  // Only ever the answer to what is on the screen now.
  const p = wanted && asked === JSON.stringify(wanted) && !preview.isFetching && !preview.isError ? preview.data?.preview : undefined;
  const reasonMissing = absorb && !!p && p.difference > 0 && reason.trim().length < MIN_REASON;

  const save = useMutation({
    mutationFn: () => {
      const form = new FormData();
      const send: Record<string, string> = {
        product: wanted!.product, quantity: String(wanted!.quantity), expectedDifference: String(p!.difference),
        agreedHow: how, agreedAt: new Date(when).toISOString(), clientKey: clientKey.current,
        ...(variantId ? { variantId } : {}), ...(note.trim() ? { agreedNote: note.trim() } : {}),
        ...(absorb ? { absorb: 'true', absorbReason: reason.trim() } : {}),
      };
      for (const [k, v] of Object.entries(send)) form.append(k, v);
      for (const f of files) form.append('proof', f, f.name);
      return postForm(base, form, 'POST');
    },
    onSuccess: onSaved,
    onError: (e) => { setError(errorMessage(e, 'Could not save. Check your connection and try again.')); void preview.refetch(); },
  });
  const ready = !!p && !!how && !!when && !reasonMissing && !save.isPending;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Change product">
      <form className="w-full max-w-xl space-y-4 rounded-xl bg-white p-5 text-sm shadow-xl"
        onSubmit={(e) => { e.preventDefault(); if (ready) { setError(''); save.mutate(); } }}>
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-gray-900">Change product</h3>
          <button type="button" onClick={onClose} disabled={save.isPending} aria-label="Close" className="text-gray-500 hover:text-gray-800 disabled:opacity-40"><X className="h-5 w-5" /></button>
        </div>
        <p className="rounded-lg bg-gray-50 p-3 text-gray-800">Out of stock: <strong>{line.name}</strong> × {line.quantity}</p>

        <div className="space-y-2">
          <p className="font-medium text-gray-700">New product</p>
          {product ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
              <span className="font-medium text-gray-900">{product.name}</span>
              <button type="button" className={secondary} disabled={save.isPending} onClick={() => { setProduct(null); setVariantId(''); setError(''); }}>Choose another</button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
                <input className={`${field} pl-8`} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoFocus
                  aria-label="Search the new product" placeholder="Product name or SKU" />
              </div>
              {q.length >= 2 && (
                <div role="listbox" aria-label="Matching products" className="max-h-60 overflow-y-auto rounded-lg border border-gray-200">
                  {search.isPending ? <p className="px-3 py-2 text-gray-500">Searching…</p>
                    : search.isError ? <p role="alert" className="px-3 py-2 text-red-700">{errorMessage(search.error, 'Could not search products.')}</p>
                      : !search.data.products.length ? <p className="px-3 py-2 text-gray-500">No product matches “{q}”.</p>
                        : search.data.products.map((x) => (
                          <button key={x.id} type="button" role="option" aria-selected={false} disabled={!x.available}
                            onClick={() => { setProduct(x); setVariantId(''); }}
                            className="flex w-full items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 text-left last:border-0 hover:bg-blue-50 disabled:opacity-50">
                            <span className="text-gray-900">{x.name}{x.sku && <span className="text-xs text-gray-500"> · {x.sku}</span>}</span>
                            <span className="shrink-0 text-gray-700">{!x.available ? 'Out of stock' : x.variants.length ? 'Choose option' : rupees(x.price)}</span>
                          </button>
                        ))}
                </div>
              )}
            </>
          )}
          {product && (
            <div className="flex flex-wrap gap-3">
              {product.variants.length > 0 && (
                <label className="min-w-[12rem] flex-1">
                  <span className="mb-1 block font-medium text-gray-700">Option</span>
                  <select className={field} value={variantId} onChange={(e) => setVariantId(e.target.value)}>
                    <option value="">Choose…</option>
                    {product.variants.map((v) => <option key={v.id} value={v.id} disabled={!v.available}>{v.label} — {v.available ? rupees(v.price) : 'out of stock'}</option>)}
                  </select>
                </label>
              )}
              <label className="w-28">
                <span className="mb-1 block font-medium text-gray-700">Quantity</span>
                <input className={field} type="number" min={1} max={100} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </label>
            </div>
          )}
        </div>

        {wanted && (
          <div className="rounded-lg border border-gray-200 p-3" aria-live="polite">
            {preview.isError && !preview.isFetching ? <p role="alert" className="text-red-700">{errorMessage(preview.error, 'Could not work out the amounts.')}</p>
              : !p ? <p className="flex items-center gap-2 text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Working out the amounts…</p>
                : (
                  <>
                    <dl className="grid grid-cols-3 gap-2 text-center">
                      <div><dt className="text-xs text-gray-500">Old amount</dt><dd className="font-semibold text-gray-900">{rupees(p.old.amount)}</dd></div>
                      <div><dt className="text-xs text-gray-500">New amount</dt><dd className="font-semibold text-gray-900">{rupees(p.next.amount)}</dd></div>
                      <div><dt className="text-xs text-gray-500">Difference</dt><dd className="font-semibold text-gray-900">{differenceText(p.difference)}</dd></div>
                    </dl>
                    <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-gray-700">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                  </>
                )}
          </div>
        )}
        {(p?.canAbsorb || absorb) && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-gray-800">
              <input type="checkbox" checked={absorb} onChange={(e) => setAbsorb(e.target.checked)} /> Give the new product at the old price
            </label>
            {absorb && (
              <label className="block">
                <span className="mb-1 block font-medium text-gray-700">Why? (Accounts and the admin will see this)</span>
                <textarea className={field} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
          </div>
        )}

        <fieldset className="space-y-3 border-t border-gray-200 pt-3">
          <legend className="sr-only">The customer&rsquo;s agreement</legend>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-[10rem] flex-1">
              <span className="mb-1 block font-medium text-gray-700">How did the customer agree?</span>
              <select className={field} value={how} onChange={(e) => setHow(e.target.value)} required>
                <option value="">Choose…</option>
                {channels.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </label>
            <label className="min-w-[10rem] flex-1">
              <span className="mb-1 block font-medium text-gray-700">When?</span>
              <input className={field} type="datetime-local" value={when} max={localNow()} onChange={(e) => setWhen(e.target.value)} required />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block font-medium text-gray-700">Note (optional)</span>
            <input className={field} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <FilePicker files={files} onChange={setFiles} max={MAX_ATTACHMENTS} accept={PHOTO_OR_PDF}
            label="Attach screenshot (optional)" icon={<Paperclip className="h-4 w-4" />} onError={setError} />
        </fieldset>

        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={save.isPending} className="rounded-lg px-3 py-2 text-gray-700 hover:bg-gray-100 disabled:opacity-40">Cancel</button>
          <button type="submit" disabled={!ready} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Change product
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/** The customer will not pay the difference: give it at the old price, or go back to the old product. */
function SettleForm({ orderId, change, onDone }: { orderId: string; change: ProductChange; onDone: () => void }) {
  const [action, setAction] = useState<'absorb' | 'undo' | null>(null);
  const [reason, setReason] = useState('');
  const settle = useMutation({
    mutationFn: () => apiClient.post(`/staff/orders/${orderId}/product-changes/${change.id}/settle`, { action, reason: reason.trim() }),
    onSuccess: onDone,
  });
  if (!action) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-600">Customer will not pay the difference?</span>
        <button type="button" className={secondary} onClick={() => setAction('absorb')}>Give at the old price</button>
        <button type="button" className={secondary} onClick={() => setAction('undo')}>Take the change back</button>
      </div>
    );
  }
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); settle.mutate(); }}>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-gray-700">
          {action === 'absorb' ? 'Why does the customer get it at the old price? (Accounts and the admin will see this)' : 'Why is the change taken back?'}
        </span>
        <textarea className={field} rows={2} maxLength={500} required value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {settle.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(settle.error, 'Could not save. Please try again.')}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={settle.isPending || reason.trim().length < MIN_REASON} className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}>
          {action === 'absorb' ? 'Give at the old price' : 'Take the change back'}
        </button>
        <button type="button" className={secondary} disabled={settle.isPending} onClick={() => setAction(null)}>Cancel</button>
      </div>
    </form>
  );
}

const side = (s: Side) => `${s.name}${s.quantity > 1 ? ` × ${s.quantity}` : ''}`;

export default function ProductChanges({ orderId, onChanged }: { orderId: string; onChanged?: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<ChangesView['changeable'][number] | null>(null);
  const query = useQuery({
    queryKey: productChangeKeys.forOrder(orderId),
    queryFn: () => apiClient.get<ChangesView>(`/staff/orders/${orderId}/product-changes`),
  });
  const refresh = () => {
    setOpen(null);
    for (const queryKey of [productChangeKeys.forOrder(orderId), priceCorrectionKeys.forOrder(orderId), extraKeys.all, staffKeys.orders()]) {
      void qc.invalidateQueries({ queryKey });
    }
    onChanged?.();
  };
  // Not allowed, an older server, or nothing to show: render nothing.
  if (query.isError || !Array.isArray(query.data?.changes)) return null;
  const { changes, changeable, invoiceNeedsReplacing, agreementChannels } = query.data;
  if (!changes.length && !changeable.length) return null;

  return (
    <section aria-label="Product changes" className="space-y-3 text-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Product changes</p>
      {changeable.map((l) => (
        <div key={l.lineId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pink-200 bg-pink-50 p-3">
          <span className="text-gray-900"><strong>{l.name}</strong> is out of stock. Did the customer agree to another product?</span>
          <button type="button" className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => setOpen(l)}><RefreshCw className="h-3.5 w-3.5" /> Change product</button>
        </div>
      ))}
      {invoiceNeedsReplacing && (
        <p role="note" className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">The GST invoice on this order still shows the old product. Accounts must upload a corrected one.</p>
      )}
      {changes.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {changes.map((c) => (
            <li key={c.id} className="space-y-1.5 p-3">
              <p className={`flex flex-wrap items-center gap-1.5 text-gray-900 ${c.undone ? 'line-through opacity-60' : ''}`}>
                {side(c.from)} <ArrowRight className="h-3.5 w-3.5" aria-label="changed to" /> <strong>{side(c.to)}</strong>
              </p>
              <p className="text-xs text-gray-600">
                Changed by {c.by}, {formatDateTimeIST(c.at)}. Customer agreed ({c.agreement.howLabel}) on {formatDateTimeIST(c.agreement.at)}{c.agreement.note && `: “${c.agreement.note}”`}
                {c.agreement.proof.map((f, i) => (
                  <a key={f.id} className="ml-2 font-medium text-blue-700 underline" target="_blank" rel="noopener noreferrer"
                    href={`/api/v1/staff/orders/${orderId}/product-changes/${c.id}/proof/${f.id}`}>Screenshot {i + 1}</a>
                ))}
              </p>
              {c.money && (
                <p className="text-xs text-gray-800">
                  {changeMoneyText(c)}
                </p>
              )}
              {c.absorbReason && <p className="text-xs text-gray-800">Reason for the old price: “{c.absorbReason}”</p>}
              {c.waitingForPayment && <p role="status" className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900">Do not buy or send this product yet. The customer still has to pay the difference.</p>}
              {c.undone && <p className="text-xs text-gray-600">Taken back by {c.undone.by}, {formatDateTimeIST(c.undone.at)}: “{c.undone.reason}”</p>}
              {c.canSettle && <SettleForm orderId={orderId} change={c} onDone={refresh} />}
            </li>
          ))}
        </ul>
      )}
      {open && <ChangeProductDialog orderId={orderId} line={open} channels={agreementChannels} onClose={() => setOpen(null)} onSaved={refresh} />}
    </section>
  );
}
