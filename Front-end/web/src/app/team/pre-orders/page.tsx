'use client';

import { useAuth } from '@/context/AuthContext';
import StaffPreOrders from '@/components/preorder/StaffPreOrders';

/** Confirmed pre-orders from token to balance. Accounts also approves on-order bookings here. */
export default function TeamPreOrdersPage() {
  const accounts = useAuth().user?.staff?.team === 'accounts';
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Pre-orders</h1>
      <p className="mb-6 text-sm text-gray-500">Bookings with the 50% token paid. When the product arrives, mark it ready and enter the freight: the customer is asked for the balance. Dispatch opens once the balance is paid.</p>
      <StaffPreOrders access={accounts ? 'both' : 'bookings'} />
    </div>
  );
}
