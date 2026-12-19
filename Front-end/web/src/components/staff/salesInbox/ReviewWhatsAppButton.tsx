'use client';

import { useContext } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import AuthContext from '@/context/AuthContext';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDateIST } from '@/lib/datetime';
import { viewerOf } from '@/lib/entityLinks';

/*
  "Send review request" on a delivered order (owner 2026-12-19): one WhatsApp message
  per order, ever, asking the customer to review what they bought (and us on Google,
  once the Google link is set). The server decides everything — who may send, whether
  it can go, whether it already went — so this only shows what it says. Never
  optimistic: "Sent" appears only after the server says the message went.
*/

type SentInfo = { at: string; byName: string; status: 'sent' | 'retrying' | 'failed' | 'sending' };
type Status = { delivered: boolean; sent: SentInfo | null; blocked: string | null; googleIncluded: boolean };
type SendResult = { outcome: 'sent' | 'retrying' | 'already' | 'not_sent'; message: string; sent: SentInfo | null };

/** The sales team and admin only (the API answers 403 to everyone else). */
export function canSendReviewRequest(user: Parameters<typeof viewerOf>[0]) {
  const v = viewerOf(user);
  return !!v && (v.role === 'admin' || v.team === 'sales');
}

const sentText = (s: SentInfo) =>
  s.status === 'failed'
    ? `Tried on ${formatDateIST(s.at)}${s.byName ? ` by ${s.byName}` : ''}, but WhatsApp refused it. Call the customer instead.`
    : `Review request ${s.status === 'retrying' ? 'is being sent' : 'sent'} on ${formatDateIST(s.at)}${s.byName ? ` by ${s.byName}` : ''}.`;

export default function ReviewWhatsAppButton({ orderId }: { orderId: string }) {
  const user = useContext(AuthContext)?.user;
  const allowed = canSendReviewRequest(user);
  const queryClient = useQueryClient();
  const key = staffKeys.reviewWhatsApp(orderId);

  const status = useQuery({
    queryKey: key,
    queryFn: () => apiClient.get<Status>(`/staff/sales-inbox/reviews/${encodeURIComponent(orderId)}/whatsapp`),
    enabled: allowed && !!orderId,
    retry: false,
  });
  const send = useMutation({
    mutationFn: () => apiClient.post<SendResult>(`/staff/sales-inbox/reviews/${encodeURIComponent(orderId)}/whatsapp`, {}),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      // It also counts as an ask on the Reviews tab, and in the report.
      queryClient.invalidateQueries({ queryKey: staffKeys.salesInbox() }),
    ]),
  });

  if (!allowed || !status.data?.delivered) return null;
  const s = status.data;
  const sent = s.sent ?? (send.data?.sent && send.data.outcome !== 'not_sent' ? send.data.sent : null);

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm" aria-label="Review request">
      <p className="font-semibold text-gray-900">Ask for a review on WhatsApp</p>
      {sent ? (
        <p className={`mt-2 flex items-start gap-1.5 ${sent.status === 'failed' ? 'text-red-700' : 'text-green-800'}`}>
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {sentText(sent)}
        </p>
      ) : (
        <>
          <p className="mt-1 text-gray-600">
            Sends the customer one WhatsApp message with a link to review what they bought
            {s.googleIncluded ? ', and a link to review us on Google' : ''}. It can be sent once per order.
          </p>
          <button
            type="button"
            onClick={() => send.mutate()}
            disabled={!!s.blocked || send.isPending}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#0A5C33] px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
            Send review request
          </button>
          {s.blocked && <p className="mt-2 text-amber-800">{s.blocked}</p>}
        </>
      )}
      {send.data && send.data.outcome !== 'sent' && (
        <p role="status" className={`mt-2 ${send.data.outcome === 'not_sent' ? 'text-red-700' : 'text-gray-700'}`}>{send.data.message}</p>
      )}
      {send.isError && <p role="alert" className="mt-2 text-red-700">{errorMessage(send.error, 'Could not send the review request.')}</p>}
    </section>
  );
}
