'use client';

import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2, Pencil, Plus } from 'lucide-react';
import { useListParams } from '@/lib/hooks/useListParams';
import { ListClear, ListResultLine, ListSearch, ListSelect } from '@/components/panel/ListControls';
import { errorMessage } from './api';
import BankCodeField, { bankCodePayload, bankCodeProblem, kindOf, type BankCodeKind } from './BankCodeField';
import { payLine } from './SupplierPicker';
import { OwesBadge, SupplierCreditPanel } from './SupplierCredit';
import {
  createSupplier, listShipsFromCities, listSuppliers, revealAccountNumber, setSupplierActive, supplierKeys, updateSupplier,
  type Supplier, type SupplierInput,
} from './suppliers';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import RatingBadge from '@/components/supplierRatings/RatingBadge';
import RichTextBox from '@/components/ui/RichTextBox';
import CopyId from '@/components/ui/CopyId';

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';

const EMPTY: SupplierInput = {
  name: '', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: '', accountNumber: '', ifsc: '', swift: '', bankName: '' },
};

/** What the form edits — a supplier, or a courier partner (the same fields, components/payments/couriers.ts). */
type Party = Omit<Supplier, 'can' | 'credit' | 'rating'>;

const toInput = (s: Party): SupplierInput => ({
  name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, gstin: s.gstin, address: s.address, notes: s.notes,
  ...(s.shipsFromCity === undefined ? {} : { shipsFromCity: s.shipsFromCity }),
  payment: {
    method: s.payment.method, upiId: s.payment.upiId, accountName: s.payment.accountName,
    accountNumber: s.payment.accountNumber, ifsc: s.payment.ifsc, swift: s.payment.swift || '', bankName: s.payment.bankName,
  },
});

/** The city customers may read as "Partner warehouse, Delhi" — from the fixed list, never typed. */
function ShipsFromCity({ value, onChange }: { value: string; onChange: (city: string) => void }) {
  const cities = useQuery({ queryKey: supplierKeys.cities, queryFn: listShipsFromCities, staleTime: Infinity });
  return (
    <div className="sm:col-span-2">
      <label className={label} htmlFor="sup-ships-from">Ships from (city)</label>
      <select id="sup-ships-from" className={input} value={value} disabled={!cities.data} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not set</option>
        {(cities.data?.cities ?? [value].filter(Boolean)).map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <p className="mt-1 text-xs text-gray-600">
        {cities.isError ? 'Could not load the cities. Refresh to change it.' : 'Where their parcels leave from. Customers may see only this city, never the supplier. Leave it empty for a supplier outside India.'}
      </p>
    </div>
  );
}

/**
 * Add or edit one supplier — or, with `noun` and `save`, a courier partner (kept apart
 * from suppliers, same fields). The server checks every field again.
 */
export function SupplierForm<T extends Party = Supplier>({ supplier, onDone, onCancel, noun = 'supplier', save, qr }: {
  supplier?: T;
  onDone: (s: T) => void;
  onCancel: () => void;
  noun?: string;
  save?: (body: SupplierInput, id?: string) => Promise<T>;
  /** Courier partners: "QR code" as a way to pay — the picture is uploaded after the save. */
  qr?: { upload: (id: string, file: File, reason: string) => Promise<T>; href: (id: string, version?: string) => string };
}) {
  const [v, setV] = useState<SupplierInput>(supplier ? toInput(supplier) : EMPTY);
  const [codeKind, setCodeKind] = useState<BankCodeKind>(supplier ? kindOf(supplier.payment) : 'ifsc');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [qrFile, setQrFile] = useState<File | null>(null);
  // Saved, but the QR upload failed: "Save" again only uploads the picture (a new
  // partner is never created twice).
  const [savedId, setSavedId] = useState(supplier?.id || '');
  const [savedOnce, setSavedOnce] = useState(false);
  const isQr = v.payment.method === 'qr';
  const qrSaved = Boolean(supplier?.payment.hasQr);
  // Accounts edits without seeing the full account number: empty keeps the saved one.
  const hiddenAccount = Boolean(supplier && !supplier.payment.accountNumber && supplier.payment.accountMasked);
  const set = (k: keyof Omit<SupplierInput, 'payment' | 'reason'>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const setPay = (k: keyof SupplierInput['payment']) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, payment: { ...v.payment, [k]: e.target.value } });
  const bank = v.payment.method === 'bank';
  const code = bankCodePayload(codeKind, v.payment[codeKind]);
  // Adding the first details to an "add later" supplier is not a change (the server agrees).
  const bankEdited = !!supplier && supplier.payment.method !== 'none' && (
    v.payment.method !== supplier.payment.method || v.payment.upiId !== supplier.payment.upiId
    || (isQr && Boolean(qrFile) && qrSaved)
    || v.payment.accountNumber !== supplier.payment.accountNumber
    || (bank && (code.ifsc !== supplier.payment.ifsc || code.swift !== (supplier.payment.swift || ''))));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const codeProblem = bank ? bankCodeProblem(codeKind, v.payment[codeKind]) : '';
    if (codeProblem) { setError(codeProblem); return; }
    if (isQr && !qrFile && !qrSaved) { setError('Choose the picture of their QR code.'); return; }
    if (bankEdited && !savedOnce && !window.confirm(`You are changing where this ${noun} is paid. Did you confirm the new details with them by phone? Payments raised in the next 30 days will show a warning to accounts and the admin.`)) return;
    const body: SupplierInput = {
      ...v,
      ...(supplier ? { reason: reason.trim() } : {}),
      gstin: v.gstin.trim().toUpperCase(),
      payment: { ...v.payment, accountNumber: v.payment.accountNumber.replace(/\s+/g, ''), ...(bank ? code : { ifsc: '', swift: '' }) },
    };
    setBusy(true);
    let saved: T | null = null;
    try {
      if (!savedOnce) {
        saved = save
          ? await save(body, supplier?.id)
          : (supplier ? await updateSupplier(supplier.id, body) : await createSupplier(body)).supplier as unknown as T;
        setSavedId(saved.id);
      }
      const id = saved?.id || savedId;
      if (qr && isQr && qrFile) {
        try {
          saved = await qr.upload(id, qrFile, supplier ? reason.trim() : '');
        } catch (err) {
          setSavedOnce(true);
          setError(`Saved, but the QR picture did not upload: ${errorMessage(err, 'please try again')}. Press Save again to retry the picture.`);
          return;
        }
      }
      if (saved) onDone(saved);
    } catch (err) {
      setError(errorMessage(err, `Could not save the ${noun}. Please try again.`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={supplier ? `Edit ${noun}` : `Add ${noun}`} className="space-y-4 rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="text-base font-semibold text-gray-900">{supplier ? `Edit ${supplier.name}` : `Add a ${noun}`}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label} htmlFor="sup-name">{noun === 'supplier' ? 'Supplier' : 'Courier partner'} name</label>
          <input id="sup-name" className={input} required minLength={2} maxLength={120} value={v.name} onChange={set('name')} /></div>
        <div><label className={label} htmlFor="sup-contact">Contact person</label>
          <input id="sup-contact" className={input} maxLength={120} value={v.contactPerson} onChange={set('contactPerson')} /></div>
        <div><label className={label} htmlFor="sup-phone">Phone</label>
          <input id="sup-phone" className={input} inputMode="tel" maxLength={20} value={v.phone} onChange={set('phone')} /></div>
        <div><label className={label} htmlFor="sup-email">Email</label>
          <input id="sup-email" className={input} type="email" maxLength={160} value={v.email} onChange={set('email')} /></div>
        <div><label className={label} htmlFor="sup-gstin">GST number</label>
          <input id="sup-gstin" className={input} maxLength={15} value={v.gstin} onChange={set('gstin')} placeholder="Optional" autoCapitalize="characters" /></div>
        <div><label className={label} htmlFor="sup-address">Address</label>
          <input id="sup-address" className={input} maxLength={500} value={v.address} onChange={set('address')} /></div>
        {noun === 'supplier' && <ShipsFromCity value={v.shipsFromCity || ''} onChange={(shipsFromCity) => setV((x) => ({ ...x, shipsFromCity }))} />}
      </div>

      <div>
        <span className={label}>How we pay them</span>
        <div className="flex gap-2" role="radiogroup" aria-label={`${noun === 'supplier' ? 'Supplier' : 'Courier partner'} payment method`}>
          {(qr ? (['bank', 'upi', 'qr', 'none'] as const) : (['bank', 'upi', 'none'] as const)).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={v.payment.method === m} onClick={() => setV({ ...v, payment: { ...v.payment, method: m } })}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${v.payment.method === m ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-700'}`}>
              {m === 'upi' ? 'UPI' : m === 'qr' ? 'QR code' : m === 'none' ? 'Add later' : 'Bank transfer'}
            </button>
          ))}
        </div>
        {bank ? (
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <input aria-label="Account holder" className={input} required value={v.payment.accountName} onChange={setPay('accountName')} placeholder="Account holder name" />
            <input aria-label="Account number" className={input} required={!hiddenAccount} inputMode={codeKind === 'swift' ? 'text' : 'numeric'} value={v.payment.accountNumber} onChange={setPay('accountNumber')}
              placeholder={hiddenAccount ? `Saved: ${supplier!.payment.accountMasked} — leave empty to keep it` : codeKind === 'swift' ? 'Account number / IBAN' : 'Account number'} />
            <BankCodeField kind={codeKind} value={v.payment[codeKind]} onKind={setCodeKind} onChange={(x) => setV({ ...v, payment: { ...v.payment, [codeKind]: x } })} inputClass={input} />
            <input aria-label="Bank name" className={`${input} sm:self-end`} value={v.payment.bankName} onChange={setPay('bankName')} placeholder="Bank (optional)" />
          </div>
        ) : isQr ? (
          <div className="mt-2 space-y-2">
            {qrSaved && supplier && !qrFile && (
              // eslint-disable-next-line @next/next/no-img-element -- a private, signed-in picture streamed by our API
              <img src={qr?.href(supplier.id, String(supplier.updatedAt || ''))} alt={`${supplier.name} payment QR`} className="h-40 w-40 rounded-lg border border-gray-200 object-contain" />
            )}
            {qrFile && <p className="text-sm text-gray-700">New QR: {qrFile.name}</p>}
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
              {qrSaved || qrFile ? 'Change QR picture' : 'Upload their QR picture'}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="QR code picture"
                onChange={(e) => { setQrFile(e.target.files?.[0] || null); setError(''); }} />
            </label>
            <p className="text-sm text-gray-600">A photo or screenshot of their payment QR (JPG, PNG or WebP). Every payment recorded for them carries it, so the admin can scan and pay.</p>
          </div>
        ) : v.payment.method === 'none' ? (
          <p className="mt-2 text-sm text-gray-600">{noun === 'supplier' ? 'Fine for asking prices. Add bank or UPI details before raising a payment to this supplier.' : 'Payments can still be recorded; add bank or UPI details before the admin pays them together.'}</p>
        ) : (
          <div className="mt-2"><input aria-label="UPI ID" className={input} value={v.payment.upiId} onChange={setPay('upiId')} placeholder="UPI ID (optional — or attach their QR on each payment)" autoCapitalize="none" /></div>
        )}
        {bankEdited && (
          <p role="status" className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> You are changing where this {noun} is paid. Confirm the new details with them by phone first.
          </p>
        )}
      </div>

      <div><label className={label} htmlFor="sup-notes">Notes</label>
        <RichTextBox id="sup-notes" ariaLabel="Notes" compact maxLength={1000} value={v.notes} onChange={(notes) => setV((x) => ({ ...x, notes }))} placeholder="What they supply, payment terms…" /></div>

      {supplier && (
        <div><label className={label} htmlFor="sup-reason">Why the change</label>
          <input id="sup-reason" className={input} required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. phone number changed — confirmed with them" /></div>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save {noun}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
      </div>
    </form>
  );
}

/**
 * Accounts: "Show number" fetches the full account number once (the server logs who
 * looked). Kept only in this component — never cached, gone on "Hide" or reload.
 */
function RevealAccount({ supplierId }: { supplierId: string }) {
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function show() {
    setBusy(true);
    setError('');
    try {
      setNumber((await revealAccountNumber(supplierId)).accountNumber);
    } catch (err) {
      setError(errorMessage(err, 'Could not show the number.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      {number ? (
        <>
          <span className="font-mono tabular-nums text-gray-900" aria-label="Full account number">{number}</span>
          <CopyId value={number} label="Account number" />
          <button type="button" onClick={() => setNumber('')} className="text-xs text-blue-700 hover:underline">Hide</button>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={show} className="text-xs font-medium text-blue-700 hover:underline disabled:opacity-50"
          title="Your name is recorded each time you view it">
          {busy ? 'Showing…' : 'Show account number'}
        </button>
      )}
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </p>
  );
}

function SupplierCard({ s, onEdit }: { s: Supplier; onEdit: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCredit, setShowCredit] = useState(false);
  const ratings = `${usePathname()?.startsWith('/admin') ? '/admin' : '/team'}/supplier-ratings?tab=suppliers&supplier=${s.id}`;
  async function toggle() {
    setBusy(true);
    try { await setSupplierActive(s.id, !s.active); await qc.invalidateQueries({ queryKey: supplierKeys.all }); } catch (err) { setError(errorMessage(err, 'Could not change it.')); } finally { setBusy(false); }
  }
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-900">{s.name}{!s.active && <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-700">Inactive</span>}</p>
          <p className="text-sm text-gray-600">{[s.contactPerson, s.phone, s.email].filter(Boolean).join(' · ')}</p>
          <p className="text-sm text-gray-700">
            {payLine(s)}
          </p>
          {s.can.revealAccount && <RevealAccount supplierId={s.id} />}
          {s.gstin && <p className="text-xs text-gray-500">GST {s.gstin}</p>}
          {s.shipsFromCity && <p className="text-xs text-gray-500">Ships from {s.shipsFromCity}</p>}
          {s.rating && <Link href={ratings} title="See their ratings" className="mt-1 inline-block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><RatingBadge rating={s.rating} label /></Link>}
          <OwesBadge balances={s.credit} />
          {s.bankChangedAt && <p className="text-xs text-amber-700">Bank details changed {new Date(s.bankChangedAt).toLocaleDateString('en-IN')} by {s.bankChangedBy}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-expanded={showCredit} onClick={() => setShowCredit(!showCredit)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
            {showCredit ? 'Hide credit' : 'Credit'}
          </button>
        {s.can.edit && (
          <>
            <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
            <button type="button" disabled={busy} onClick={toggle} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">{s.active ? 'Mark inactive' : 'Reactivate'}</button>
          </>
        )}
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {showCredit && <SupplierCreditPanel supplierId={s.id} />}
    </li>
  );
}

const SORTS = [
  { value: 'name', label: 'Name A–Z' },
  { value: 'newest', label: 'Recently added' },
  { value: 'updated', label: 'Recently edited' },
];
const PAID_BY = [{ value: 'bank', label: 'Bank account' }, { value: 'upi', label: 'UPI' }, { value: 'none', label: 'Not added yet' }];
const STATUSES = ['active', 'inactive', 'all'] as const;

/**
 * Procurement and the admin keep the list; accounts reads it. The server does the
 * searching and filtering, so every page honours them.
 */
export default function SupplierDirectory({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  // Search, tab and filters live in the page address (the page wraps this in <Suspense>).
  const { values: v, set, clear } = useListParams({ q: '', status: 'active', method: '', changed: '', sort: 'name' });
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  const status = (STATUSES as readonly string[]).includes(v.status) ? v.status : 'active';
  const sort = SORTS.some((x) => x.value === v.sort) ? v.sort : 'name';
  const params: Record<string, string> = {
    status,
    ...(v.q ? { q: v.q } : {}),
    ...(v.method ? { method: v.method } : {}),
    ...(v.changed === 'recent' ? { changed: 'recent' } : {}),
    ...(sort !== 'name' ? { sort } : {}),
  };
  const filtered = !!(v.q || v.method || v.changed);
  const query = useInfiniteQuery({
    queryKey: supplierKeys.list(params),
    queryFn: ({ pageParam }) => listSuppliers(params, pageParam),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextAfter || undefined,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.pages.flatMap((p) => p.suppliers) ?? [];
  const summary = query.data?.pages[0]?.summary;
  const done = async () => { setEditing(null); await qc.invalidateQueries({ queryKey: supplierKeys.all }); };

  if (editing) {
    return <SupplierForm supplier={editing === 'new' ? undefined : editing} onDone={done} onCancel={() => setEditing(null)} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Supplier status" className="flex gap-2">
          {STATUSES.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={status === t} onClick={() => set({ status: t })}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${status === t ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}>
              {t === 'active' ? 'Active' : t === 'inactive' ? 'Inactive' : 'All'}
            </button>
          ))}
        </div>
        {canEdit && (
          <button type="button" onClick={() => setEditing('new')} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            <Plus className="h-4 w-4" /> Add supplier
          </button>
        )}
      </div>

      <div role="search" aria-label="Search and filter suppliers" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch value={v.q} onChange={(text) => set({ q: text.trim() })} label="Search suppliers"
            placeholder="Search name, contact, phone, GSTIN, UPI ID, IFSC, bank, last 4 account digits" />
          <ListSelect label="Paid by" value={v.method} onChange={(m) => set({ method: m })} options={PAID_BY} allLabel="Bank or UPI" />
          <ListSelect label="Bank details" value={v.changed} onChange={(c) => set({ changed: c })}
            options={[{ value: 'recent', label: 'Changed in the last 30 days' }]} allLabel="Any bank details" />
          <ListSelect label="Sort" value={sort} onChange={(x) => set({ sort: x })} options={SORTS} />
        </div>
        <div className="flex min-h-[1.75rem] flex-wrap items-center justify-between gap-2">
          {summary ? <ListResultLine count={summary.count} capped={summary.capped} noun={['supplier', 'suppliers']} /> : <span />}
          {filtered && <ListClear onClear={() => clear(['status', 'sort'])} />}
        </div>
      </div>

      {query.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {query.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMessage(query.error, 'Could not load suppliers.')}</p>}
      {query.isSuccess && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
          {filtered ? 'No supplier matches — try fewer words or clear the filters.' : status === 'inactive' ? 'No inactive suppliers.' : 'No suppliers saved yet.'}
        </p>
      )}
      <ul className={`space-y-3 ${query.isPlaceholderData ? 'opacity-60' : ''}`}>{rows.map((s) => <SupplierCard key={s.id} s={s} onEdit={() => setEditing(s)} />)}</ul>
      {query.hasNextPage && (
        <button type="button" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {query.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </div>
  );
}
