'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { payLaterKeys, type PayLaterState } from './api';

/**
 * "Ship before payment": staff make a Razorpay link by hand, after the parcel left.
 * Nothing is sent to the customer; staff share it. Making a new one closes the old
 * one. The server decides who may and whether it is possible.
 */
export default function PayLaterLinkButton({ orderId, state, bankTransferPending = false, onDone }: {
  orderId: string; state: PayLaterState; bankTransferPending?: boolean; onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const make = useMutation({
    mutationFn: () => apiClient.post(`/staff/orders/${encodeURIComponent(orderId)}/pay-later/link`, {}),
    onSuccess: () => {
      showActionMessage({
        id: `pay-later-link:${orderId}`,
        title: 'Payment link ready',
        detail: 'It works for 48 hours. It was not sent to the customer.',
        next: 'share the link with the customer yourself.',
      });
      queryClient.invalidateQueries({ queryKey: payLaterKeys.all });
      queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
      onDone?.();
    },
  });
  if (!state.due || !state.dispatchedAt || state.linkBlocked || bankTransferPending) return null;
  return (
    <div className="space-y-1">
      <button type="button" disabled={make.isPending}
        onClick={() => { if (!state.payUrl || window.confirm('Make a new link? The current link will stop working.')) make.mutate(); }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
        <Link2 className="h-3.5 w-3.5" /> {make.isPending ? 'Making the link…' : state.payUrl ? 'Make a new payment link' : 'Make payment link'}
      </button>
      {make.isError && <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">{errorMessage(make.error, 'Could not make the payment link.')}</p>}
    </div>
  );
}
