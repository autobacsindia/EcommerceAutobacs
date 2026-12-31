'use client';

import { Suspense } from 'react';
import { useAuth } from '@/context/AuthContext';
import SupplierRatingsScreen from '@/components/supplierRatings/SupplierRatingsScreen';

/** Procurement: judge suppliers on past orders, and see how each has done. The API enforces who may. */
export default function TeamSupplierRatingsPage() {
  const { user } = useAuth();
  if (user?.staff?.team !== 'procurement') return <p className="text-sm text-gray-600">Supplier ratings are kept by Procurement.</p>;
  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Supplier ratings</h1>
        <p className="text-sm text-gray-500">Rate suppliers on finished orders, then choose better ones next time. Suppliers and customers never see this.</p>
      </div>
      {/* The tab, filters and open supplier live in the address (useSearchParams). */}
      <Suspense fallback={null}><SupplierRatingsScreen first="orders" /></Suspense>
    </div>
  );
}
