'use client';

import { useOrderClaimPolicy } from '@/hooks/queries/useOrderClaims';
import { errorText } from '@/lib/googleReviews';
import ClaimForm from './ClaimForm';
import ClaimList from './ClaimList';

/**
 * Website orders claimed by GTM, for every panel. What shows is what the server says
 * this person may do: a seller sends claims and sees their own; the marketing head and
 * the admin get the queue.
 */
export default function OrderClaimsScreen() {
  const { data: policy, isLoading, error } = useOrderClaimPolicy();
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{policy?.canDecide ? 'Claimed website orders' : 'Claim a website order'}</h1>
        <p className="text-sm text-gray-500">
          {policy?.canDecide
            ? 'A salesperson handled these website orders by phone. Approve one to credit them, or reject it with a reason. The points come from the order.'
            : 'A customer called you about a website order? Add it here. When the marketing head approves it, you get its Roav Points.'}
        </p>
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{errorText(error, 'Could not load this page. Please try again.')}</p>
      ) : isLoading || !policy ? (
        <div aria-label="Loading" className="space-y-3">
          <div className="h-40 animate-pulse rounded-xl bg-gray-100" />
          <div className="h-20 animate-pulse rounded-xl bg-gray-100" />
        </div>
      ) : policy.canSubmit ? (
        <><ClaimForm /><ClaimList mode="mine" /></>
      ) : policy.canDecide ? (
        <ClaimList mode="queue" />
      ) : (
        <p className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-600">Website orders are claimed by GTM sellers and approved by the marketing head or an admin.</p>
      )}
    </div>
  );
}
