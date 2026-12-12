'use client';

import { Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle } from 'lucide-react';
import apiClient from '@/lib/api';
import { formatDateIST, formatDateTimeIST, formatIsoDateIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { adminKeys } from '@/hooks/queries/keys';
import EntityLink from '@/components/ui/EntityLink';
import { ListClear, ListDateRange, ListSearch, ListSelect, listField } from '@/components/panel/ListControls';
import { DateField } from '@/components/ui/DateField';

/**
 * "Messages sent to customers" — every email and WhatsApp message to a customer,
 * and whether it actually went: sent, failed (with the reason) or not sent on purpose
 * (with the reason). For the daily check that every customer is being told what they
 * should be told.
 *
 * Read only. Admin and the marketing team; the API (GET /customer-messages) refuses
 * everyone else. Filters live in the page address, so a filtered list can be shared.
 * Nothing here is optimistic — the page shows what the server recorded.
 */

export type MessageStatus = 'sent' | 'failed' | 'skipped' | 'retrying' | 'test';

export interface CustomerMessage {
  id: string;
  at: string;
  channel: 'email' | 'whatsapp';
  type: string;
  typeLabel: string;
  status: MessageStatus;
  delivery: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  reason: string | null;
  detail: string | null;
  attempts: number;
  to: string | null;
  about: string | null;
  customer: { id: string | null; name: string | null; email: string | null; phone: string | null };
  order: { id: string; ref: string } | null;
}

interface Counts { sent: number; failed: number; skipped: number; retrying: number; test: number; total: number }

interface ListResponse {
  messages: CustomerMessage[];
  nextCursor: string | null;
  counts?: Counts;
  historyFrom?: { email: string | null; whatsapp: string | null };
  historyDays?: number;
  types?: { value: string; label: string }[];
}

export const STATUS_LABELS: Record<MessageStatus, string> = {
  sent: 'Sent',
  failed: 'Failed',
  skipped: 'Not sent',
  retrying: 'Trying again',
  test: 'Test mode',
};
const STATUS_TONE: Record<MessageStatus, string> = {
  sent: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
  skipped: 'bg-amber-100 text-amber-900',
  retrying: 'bg-blue-100 text-blue-800',
  test: 'bg-gray-100 text-gray-700',
};
const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as MessageStatus[]).map((value) => ({ value, label: STATUS_LABELS[value] }));

/** What WhatsApp told us after it accepted the message. */
const DELIVERY_LABELS: Record<string, string> = {
  accepted: 'Handed to WhatsApp',
  sent: 'On its way',
  delivered: 'Delivered to the phone',
  read: 'Read by the customer',
  failed: 'Could not be delivered',
};

const CHANNEL_OPTIONS = [{ value: 'email', label: 'Email' }, { value: 'whatsapp', label: 'WhatsApp' }];
const SORT_OPTIONS = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }];

/** The period buttons. `day`, `month` and `range` use the pickers beside them. */
const PERIODS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: 'this-month', label: 'This month' },
  { value: 'all', label: 'All' },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const istDay = (offsetDays = 0, now = Date.now()) => formatIsoDateIST(new Date(now - offsetDays * DAY_MS));

/** The chosen period → the API's own date parameters (India time). */
export function periodParams(v: { when: string; day: string; month: string; from: string; to: string }, now = Date.now()): Record<string, string> {
  switch (v.when) {
    case 'today': return { day: istDay(0, now) };
    case 'yesterday': return { day: istDay(1, now) };
    case '7d': return { from: istDay(6, now), to: istDay(0, now) };
    case 'this-month': return { month: istDay(0, now).slice(0, 7) };
    case 'day': return v.day ? { day: v.day } : {};
    case 'month': return v.month ? { month: v.month } : {};
    case 'range': return { ...(v.from ? { from: v.from } : {}), ...(v.to ? { to: v.to } : {}) };
    default: return {};
  }
}

const DEFAULTS = { when: 'today', day: '', month: '', from: '', to: '', channel: '', status: '', type: '', q: '', order: '', sort: 'newest' };

export default function CustomerMessagesPage() {
  return (
    <Suspense>
      <CustomerMessages />
    </Suspense>
  );
}

function CustomerMessages() {
  const { values: v, set, clear } = useListParams(DEFAULTS);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  // The counts, type list and "history from" come with the first page only: keep them while paging.
  const [head, setHead] = useState<Pick<ListResponse, 'counts' | 'historyFrom' | 'historyDays' | 'types'>>({});

  const params: Record<string, string> = { ...periodParams(v) };
  for (const k of ['channel', 'status', 'type', 'q', 'order'] as const) if (v[k]) params[k] = v[k];
  if (v.sort !== 'newest') params.sort = v.sort;
  const filterKey = JSON.stringify(params);
  if (cursor) params.cursor = cursor;

  // A new filter starts again from the first page.
  useEffect(() => { setCursor(null); setCursorStack([]); }, [filterKey]);

  const { data, error, isPending, isFetching } = useQuery({
    queryKey: adminKeys.list('customer-messages', params),
    queryFn: () => apiClient.get<ListResponse>(`/customer-messages?${new URLSearchParams(params)}`),
    // A daily check wants what is true now, not a minute-old copy.
    staleTime: 0,
    placeholderData: (prev) => prev,
  });
  useEffect(() => {
    if (data?.counts) setHead({ counts: data.counts, historyFrom: data.historyFrom, historyDays: data.historyDays, types: data.types });
  }, [data]);

  const rows = data?.messages ?? [];
  const counts = head.counts;
  const filtered = Boolean(v.channel || v.status || v.type || v.q || v.order || v.when !== 'today' || v.sort !== 'newest');
  const failedToday = v.when === 'today' && v.status === 'failed';

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Messages sent to customers</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">
          Every email and WhatsApp message to a customer — order updates, returns, refunds, account emails — and whether it
          really went. Check <strong>Failed</strong> each day: those customers were not told.
        </p>
      </div>

      <HistoryNote from={head.historyFrom} days={head.historyDays} />

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={failedToday}
          onClick={() => set({ when: 'today', status: failedToday ? '' : 'failed', day: '', month: '', from: '', to: '' })}
          className={`rounded-full px-3 py-1.5 text-sm font-semibold ${failedToday ? 'bg-red-600 text-white' : 'border border-red-300 bg-white text-red-700 hover:bg-red-50'}`}>
          Failed today
        </button>
        <span className="mx-1 hidden h-5 w-px bg-gray-300 sm:block" aria-hidden />
        <div role="group" aria-label="Period" className="flex flex-wrap gap-2">
          {PERIODS.map((p) => (
            <button key={p.value} type="button" aria-pressed={v.when === p.value}
              onClick={() => set({ when: p.value, day: '', month: '', from: '', to: '' })}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${v.when === p.value ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {counts && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <CountTile label="Sent" value={counts.sent} tone="text-green-700" active={v.status === 'sent'} onClick={() => set({ status: v.status === 'sent' ? '' : 'sent' })} />
          <CountTile label="Failed" value={counts.failed} tone="text-red-700" active={v.status === 'failed'} onClick={() => set({ status: v.status === 'failed' ? '' : 'failed' })}
            hint="Tried, but it did not go" />
          <CountTile label="Not sent" value={counts.skipped} tone="text-amber-700" active={v.status === 'skipped'} onClick={() => set({ status: v.status === 'skipped' ? '' : 'skipped' })}
            hint="Skipped on purpose — see the reason" />
          <CountTile label="All messages" value={counts.total} tone="text-gray-900" active={!v.status} onClick={() => set({ status: '' })}
            hint={[counts.retrying ? `${counts.retrying} trying again` : '', counts.test ? `${counts.test} test mode` : ''].filter(Boolean).join(' · ') || undefined} />
        </div>
      )}

      <div role="search" aria-label="Filter messages" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <ListSearch value={v.q} onChange={(q) => set({ q })} label="Search customer" placeholder="Customer name, phone or email" />
          <OrderBox value={v.order} onChange={(order) => set({ order })} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ListSelect label="Channel" value={v.channel} onChange={(x) => set({ channel: x })} options={CHANNEL_OPTIONS} allLabel="Email and WhatsApp" />
          <ListSelect label="Status" value={v.status} onChange={(x) => set({ status: x })} options={STATUS_OPTIONS} allLabel="Every status" />
          <ListSelect label="Message type" value={v.type} onChange={(x) => set({ type: x })} options={head.types ?? []} allLabel="Every message type" />
          <ListSelect label="Sort" value={v.sort} onChange={(x) => set({ sort: x })} options={SORT_OPTIONS} />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-600">
          <label className="flex items-center gap-1.5">One day
            <DateField aria-label="One day" value={v.when === 'day' ? v.day : ''}
              onChange={(v) => set(v ? { when: 'day', day: v, month: '', from: '', to: '' } : { when: 'today', day: '' })}
              className={listField} />
          </label>
          <label className="flex items-center gap-1.5">One month
            <input type="month" aria-label="One month" value={v.when === 'month' ? v.month : ''}
              onChange={(e) => set(e.target.value ? { when: 'month', month: e.target.value, day: '', from: '', to: '' } : { when: 'today', month: '' })}
              className={listField} />
          </label>
          <ListDateRange label="Between dates" from={v.when === 'range' ? v.from : ''} to={v.when === 'range' ? v.to : ''}
            onChange={(from, to) => set(from || to ? { when: 'range', from, to, day: '', month: '' } : { when: 'today', from: '', to: '' })}>
            <span>Between</span>
          </ListDateRange>
          {filtered && <span className="ml-auto"><ListClear onClear={() => clear()} /></span>}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error instanceof Error ? error.message : 'Could not load the messages'}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white" aria-busy={isFetching}>
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2">Sent by</th>
              <th className="px-3 py-2">Message</th>
              <th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Order</th>
              <th className="px-3 py-2">Did it go?</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {isPending && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-gray-500">Loading…</td></tr>
            )}
            {!isPending && !error && rows.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-gray-500">
                {failedToday ? 'Nothing failed today. Every message that was tried went out.' : 'No messages match these filters.'}
              </td></tr>
            )}
            {rows.map((m) => <MessageRow key={m.id} m={m} />)}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between">
        <button type="button" disabled={!cursorStack.length || isFetching}
          onClick={() => { const prev = [...cursorStack]; const c = prev.pop() ?? null; setCursorStack(prev); setCursor(c || null); }}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm disabled:opacity-40">
          ← Previous page
        </button>
        <button type="button" disabled={!data?.nextCursor || isFetching}
          onClick={() => { setCursorStack((s) => [...s, cursor || '']); setCursor(data?.nextCursor ?? null); }}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm disabled:opacity-40">
          Next page →
        </button>
      </div>

      <p className="max-w-3xl text-xs text-gray-500">
        Not on this page: offer emails sent from Mailchimp, login codes (OTP) sent by text message, phone app notifications,
        and emails to staff or suppliers.
      </p>
    </div>
  );
}

/** From which date each channel has history — older sends were never recorded. */
function HistoryNote({ from, days }: { from?: { email: string | null; whatsapp: string | null }; days?: number }) {
  if (!from) return null;
  const line = (name: string, at: string | null) => (at
    ? `${name} history starts on ${formatDateIST(at)}.`
    : `No ${name.toLowerCase()} has been recorded yet.`);
  return (
    <p role="note" className="max-w-3xl rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
      {line('Email', from.email)} {line('WhatsApp', from.whatsapp)} Messages sent before those dates were not recorded, so
      they cannot be shown.{days ? ` Each message stays here for ${days} days.` : ''}
    </p>
  );
}

function CountTile({ label, value, tone, hint, active, onClick }: {
  label: string; value: number; tone: string; hint?: string; active: boolean; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`rounded-lg border bg-white p-3 text-left ${active ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-200 hover:border-gray-400'}`}>
      <span className="block text-xs font-medium uppercase tracking-wide text-gray-500">{label}</span>
      <span className={`block text-2xl font-semibold tabular-nums ${tone}`}>{value.toLocaleString('en-IN')}</span>
      {hint && <span className="block text-xs text-gray-500">{hint}</span>}
    </button>
  );
}

/** Order number box: applied on Enter or when the box is left, not while typing. */
function OrderBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const apply = () => { const next = text.trim(); if (next !== value) onChange(next); };
  return (
    <input type="search" aria-label="Order number" placeholder="Order number, e.g. AB-1A2B3C4D" value={text} maxLength={40}
      onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }}
      className={`${listField} w-64`} />
  );
}

function MessageRow({ m }: { m: CustomerMessage }) {
  const Icon = m.channel === 'email' ? Mail : MessageCircle;
  const c = m.customer;
  const delivery = m.status === 'sent' && m.delivery ? DELIVERY_LABELS[m.delivery] : null;
  return (
    <tr className="align-top">
      <td className="whitespace-nowrap px-3 py-2 text-gray-600">{formatDateTimeIST(m.at)}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <span className="inline-flex items-center gap-1 text-gray-800">
          <Icon className="h-4 w-4 text-gray-500" aria-hidden /> {m.channel === 'email' ? 'Email' : 'WhatsApp'}
        </span>
      </td>
      <td className="max-w-xs px-3 py-2">
        <span className="block font-medium text-gray-900">{m.typeLabel}</span>
        {m.about && <span className="block break-words text-xs text-gray-500">{m.about}</span>}
      </td>
      <td className="max-w-xs px-3 py-2">
        {c.name ? (
          <EntityLink type="customer" id={c.id} value={c.name} query={c.email || c.name} label="Customer" copy={false} />
        ) : <span className="text-gray-500">Name not recorded</span>}
        {c.phone && <span className="block text-xs text-gray-600">{c.phone}</span>}
        {c.email && <span className="block break-all text-xs text-gray-600">{c.email}</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        {m.order ? <EntityLink type="order" id={m.order.id} value={m.order.ref} label="Order number" /> : <span className="text-gray-400">—</span>}
      </td>
      <td className="max-w-sm px-3 py-2">
        <span className={`inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${STATUS_TONE[m.status]}`}>{STATUS_LABELS[m.status]}</span>
        {delivery && <span className="ml-1.5 text-xs text-gray-600">{delivery}</span>}
        {m.status === 'test' && <span className="mt-1 block text-xs text-gray-600">WhatsApp is in test mode: this would have been sent, nothing was.</span>}
        {m.reason && <span className="mt-1 block break-words text-gray-800">{m.reason}</span>}
        {m.detail && <span className="block break-words text-xs text-gray-500">Provider said: {m.detail}</span>}
        {m.attempts > 1 && <span className="block text-xs text-gray-500">Tried {m.attempts} times</span>}
      </td>
    </tr>
  );
}
