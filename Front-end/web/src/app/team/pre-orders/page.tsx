'use client';

import { useAuth } from '@/context/AuthContext';
import StaffPreOrders from '@/components/preorder/StaffPreOrders';

/**
 * Accounts, operations and GTM: confirmed pre-orders from token to balance. Accounts and
 * the Procurement head also approve on-order bookings here.
 */
export default function TeamPreOrdersPage() {
  const team = useAuth().user?.staff?.team;
  const procurement = team === 'procurement';
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">{procurement ? 'On-order approvals' : 'Pre-orders'}</h1>
      <p className="mb-6 text-sm text-gray-500">{procurement
        ? 'Items GTM wants to sell before they arrive. Approve only if we can get the item by the date shown. Accounts decides after you, and the customer pays only after both.'
        : 'Bookings with the 50% token paid. When the product arrives, mark it ready and enter the freight: the customer is asked for the balance. Dispatch opens once the balance is paid.'}</p>
      <StaffPreOrders access={procurement ? 'approvals' : team === 'accounts' ? 'both' : 'bookings'} />
    </div>
  );
}
