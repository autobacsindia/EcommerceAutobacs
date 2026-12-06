'use client';

import ApprovalsInbox from '@/components/payments/ApprovalsInbox';
import { Suspense } from 'react';
import WithAddressParams from '@/components/ui/WithAddressParams';
import { ReturnList } from '@/components/staff/returns/ReturnsBoard';

/** Admin: the same list accounts works from — the admin may decide anything, own entries included. */
export default function AdminApprovalsPage() {
  return (
    <div className="max-w-4xl space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Waiting for approval</h1>
        <p className="text-sm text-gray-500">
          What accounts decides, across orders: payments and expenses, supplier refunds and credit, supplier changes. Each order keeps who proposed, who decided, when and why.
        </p>
      </div>
      {/* Bank-transfer return refunds Accounts sent for the admin to pay (owner, 2026-12-05). */}
      <section className="space-y-2" aria-label="Customer refunds to pay">
        <h2 className="text-lg font-semibold text-gray-900">Customer refunds to pay</h2>
        <p className="text-sm text-gray-500">
          Bank-transfer orders: Accounts sent the customer&apos;s bank details. Pay it from the bank, then record the UTR here — or send it back with a reason.
        </p>
        <Suspense>
          <ReturnList queue="payout" showRefund />
        </Suspense>
      </section>
      <WithAddressParams render={(p) => <ApprovalsInbox key={p.get('focus') ?? ''} focus={p.get('focus')} />} />
    </div>
  );
}
