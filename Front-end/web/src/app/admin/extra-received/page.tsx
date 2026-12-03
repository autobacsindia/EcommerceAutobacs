'use client';

import ExtraReceivedSummary from '@/components/payments/extras/ExtraReceivedSummary';

/** Money customers paid outside the website on top of their order, recorded by the admin / Marketing head. */
export default function ExtraReceivedPage() {
  return (
    <div className="max-w-6xl p-4 md:p-6">
      <h1 className="text-2xl font-bold text-gray-900">Extra payments received</h1>
      <p className="mb-6 text-sm text-gray-500">Extra money a customer already paid outside the website (UPI / bank), added on their order with a screenshot. The original order stays as it was; the new total is the original plus what was received. Voided entries are shown but not counted.</p>
      <ExtraReceivedSummary />
    </div>
  );
}
