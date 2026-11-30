'use client';

import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { formatDateIST } from '@/lib/datetime';
import { customerTypeKeys } from '@/hooks/queries/keys';
import AccountTypeFields from '@/components/account/AccountTypeFields';
import {
  accountTypeLabel, businessFormErrors, toAccountTypePayload, EMPTY_BUSINESS_FORM,
  type AccountChoice, type AccountType, type BusinessDetails, type BusinessForm,
} from '@/lib/accountType';

interface Change {
  at: string; byName: string | null; source: 'signup' | 'customer' | 'accounts';
  from: AccountType | null; to: AccountType; reason: string | null;
  before: { legalName?: string; tradeName?: string; gstin?: string } | null;
  after: { legalName?: string; tradeName?: string; gstin?: string } | null;
}
export interface CustomerRow {
  id: string; name: string; email: string | null; phone: string | null; isGuest: boolean; createdAt: string;
  accountType: AccountType; accountTypePending: boolean; business: BusinessDetails | null;
  likelyBusiness: boolean; changes?: Change[];
}
type Page = { customers: CustomerRow[]; nextCursor: string | null };
type Filter = 'all' | 'business' | 'personal' | 'likely_business';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'business', label: 'Business (B2B)' },
  { value: 'personal', label: 'Personal (B2C)' },
  { value: 'likely_business', label: 'Likely business' },
];
const SOURCE_LABEL: Record<Change['source'], string> = { signup: 'Sign-up', customer: 'Customer', accounts: 'Accounts' };

/**
 * Accounts (Fathima) and the admin: every customer account, business (B2B) or
 * personal (B2C). Search, switch the type, edit GST details — each change needs a
 * reason and is kept (who, when, old → new). Business accounts get no website
 * offers. Keyset-paged by the server; every rule is the server's.
 */
export default function CustomerAccounts() {
  const [filter, setFilter] = useState<Filter>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  // Search as you type, but not one request per key.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(t);
  }, [typed]);

  const list = useInfiniteQuery({
    queryKey: customerTypeKeys.list(filter, q),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams({ filter });
      if (q) qs.set('q', q);
      if (pageParam) qs.set('cursor', pageParam);
      return (await apiClient.get(`/staff/customers?${qs}`)) as unknown as Page;
    },
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.customers) ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Name, email, phone, company or GSTIN"
          aria-label="Search customers"
          className="min-w-64 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
        />
        <div className="flex flex-wrap gap-1" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filter === f.value ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {filter === 'likely_business' && (
        <p className="text-xs text-gray-500">Personal accounts that have ordered with a GSTIN at checkout — probably businesses.</p>
      )}
      {list.isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {list.isError && <p role="alert" className="text-sm text-red-700">{(list.error as Error)?.message || 'Could not load the list.'}</p>}
      {!list.isLoading && !list.isError && !rows.length && <p className="text-sm text-gray-500">No customers found.</p>}
      <ul className="space-y-2">
        {rows.map((c) => (
          <li key={c.id} className="rounded-lg bg-white p-3 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {c.name}
                  {c.isGuest && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600">Guest</span>}
                </p>
                <p className="truncate text-xs text-gray-500">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>
                {c.business && (
                  <p className="text-xs text-gray-600">
                    {c.business.legalName}{c.business.tradeName ? ` (${c.business.tradeName})` : ''} · <span className="font-mono">{c.business.gstin}</span>
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <TypeBadge type={c.accountType} />
                {c.likelyBusiness && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Likely business</span>}
                <button
                  type="button"
                  onClick={() => setOpenId(openId === c.id ? null : c.id)}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold"
                  aria-expanded={openId === c.id}
                >
                  {openId === c.id ? 'Close' : 'Change'}
                </button>
              </div>
            </div>
            {openId === c.id && <CustomerEditor id={c.id} onDone={() => setOpenId(null)} />}
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
          {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}

function TypeBadge({ type }: { type: AccountType }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${type === 'enterprise' ? 'bg-indigo-100 text-indigo-800' : 'bg-gray-100 text-gray-700'}`}>
      {type === 'enterprise' ? 'B2B' : 'B2C'}
    </span>
  );
}

function CustomerEditor({ id, onDone }: { id: string; onDone: () => void }) {
  const qc = useQueryClient();
  const one = useQuery({
    queryKey: customerTypeKeys.one(id),
    queryFn: async () => ((await apiClient.get(`/staff/customers/${id}`)) as unknown as { customer: CustomerRow }).customer,
  });
  const c = one.data;
  const [choice, setChoice] = useState<AccountChoice | null>(null);
  const [form, setForm] = useState<BusinessForm>(EMPTY_BUSINESS_FORM);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Start from what is saved now.
  useEffect(() => {
    if (!c) return;
    setChoice(c.accountType === 'enterprise' ? 'business' : 'personal');
    setForm({ legalName: c.business?.legalName || '', tradeName: c.business?.tradeName || '', gstin: c.business?.gstin || '' });
  }, [c]);

  if (one.isLoading) return <p className="mt-3 text-sm text-gray-500">Loading…</p>;
  if (one.isError || !c) return <p role="alert" className="mt-3 text-sm text-red-700">Could not load this customer.</p>;

  const save = async () => {
    const e: Record<string, string> = {};
    if (!choice) e.choice = 'Choose Personal or Business';
    if (choice === 'business') Object.assign(e, businessFormErrors(form));
    if (reason.trim().length < 3) e.reason = 'Write a short reason (at least 3 characters)';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    setServerError(null);
    try {
      await apiClient.put(`/staff/customers/${id}/account-type`, {
        ...toAccountTypePayload(choice!, form),
        reason: reason.trim(),
        // The type this screen showed: if someone changed it meanwhile, the server says 409.
        expectedType: c.accountType,
      });
      setSaved(true);
      setReason('');
      await qc.invalidateQueries({ queryKey: customerTypeKeys.all });
    } catch (err: any) {
      setServerError(err?.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
      <p className="text-xs text-gray-600">
        Now: <strong>{accountTypeLabel(c.accountType)}</strong>. Business accounts pay the regular website price — no coupons,
        festival offer, Roav points or ₹0-delivery offer. Orders already placed do not change.
      </p>
      <div className="max-w-md rounded-lg bg-gray-50 p-3">
        <AccountTypeFields
          idPrefix={`cust-${id}`}
          choice={choice}
          onChoice={(v) => { setChoice(v); setSaved(false); }}
          business={form}
          onBusiness={(b) => { setForm(b); setSaved(false); }}
          errors={errors}
        />
      </div>
      <div className="max-w-md">
        <label htmlFor={`reason-${id}`} className="block text-xs font-semibold text-gray-700">Reason (kept in the history)</label>
        <input
          id={`reason-${id}`}
          value={reason}
          maxLength={300}
          onChange={(e) => { setReason(e.target.value); setSaved(false); }}
          placeholder="e.g. Buys for his garage, sent GST certificate"
          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
        />
        {errors.reason && <p className="mt-1 text-xs text-red-700">{errors.reason}</p>}
      </div>
      {serverError && <p role="alert" className="text-sm text-red-700">{serverError}</p>}
      {saved && <p className="text-sm text-green-700">Saved.</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={saving} className="rounded-lg bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {saving ? 'Saving…' : 'Save change'}
        </button>
        <button type="button" onClick={onDone} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold">Close</button>
      </div>

      <div>
        <p className="text-xs font-semibold text-gray-700">History</p>
        {!c.changes?.length ? (
          <p className="text-xs text-gray-500">No changes recorded (an account from before 30 Nov 2026 is personal until changed).</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {c.changes.map((h, i) => (
              <li key={i} className="text-xs text-gray-600">
                <span className="text-gray-500">{formatDateIST(h.at)}</span> · {SOURCE_LABEL[h.source]}{h.byName ? ` (${h.byName})` : ''}:{' '}
                {h.from ? `${accountTypeLabel(h.from)} → ` : ''}{accountTypeLabel(h.to)}
                {h.after?.gstin && h.before?.gstin !== h.after.gstin && (
                  <> · GSTIN {h.before?.gstin ? <span className="font-mono">{h.before.gstin}</span> : 'none'} → <span className="font-mono">{h.after.gstin}</span></>
                )}
                {h.after?.legalName && h.before?.legalName && h.before.legalName !== h.after.legalName && (
                  <> · name “{h.before.legalName}” → “{h.after.legalName}”</>
                )}
                {h.reason && <> · “{h.reason}”</>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
