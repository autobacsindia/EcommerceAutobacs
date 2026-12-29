import type { ReactNode } from 'react';
import EntityLink from '@/components/ui/EntityLink';
import { formatDateIST } from '@/lib/datetime';
import { rupees, type ClaimOrder } from '@/lib/orderClaims';

/** One real order, enough to recognise it. `link` only where the viewer is not mid-form. */
export default function OrderSummary({ order, link = false, children }: { order: ClaimOrder; link?: boolean; children?: ReactNode }) {
  return (
    <div className="min-w-0 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 text-gray-900">
        {link
          ? <EntityLink type="order" id={order.id} value={order.orderNumber} label="Order number" />
          : <span className="font-medium">{order.orderNumber}</span>}
        <span className="font-medium">{rupees(order.totalAmount)}</span>
        <span className="text-gray-500">{formatDateIST(order.date)}</span>
      </p>
      <p className="break-words text-gray-600">{[order.customer, order.city].filter(Boolean).join(' · ')}</p>
      <p className="break-words text-xs text-gray-500">{order.items.join(', ')}</p>
      {children}
    </div>
  );
}
