'use client';

import CourierPartners from '@/components/payments/CourierPartners';

/** Admin: courier partners and their payments. Paying them is under Payments → Courier partners — to pay. */
export default function AdminCouriersPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Courier partners</h1>
        <p className="text-sm text-gray-600">Kept apart from suppliers. Pay a partner&apos;s approved payments together in Payments → “Courier partners — to pay”.</p>
      </div>
      <CourierPartners canEdit />
    </div>
  );
}
