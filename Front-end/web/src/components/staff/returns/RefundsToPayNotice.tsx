'use client';

/**
 * Admin: "a customer refund is waiting for you to pay".
 *
 * A bank-transfer return refund that Accounts sent to the admin is NOT a payment
 * request, so it never appears under Payments → "To pay"; it is paid on
 * /admin/approvals ("Customer refunds to pay"). This notice sits on the screens
 * an admin looks at for money to send, and points there. It reads the same
 * `payout` queue as that list (one query — the two cannot disagree), shows
 * nothing when the queue is empty or cannot be read, and changes no money.
 */
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { HandCoins } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { rupees } from '@/components/staff/sales/types';

type Page = { summary?: { count: number; capped: boolean; total?: number | null } };

export const REFUNDS_TO_PAY_HREF = '/admin/approvals';

export default function RefundsToPayNotice() {
  const q = useQuery({
    // Under returns(): paying or sending back a refund (which invalidates returns()) refreshes it.
    queryKey: staffKeys.returnPayoutNotice(),
    queryFn: () => apiClient.get<Page>('/staff/returns?queue=payout'),
    refetchInterval: 60_000,
  });
  const count = q.data?.summary?.count ?? 0;
  if (!count) return null;
  const total = q.data?.summary?.total;
  const many = `${count}${q.data?.summary?.capped ? '+' : ''}`;
  return (
    <Link href={REFUNDS_TO_PAY_HREF} role="status"
      className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
      <HandCoins className="h-4 w-4 shrink-0" aria-hidden />
      <span className="font-semibold">
        {many} customer refund{count === 1 ? '' : 's'} waiting for you to pay{total ? ` — ${rupees(total)}` : ''}
      </span>
      <span className="text-amber-800">Approved by Accounts. These are not in the “To pay” list below.</span>
      <span className="ml-auto font-medium underline">Open refunds to pay</span>
    </Link>
  );
}
