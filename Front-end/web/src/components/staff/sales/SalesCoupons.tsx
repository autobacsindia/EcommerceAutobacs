'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Gift, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from './types';
import { mobileProblem, normalizeMobile } from './phone';
import { offText, validTill, whatsappMessage, type CouponForMessage } from './couponMessages';
import CouponShare from './CouponShare';
import CouponFollowUp from '../coupons/CouponFollowUp';
import type { CouponFollowUpState } from '../coupons/couponLead';

/*
  GTM coupons (backend: services/salesCouponService.js).

  A salesperson makes a one-time gift coupon for ONE customer (by mobile number):
  a friendly name, ₹ or % off, a minimum order and how long it lasts. The SERVER
  checks every limit, makes the code, and decides the discount at checkout. This
  screen only mirrors the limits so the salesperson sees a problem before asking.
*/

export type SalesCouponStatus = 'unused' | 'waiting' | 'used' | 'expired' | 'stopped';
export type SalesCoupon = CouponForMessage & {
  id: string;
  createdAt: string;
  status: SalesCouponStatus;
  order: { id: string; number: string; total: number; paymentStatus: string } | null;
  shares: { channel: 'whatsapp' | 'email' | 'download' | 'copy'; at: string }[];
  products: { id: string; name: string; slug: string }[];
  /** Who is following up the customer. Absent from an older server; null on a coupon with no customer. */
  followUp?: CouponFollowUpState | null;
};
export type CouponRules = {
  maxPercent: number;
  maxDiscountRupees: number;
  approvalPercent: number;
  defaultMinOrder: number;
  lowestMinOrder: number;
  defaultExpiryMinutes: number;
  shortestExpiryMinutes: number;
  longestExpiryMinutes: number;
  perDay: number;
  nameMax: number;
};
type ListPage = { coupons: SalesCoupon[]; nextCursor: string | null; rules: CouponRules; sellerName: string };

export const DEFAULT_RULES: CouponRules = {
  maxPercent: 5, maxDiscountRupees: 2500, approvalPercent: 10, defaultMinOrder: 25000, lowestMinOrder: 10000,
  defaultExpiryMinutes: 30, shortestExpiryMinutes: 15, longestExpiryMinutes: 1440, perDay: 10, nameMax: 40,
};

const EXPIRY_CHOICES = [15, 30, 60, 120, 240, 720, 1440];
export const expiryLabel = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`);

const STATUS: Record<SalesCouponStatus, { label: string; cls: string }> = {
  unused: { label: 'Ready to use', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  waiting: { label: 'Order placed, waiting for payment', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  used: { label: 'Used', cls: 'bg-green-50 text-green-800 border-green-200' },
  expired: { label: 'Expired', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
  stopped: { label: 'Switched off', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
};
const SHARE_LABEL = { whatsapp: 'WhatsApp', email: 'email', download: 'download', copy: 'copied' } as const;

const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100';

/** Largest flat ₹ for a minimum order: the ₹ cap, and never above 10% of it (mirrors the server). */
export const maxFlat = (r: CouponRules, minOrder: number) =>
  Math.min(r.maxDiscountRupees, Math.floor((minOrder * r.approvalPercent) / 100));

export type CouponDraft = {
  name: string; phone: string; customerName: string;
  type: 'percentage' | 'fixed'; value: string; minOrder: string; minutes: number;
};

/** '' when the draft can be sent, otherwise what to tell the salesperson. */
export function draftProblem(d: CouponDraft, r: CouponRules): string {
  const name = d.name.trim();
  if (name.length < 3) return 'Give the coupon a name the customer will see.';
  if (name.length > r.nameMax) return `Keep the name to ${r.nameMax} characters.`;
  const phone = mobileProblem(d.phone);
  if (phone) return phone;
  const min = Number(d.minOrder);
  if (!Number.isInteger(min) || min <= 0) return 'Enter the minimum order in whole rupees.';
  if (min < r.lowestMinOrder) return `The minimum order cannot be below ${rupees(r.lowestMinOrder)}.`;
  const v = Number(d.value);
  if (!d.value || !Number.isFinite(v) || v <= 0) return 'Enter the discount.';
  if (d.type === 'percentage' && v > r.maxPercent) return `At most ${r.maxPercent}% off (and never more than ${rupees(r.maxDiscountRupees)}).`;
  if (d.type === 'fixed') {
    if (!Number.isInteger(v)) return 'Enter the discount in whole rupees.';
    const cap = maxFlat(r, min);
    if (v > cap) return `At most ${rupees(cap)} off on a ${rupees(min)} minimum order.`;
  }
  return '';
}

export function CopyButton({ text, label, onCopied }: { text: string; label: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => {
          setDone(true); onCopied?.(); setTimeout(() => setDone(false), 1500);
        }).catch(() => {});
      }}
      className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      {done ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? 'Copied' : label}
    </button>
  );
}

function NewCouponForm({ rules, onMade }: { rules: CouponRules; onMade: (c: SalesCoupon) => void }) {
  const qc = useQueryClient();
  const blank = (): CouponDraft => ({
    name: '', phone: '', customerName: '', type: 'fixed', value: '',
    minOrder: String(rules.defaultMinOrder), minutes: rules.defaultExpiryMinutes,
  });
  const [d, setD] = useState<CouponDraft>(blank);
  const [error, setError] = useState('');
  const [touched, setTouched] = useState(false);
  const set = (patch: Partial<CouponDraft>) => { setD((x) => ({ ...x, ...patch })); setTouched(true); setError(''); };
  const problem = draftProblem(d, rules);
  const min = Number(d.minOrder) || rules.defaultMinOrder;

  const make = useMutation({
    mutationFn: () => apiClient.post<{ coupon: SalesCoupon }>('/staff/sales-coupons', {
      name: d.name.trim(),
      customerPhone: normalizeMobile(d.phone),
      customerName: d.customerName.trim(),
      type: d.type,
      value: Number(d.value),
      minOrder: Number(d.minOrder),
      expiresInMinutes: d.minutes,
    }),
    onSuccess: ({ coupon }) => {
      setD(blank()); setTouched(false); setError('');
      onMade(coupon);
      qc.invalidateQueries({ queryKey: staffKeys.salesCoupons() });
    },
    onError: (e) => setError(errorMessage(e, 'Could not make the coupon. Please try again.')),
  });

  const choices = EXPIRY_CHOICES.filter((m) => m >= rules.shortestExpiryMinutes && m <= rules.longestExpiryMinutes);

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!problem && !make.isPending) make.mutate(); }}
      className="space-y-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5"
      aria-label="New coupon"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">Coupon name <span className="font-normal text-gray-500">(the customer sees this)</span></span>
          <input aria-label="Coupon name" maxLength={rules.nameMax} value={d.name} onChange={(e) => set({ name: e.target.value })}
            placeholder="e.g. Rahul's Diwali Gift" className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">Customer mobile</span>
          <input aria-label="Customer mobile" inputMode="tel" autoComplete="off" value={d.phone} onChange={(e) => set({ phone: e.target.value })}
            placeholder="98470 12345" className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">Customer name <span className="font-normal text-gray-500">(optional)</span></span>
          <input aria-label="Customer name" maxLength={80} value={d.customerName} onChange={(e) => set({ customerName: e.target.value })}
            placeholder="Rahul" className={input} />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <p className="mb-1.5 text-sm font-medium text-gray-900">Discount</p>
          <div role="radiogroup" aria-label="Discount type" className="inline-flex rounded-lg border border-gray-300 p-0.5">
            {(['fixed', 'percentage'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={d.type === t} onClick={() => set({ type: t, value: '' })}
                className={`min-h-9 rounded-md px-3 py-1.5 text-sm ${d.type === t ? 'bg-emerald-700 text-white' : 'text-gray-700 hover:bg-gray-50'}`}>
                {t === 'percentage' ? '% off' : '₹ off'}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">{d.type === 'percentage' ? 'Percent' : 'Amount (₹)'}</span>
          <input aria-label={d.type === 'percentage' ? 'Percent off' : 'Rupees off'} inputMode="decimal" value={d.value}
            onChange={(e) => set({ value: e.target.value.replace(/[^\d.]/g, '') })}
            placeholder={d.type === 'percentage' ? `1 to ${rules.maxPercent}` : `up to ${maxFlat(rules, min).toLocaleString('en-IN')}`} className={input} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-gray-900">Minimum order (₹)</span>
          <input aria-label="Minimum order" inputMode="numeric" value={d.minOrder}
            onChange={(e) => set({ minOrder: e.target.value.replace(/\D/g, '') })} className={input} />
        </label>
      </div>

      <label className="block sm:max-w-xs">
        <span className="mb-1.5 block text-sm font-medium text-gray-900">Valid for</span>
        <select aria-label="Valid for" value={d.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} className={input}>
          {choices.map((m) => <option key={m} value={m}>{expiryLabel(m)}</option>)}
        </select>
      </label>

      <p className="text-xs leading-relaxed text-gray-500">
        One use, by this mobile number only, on the whole order. Up to {rupees(rules.maxDiscountRupees)} off, or {rules.maxPercent}% (never more
        than {rupees(rules.maxDiscountRupees)}). A ₹ amount can be at most {rules.approvalPercent}% of the minimum order — {rupees(maxFlat(rules, rules.lowestMinOrder))} on
        a {rupees(rules.lowestMinOrder)} minimum. When the customer pays, the order counts as your sale and earns your Roav Points.
        {` You can make ${rules.perDay} a day.`}
      </p>
      {(error || (touched && problem)) && <p role="alert" className="text-sm text-red-700">{error || problem}</p>}
      <button type="submit" disabled={(touched && !!problem) || make.isPending}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
        {make.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
        Make gift coupon
      </button>
    </form>
  );
}

/** Where a coupon has been sent, for the history line. */
export function sharedText(shares: SalesCoupon['shares']): string {
  if (!shares.length) return 'Not shared yet';
  const last = shares[shares.length - 1];
  const ways = [...new Set(shares.map((s) => SHARE_LABEL[s.channel]))].join(', ');
  return `Shared (${ways}) · last ${formatDateTimeIST(last.at)}`;
}

function CouponRow({ c, actions }: { c: SalesCoupon; actions?: React.ReactNode }) {
  const s = STATUS[c.status];
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{c.name || 'Coupon'}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-gray-700">
            <span className="font-mono font-semibold tracking-wide text-gray-900">{c.code}</span>
            <span>· {offText(c)}</span>
            {c.minOrder > 0 && <span>· orders of {rupees(c.minOrder)}+</span>}
          </p>
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-gray-500 sm:grid-cols-2">
        {c.customer && (
          <div><dt className="inline">For </dt><dd className="inline text-gray-700">{c.customer.name ? `${c.customer.name} · ` : ''}{c.customer.phone}</dd></div>
        )}
        <div><dt className="inline">Made </dt><dd className="inline">{formatDateTimeIST(c.createdAt)}</dd></div>
        <div><dt className="inline">{c.status === 'expired' ? 'Ran out ' : 'Valid till '}</dt><dd className="inline">{c.expiresAt ? validTill(c.expiresAt) : 'No expiry'}</dd></div>
        <div><dd>{sharedText(c.shares)}</dd></div>
        {c.order && (
          <div className="sm:col-span-2">
            <dt className="inline">{c.status === 'used' ? 'Used on order ' : 'Order '}</dt>
            <dd className="inline">
              <Link href={`/team/orders/${c.order.id}`} className="font-medium text-blue-700 hover:underline">{c.order.number}</Link>
              {' · '}{rupees(c.order.total)}
            </dd>
          </div>
        )}
        {c.products.length > 0 && <div className="sm:col-span-2"><dd>Only on: {c.products.map((p) => p.name).join(', ')}</dd></div>}
      </dl>
      {c.followUp && c.status !== 'used' && <CouponFollowUp path={`/staff/sales-coupons/${c.id}/follow-up`} name={c.customer?.name || c.customer?.phone || 'this customer'} value={c.followUp} canPick />}
      {actions}
    </li>
  );
}

/** Things to do with a coupon that can still be used: copy, or open the gift card to send it. */
function ShareActions({ c, seller, open: startOpen = false }: { c: SalesCoupon; seller: string; open?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <CopyButton text={c.code} label="Copy code" />
        <CopyButton text={whatsappMessage(c, seller)} label="Copy message" />
        {!startOpen && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800">
            <Gift className="h-3.5 w-3.5" /> {open ? 'Hide gift card' : 'Send gift card'}
          </button>
        )}
      </div>
      {open && <CouponShare coupon={c} couponId={c.id} seller={seller} />}
    </div>
  );
}

/** GTM: make a one-time gift coupon for one customer, and see your coupons' history. */
export default function SalesCoupons() {
  const [made, setMade] = useState<SalesCoupon | null>(null);
  const list = useInfiniteQuery({
    queryKey: staffKeys.salesCoupons(),
    queryFn: ({ pageParam }) => apiClient.get<ListPage>(`/staff/sales-coupons${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const first = list.data?.pages[0];
  const rules = first?.rules ?? DEFAULT_RULES;
  const seller = first?.sellerName ?? '';
  const coupons = list.data?.pages.flatMap((p) => p.coupons) ?? [];

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Gift coupons</h1>
        <p className="text-sm text-gray-500">
          For a customer who will buy on the website now: make a one-time gift coupon for their mobile number and send it to them.
        </p>
      </div>

      <NewCouponForm rules={rules} onMade={setMade} />

      {made && (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="text-sm text-emerald-900">Coupon ready — valid till {validTill(made.expiresAt)}. Send it to the customer now:</p>
          <p className="text-sm text-emerald-900">{made.name} · {offText(made)} on orders of {rupees(made.minOrder)}+</p>
          <ShareActions c={made} seller={seller} open />
        </div>
      )}

      <section aria-label="My coupons" className="space-y-3">
        <h2 className="text-lg font-semibold text-gray-900">My coupons</h2>
        {list.isLoading && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
        {list.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(list.error, 'Could not load your coupons.')}</p>}
        {list.isSuccess && coupons.length === 0 && <p className="text-sm text-gray-500">No coupons yet. The ones you make show here.</p>}
        <ul className="space-y-3">
          {coupons.map((c) => (
            <CouponRow key={c.id} c={c} actions={c.status === 'unused' ? <ShareActions c={c} seller={seller} /> : undefined} />
          ))}
        </ul>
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
