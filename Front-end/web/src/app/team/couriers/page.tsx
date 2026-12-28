'use client';

import { Suspense } from 'react';
import { useAuth } from '@/context/AuthContext';
import CourierPartners from '@/components/payments/CourierPartners';

/**
 * Courier partners in the team panel: procurement and operations keep the list and
 * record what each courier is owed; accounts sees every courier payment and approves
 * them (from the payment). The API enforces all of it.
 */
export default function TeamCouriersPage() {
  const { user } = useAuth();
  const team = user?.staff?.team;
  if (team !== 'procurement' && team !== 'operations' && team !== 'accounts') {
    return <p className="text-sm text-gray-600">Courier partners are kept by procurement and operations.</p>;
  }
  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Courier partners</h1>
        <p className="text-sm text-gray-500">
          {team === 'accounts'
            ? 'What we owe each courier. Open a payment to approve, hold or decline it; the admin pays approved ones together.'
            : 'Save each courier once, then record what we owe them. Accounts approves; the admin pays.'}
        </p>
      </div>
      {/* Its payments keep their filters in the address (useSearchParams): inside Suspense. */}
      <Suspense fallback={null}><CourierPartners canEdit={team !== 'accounts'} /></Suspense>
    </div>
  );
}
