'use client';

import { useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';

/**
 * "WhatsApp: sent / failed – reason" for each customer update on this order.
 *
 * Read-only. The server decides and records everything (consent, STOP, daily cap,
 * provider errors); this card only shows what it recorded. Emails are separate and
 * are not shown here.
 */

export type WhatsAppState = 'sent' | 'failed' | 'retrying' | 'shadow' | 'skipped';

export interface WhatsAppMessageRow {
  id: string;
  event: string;
  label: string;
  state: WhatsAppState;
  delivery: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | null;
  reason: string | null;
  to: string;
  template: string | null;
  at: string | null;
}

export interface OrderWhatsAppStatusData {
  mode: 'off' | 'shadow' | 'live';
  provider: string;
  consent: boolean | null;
  optedOut: boolean;
  messages: WhatsAppMessageRow[];
}

const STATE_TEXT: Record<WhatsAppState, string> = {
  sent: 'Sent',
  failed: 'Failed',
  retrying: 'Retrying',
  shadow: 'Test only (not sent)',
  skipped: 'Not sent',
};

const STATE_CLASS: Record<WhatsAppState, string> = {
  sent: 'bg-green-50 text-green-800',
  failed: 'bg-red-50 text-red-800',
  retrying: 'bg-amber-50 text-amber-800',
  shadow: 'bg-gray-100 text-gray-700',
  skipped: 'bg-gray-100 text-gray-700',
};

const DELIVERY_TEXT: Record<string, string> = {
  delivered: 'delivered',
  read: 'read',
};

/** The one line staff read: "Sent · delivered", "Failed – Template not approved". */
export function statusLine(row: WhatsAppMessageRow): string {
  const base = STATE_TEXT[row.state] || row.state;
  if (row.state === 'sent' && row.delivery && DELIVERY_TEXT[row.delivery]) return `${base} · ${DELIVERY_TEXT[row.delivery]}`;
  return row.reason ? `${base} – ${row.reason}` : base;
}

function headline(data: OrderWhatsAppStatusData): string | null {
  if (data.mode === 'off') return 'WhatsApp updates are switched off.';
  if (data.mode === 'shadow') return 'Test mode: messages are recorded here but not sent to the customer.';
  if (data.optedOut) return 'The customer replied STOP — no WhatsApp updates are sent to this number.';
  if (data.consent === false) return 'The customer said no to WhatsApp updates for this order.';
  if (data.consent === null) return 'No WhatsApp consent recorded for this order (placed before the checkbox existed).';
  return null;
}

export default function OrderWhatsAppStatus({ orderId }: { orderId: string }) {
  const q = useQuery({
    queryKey: staffKeys.orderWhatsApp(orderId),
    queryFn: () => apiClient.get<OrderWhatsAppStatusData>(`/whatsapp/orders/${orderId}/messages`),
    // A retrying message settles within minutes; look again while one is in flight.
    refetchInterval: (query) => (query.state.data?.messages?.some((m) => m.state === 'retrying') ? 30_000 : false),
  });

  const titleId = `wa-${orderId}`;
  return (
    <section aria-labelledby={titleId} className="space-y-2 rounded-lg border border-gray-200 bg-white p-3 text-sm">
      <h3 id={titleId} className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-gray-500">
        <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp updates
      </h3>
      {q.isLoading && <p className="text-gray-500">Loading…</p>}
      {q.isError && <p className="text-red-700">Could not load the WhatsApp status. Refresh to try again.</p>}
      {q.data && (
        <>
          {headline(q.data) && <p className="text-gray-600">{headline(q.data)}</p>}
          {q.data.messages.length === 0 ? (
            <p className="text-gray-500">No WhatsApp messages for this order yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {q.data.messages.map((m) => (
                <li key={m.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-1.5">
                  <span className="font-medium text-gray-900">{m.label}</span>
                  <span className={`rounded px-1.5 py-0.5 text-xs ${STATE_CLASS[m.state] || STATE_CLASS.skipped}`}>
                    {statusLine(m)}
                  </span>
                  {m.at && <span className="w-full text-xs text-gray-500">{formatDateTimeIST(m.at)}{m.to ? ` · to ${m.to}` : ''}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
