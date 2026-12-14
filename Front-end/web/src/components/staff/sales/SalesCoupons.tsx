'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Loader2, Search, X } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateIST } from '@/lib/datetime';
import { errorMessage, rupees, type SalesProduct } from './types';

/*
  GTM one-time coupons (backend: services/salesCouponService.js).

  The salesperson picks products and a discount; the SERVER checks the 10% rule,
  the products and the expiry, and makes the code. This screen never works out a
  price: what the customer pays is decided at checkout by the server, like any coupon.
*/

export type SalesCouponStatus = 'unused' | 'waiting' | 'used' | 'expired' | 'stopped';
export type SalesCoupon = {
  id: string;
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  expiresAt: string | null;
  createdAt: string;
  status: SalesCouponStatus;
  order: { id: string; number: string; total: number; paymentStatus: string } | null;
  products: { id: string; name: string; slug: string }[];
};
type ListPage = {
  coupons: SalesCoupon[];
  nextCursor: string | null;
  rules: { maxPercent: number; maxProducts: number; maxExpiryDays: number };
};

const DEFAULT_RULES = { maxPercent: 10, maxProducts: 20, maxExpiryDays: 180 };

const STATUS: Record<SalesCouponStatus, { label: string; cls: string }> = {
  unused: { label: 'Not used yet', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  waiting: { label: 'Order placed, waiting for payment', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  used: { label: 'Used', cls: 'bg-green-50 text-green-800 border-green-200' },
  expired: { label: 'Expired', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  stopped: { label: 'Switched off', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
};

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';

export const discountText = (c: { type: 'percentage' | 'fixed'; value: number }) =>
  c.type === 'percentage' ? `${c.value}% off` : `${rupees(c.value)} off`;

/** The message the salesperson sends the customer (WhatsApp / SMS). */
export function customerMessage(c: SalesCoupon): string {
  const names = c.products.map((p) => p.name).join(', ');
  const until = c.expiresAt ? ` Valid till ${formatDateIST(c.expiresAt)}.` : '';
  return `Your Autobacs coupon: ${c.code} — ${discountText(c)} on ${names}. `
    + `Add ${c.products.length > 1 ? 'them' : 'it'} to your cart on autobacsindia.com and enter the code at checkout. One-time use.${until}`;
}

/** "2026-12-20" (the date box) → end of that day in India, as the server expects. */
export const endOfDayIST = (ymd: string) => `${ymd}T23:59:59+05:30`;

function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {});
      }}
      className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      {done ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? 'Copied' : label}
    </button>
  );
}

function ProductPicker({ picked, onChange, max }: { picked: SalesProduct[]; onChange: (p: SalesProduct[]) => void; max: number }) {
  const [text, setText] = useState('');
  const q = useSettled(text.trim());
  const full = picked.length >= max;
  const search = useQuery({
    queryKey: staffKeys.salesProducts(q),
    queryFn: () => apiClient.get<{ products: SalesProduct[] }>(`/staff/sales/products?q=${encodeURIComponent(q)}`),
    enabled: q.length >= 2 && !full,
    staleTime: 30 * 1000,
  });
  const hits = (search.data?.products ?? []).filter((p) => !picked.some((x) => x.id === p.id));
  return (
    <div className="space-y-2">
      {picked.length > 0 && (
        <ul aria-label="Products picked" className="flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <li key={p.id} className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs text-gray-900">
              {p.name} <span className="text-gray-500">· {rupees(p.price)}</span>
              <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onChange(picked.filter((x) => x.id !== p.id))} className="ml-0.5 text-blue-700 hover:text-blue-900">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="text-xs text-gray-500">{max} products is the most one coupon can name.</p>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
          <input aria-label="Search products" placeholder="Search by product name or SKU" value={text} onChange={(e) => setText(e.target.value)} className={`${input} pl-8`} />
          {search.isFetching && <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-gray-400" />}
          {q.length >= 2 && hits.length > 0 && (
            <ul role="listbox" aria-label="Matching products" className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white shadow-lg">
              {hits.map((p) => (
                <li key={p.id}>
                  <button type="button" role="option" aria-selected={false} onClick={() => { onChange([...picked, p]); setText(''); }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-blue-50">
                    <span className="min-w-0 truncate">{p.name}{p.sku && <span className="text-gray-500"> · {p.sku}</span>}</span>
                    <span className="shrink-0 text-gray-700">{rupees(p.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {q.length >= 2 && !search.isFetching && search.isSuccess && hits.length === 0 && (
            <p className="mt-1 text-xs text-gray-500">No products match “{q}”.</p>
          )}
        </div>
      )}
    </div>
  );
}

function NewCouponForm({ rules, onMade }: { rules: ListPage['rules']; onMade: (c: SalesCoupon) => void }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<SalesProduct[]>([]);
  const [type, setType] = useState<'percentage' | 'fixed'>('percentage');
  const [value, setValue] = useState('');
  const [expiry, setExpiry] = useState('');
  const [error, setError] = useState('');

  const n = Number(value);
  const problem = picked.length === 0 ? 'Pick at least one product.'
    : !value || !Number.isFinite(n) || n <= 0 ? 'Enter the discount.'
      : type === 'percentage' && n > rules.maxPercent ? `At most ${rules.maxPercent}% off. Above that needs approval — make a quotation instead.`
        : '';

  const make = useMutation({
    mutationFn: () => apiClient.post<{ coupon: SalesCoupon }>('/staff/sales-coupons', {
      productIds: picked.map((p) => p.id),
      type,
      value: n,
      ...(expiry ? { expiresAt: endOfDayIST(expiry) } : {}),
    }),
    onSuccess: ({ coupon }) => {
      setPicked([]); setValue(''); setExpiry(''); setError('');
      onMade(coupon);
      qc.invalidateQueries({ queryKey: staffKeys.salesCoupons() });
    },
    onError: (e) => setError(errorMessage(e, 'Could not make the coupon. Please try again.')),
  });

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); if (!problem && !make.isPending) make.mutate(); }}
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
      aria-label="New coupon"
    >
      <div>
        <p className="mb-1.5 text-sm font-medium text-gray-900">Products</p>
        <ProductPicker picked={picked} onChange={setPicked} max={rules.maxProducts} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <p className="mb-1.5 text-sm font-medium text-gray-900">Discount</p>
          <div role="radiogroup" aria-label="Discount type" className="inline-flex rounded-lg border border-gray-300 p-0.5">
            {(['percentage', 'fixed'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                className={`rounded-md px-3 py-1.5 text-sm ${type === t ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-gray-50'}`}>
                {t === 'percentage' ? '% off' : '₹ off'}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">{type === 'percentage' ? 'Percent' : 'Amount (₹)'}</span>
          <input aria-label={type === 'percentage' ? 'Percent off' : 'Rupees off'} inputMode="decimal" value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} placeholder={type === 'percentage' ? `1 to ${rules.maxPercent}` : 'e.g. 500'} className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">Expires on <span className="font-normal text-gray-500">(optional)</span></span>
          <input aria-label="Expires on" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className={input} />
        </label>
      </div>
      <p className="text-xs text-gray-500">
        One customer, one paid order. The discount is only on these products. At most {rules.maxPercent}% off
        (a ₹ amount: at most {rules.maxPercent}% of the cheapest product). When the customer pays, the order counts as
        your sale and earns your Roav Points.
      </p>
      {(error || (problem && (value || picked.length > 0))) && <p role="alert" className="text-sm text-red-700">{error || problem}</p>}
      <button type="submit" disabled={!!problem || make.isPending}
        className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
        {make.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        Make coupon code
      </button>
    </form>
  );
}

function CouponRow({ c }: { c: SalesCoupon }) {
  const s = STATUS[c.status];
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-semibold tracking-wide text-gray-900">{c.code}</span>
          <span className="text-sm text-gray-700">{discountText(c)}</span>
        </div>
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>
      </div>
      <p className="mt-1 text-sm text-gray-700">{c.products.map((p) => p.name).join(', ')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
        <span>Made {formatDateIST(c.createdAt)}</span>
        <span>{c.expiresAt ? `Expires ${formatDateIST(c.expiresAt)}` : 'No expiry'}</span>
        {c.order && (
          <span>
            {c.status === 'used' ? 'Used on order ' : 'Order '}
            <Link href={`/team/orders/${c.order.id}`} className="font-medium text-blue-700 hover:underline">{c.order.number}</Link>
            {' · '}{rupees(c.order.total)}
          </span>
        )}
      </div>
      {c.status === 'unused' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyButton text={c.code} label="Copy code" />
          <CopyButton text={customerMessage(c)} label="Copy message for customer" />
        </div>
      )}
    </li>
  );
}

/** GTM: make a one-time coupon for a customer, and see your own coupons. */
export default function SalesCoupons() {
  const [made, setMade] = useState<SalesCoupon | null>(null);
  const list = useInfiniteQuery({
    queryKey: staffKeys.salesCoupons(),
    queryFn: ({ pageParam }) => apiClient.get<ListPage>(`/staff/sales-coupons${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rules = list.data?.pages[0]?.rules ?? DEFAULT_RULES;
  const coupons = list.data?.pages.flatMap((p) => p.coupons) ?? [];

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Coupons</h1>
        <p className="text-sm text-gray-500">For a customer who will buy on the website: make a one-time code for the products you agreed, and send it to them.</p>
      </div>

      <NewCouponForm rules={rules} onMade={setMade} />

      {made && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4">
          <p className="text-sm text-green-900">Coupon ready. Send it to the customer:</p>
          <p className="mt-1 font-mono text-xl font-bold tracking-wider text-green-900">{made.code}</p>
          <p className="mt-1 text-sm text-green-900">{customerMessage(made)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={made.code} label="Copy code" />
            <CopyButton text={customerMessage(made)} label="Copy message for customer" />
          </div>
        </div>
      )}

      <section aria-label="My coupons" className="space-y-3">
        <h2 className="text-lg font-semibold text-gray-900">My coupons</h2>
        {list.isLoading && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
        {list.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(list.error, 'Could not load your coupons.')}</p>}
        {list.isSuccess && coupons.length === 0 && <p className="text-sm text-gray-500">No coupons yet. The ones you make show here.</p>}
        <ul className="space-y-3">{coupons.map((c) => <CouponRow key={c.id} c={c} />)}</ul>
        {list.hasNextPage && (
          <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
          </button>
        )}
      </section>
    </div>
  );
}
