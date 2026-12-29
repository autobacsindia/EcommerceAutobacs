'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Hand, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { followUpHref, type CouponFollowUpState, type PickAnswer } from './couponLead';

/**
 * Who is following up this coupon customer, and the button to pick them. Never optimistic:
 * it shows "You" only after the server says so. When someone else was quicker the server
 * answers 409 with who has them, and the row simply shows that.
 */
export default function CouponFollowUp({ path, name, value, canPick }: { path: string; name: string; value: CouponFollowUpState; canPick: boolean }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<CouponFollowUpState | null>(null);
  const [notice, setNotice] = useState('');
  const pick = useMutation({
    mutationFn: () => apiClient.post<PickAnswer>(path, {}),
    onSuccess: (res) => { setPicked(res.followUp); setNotice(''); },
    onError: (e: unknown) => {
      const body = (e as { rawData?: PickAnswer })?.rawData;
      if (body?.followUp) setPicked(body.followUp);
      setNotice(body?.message || errorMessage(e, 'Could not pick this customer. Please try again.'));
    },
    onSettled: () => {
      // The row stays where it is (a refetch would drop it from "To follow up" while they read it).
      for (const queryKey of [staffKeys.leads(), staffKeys.salesInbox(), staffKeys.salesActivity()]) qc.invalidateQueries({ queryKey });
      for (const queryKey of [staffKeys.qrCampaigns(), staffKeys.salesCoupons()]) qc.invalidateQueries({ queryKey, refetchType: 'none' });
    },
  });
  const f = picked ?? value;

  return (
    <div className="mt-2 text-sm">
      {f.state === 'held' && (
        <p className={f.mine ? 'text-emerald-800' : 'text-gray-700'}>
          <Hand className="mr-1 inline h-4 w-4" aria-hidden />
          {f.mine ? 'You are following up' : `${f.name || 'Someone'} is following up`}
          {f.mine && canPick && f.leadId && <>{' · '}<Link href={followUpHref(f)} className="font-medium text-blue-700 underline">Open follow-up</Link></>}
        </p>
      )}
      {f.state === 'held' && f.mine && f.nextAt && (
        <p className={`text-xs ${f.overdue ? 'font-semibold text-red-700' : 'text-gray-500'}`}>{f.overdue ? 'Overdue since' : 'Next follow-up by'} {formatDateTimeIST(f.nextAt)}</p>
      )}
      {f.state === 'closed' && <p className="text-gray-600">Follow-up closed{f.closedReason ? `: ${f.closedReason}` : ''}</p>}
      {f.state === 'bought' && f.leadId && <p className="text-green-800">Bought</p>}
      {(f.result || f.noBuyReason) && f.state !== 'bought' && (
        <p className="text-xs text-gray-600">{[f.result && `Last result: ${f.result}`, f.noBuyReason && `Why not bought: ${f.noBuyReason}`].filter(Boolean).join(' · ')}</p>
      )}
      {f.state === 'free' && (canPick ? (
        <button type="button" disabled={pick.isPending} onClick={() => pick.mutate()} aria-label={`Follow up ${name}`}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {pick.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Hand className="h-4 w-4" />} Follow up
        </button>
      ) : <p className="text-gray-500">Nobody is following up yet</p>)}
      {notice && <p role="alert" className="mt-1 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{notice}</p>}
    </div>
  );
}
