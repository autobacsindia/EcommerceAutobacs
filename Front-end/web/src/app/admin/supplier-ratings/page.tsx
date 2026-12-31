'use client';

import { Suspense } from 'react';
import SupplierRatingsScreen from '@/components/supplierRatings/SupplierRatingsScreen';

/** Admin: every supplier's rating, feedback and history. View only; Procurement gives the feedback. */
export default function AdminSupplierRatingsPage() {
  return (
    <div className="space-y-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Supplier ratings</h1>
        <p className="text-sm text-gray-600">How each supplier did on past orders, as rated by Procurement. Suppliers and customers never see this.</p>
      </div>
      {/* The tab, filters and open supplier live in the address (useSearchParams). */}
      <Suspense fallback={null}><SupplierRatingsScreen first="suppliers" /></Suspense>
    </div>
  );
}
