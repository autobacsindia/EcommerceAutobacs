'use client';

import StaffPreOrders from '@/components/preorder/StaffPreOrders';

/** Admin: confirmed pre-orders from token to balance. */
export default function AdminPreOrdersPage() {
  return (
    <div className="max-w-4xl p-4 md:p-6">
      <h1 className="text-2xl font-bold text-gray-900">Pre-orders</h1>
      <p className="mb-6 text-sm text-gray-500">Bookings with the 50% token paid. When the product arrives, mark it ready and enter the freight: the customer is asked for the balance. Dispatch opens once the balance is paid.</p>
      <StaffPreOrders access="bookings" />
    </div>
  );
}
