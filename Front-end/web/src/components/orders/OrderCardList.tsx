'use client';

import Link from 'next/link';
import { ChevronRight, Pin } from 'lucide-react';
import { ORDER_STATUS_COLORS, ORDER_STATUS_LABELS, PAYMENT_STATUS_COLORS, PAYMENT_STATUS_LABELS } from '@/lib/constants';
import { formatDateIST, formatTimeIST } from '@/lib/datetime';

/** The fields a phone card shows — a subset of the orders page's row. */
export interface OrderCardData {
  _id: string;
  orderNumber?: string;
  user?: { name?: string } | null;
  totalAmount: number;
  /** Extra charges on top of the original total (server figures; null when none). */
  extras?: { added: number; totalToCollect: number } | null;
  status: string;
  paymentStatus?: string;
  paidAt?: string | null;
  createdAt: string;
  pinned?: boolean;
  /** Business buyer: type + GSTIN (ADMIN_LIST_FIELDS). Absent on legacy orders. */
  buyer?: { type?: 'individual' | 'enterprise'; gstin?: string };
}

interface Props {
  orders: OrderCardData[];
  /** `/admin` or `/team` — where the order's page lives. */
  panelBase: string;
  selected: string[];
  onToggle: (id: string) => void;
}

const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Phones only (md:hidden): one card per order — number, customer, total,
 * status, payment and date — instead of the 11-column table, which on a 375px
 * screen showed only the order number until you swiped sideways.
 *
 * Read-only on purpose: the status dropdown, Sold by and refund badge stay in
 * the desktop table and on the order's own page, one tap away. The tick box
 * keeps bulk actions working on a phone.
 */
export default function OrderCardList({ orders, panelBase, selected, onToggle }: Props) {
  return (
    <ul className="space-y-3 md:hidden" data-testid="order-cards">
      {orders.map((order) => {
        const number = order.orderNumber || order._id.slice(-8);
        const when = order.paidAt || order.createdAt;
        // Before payment, fulfilment hasn't started: the payment state is the status.
        const awaiting = order.status === 'awaiting_payment';
        // A card has no "Payment" column heading, so say it in full:
        // "Awaiting payment" / "Payment failed", not the bare "Awaiting" / "Failed".
        const payment = order.paymentStatus || 'pending';
        const statusLabel = awaiting
          ? payment === 'pending'
            ? 'Awaiting payment'
            : `Payment ${(PAYMENT_STATUS_LABELS[payment] || payment).toLowerCase()}`
          : ORDER_STATUS_LABELS[order.status] || order.status;
        const statusColor = awaiting
          ? PAYMENT_STATUS_COLORS[order.paymentStatus || ''] || 'bg-gray-100 text-gray-800'
          : ORDER_STATUS_COLORS[order.status] || 'bg-gray-100 text-gray-800';
        const isSelected = selected.includes(order._id);
        return (
          <li
            key={order._id}
            className={`relative rounded-lg border shadow-sm ${
              order.pinned ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-white'
            } ${isSelected ? 'ring-2 ring-blue-500' : ''}`}
          >
            <div className="flex items-start gap-3 p-4">
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggle(order._id)}
                aria-label={`Select order #${number}`}
                // Above the card's link so a tick never opens the order.
                className="relative z-10 mt-1 h-5 w-5 shrink-0 rounded text-blue-600 focus:ring-blue-500"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <Link
                    href={`${panelBase}/orders/${order._id}`}
                    className="flex min-w-0 items-center gap-1 font-semibold text-gray-900 after:absolute after:inset-0"
                  >
                    {order.pinned && <Pin className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Pinned" />}
                    <span className="truncate">#{number}</span>
                  </Link>
                  <span className="shrink-0 text-right font-semibold text-gray-900">
                    {rupees(order.extras && order.extras.added > 0 ? order.extras.totalToCollect : order.totalAmount)}
                    {order.extras && order.extras.added > 0 && (
                      <span className="block text-[11px] font-medium text-indigo-700">incl. {rupees(order.extras.added)} extra</span>
                    )}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-sm text-gray-600">{order.user?.name || 'N/A'}</p>
                {order.buyer?.type === 'enterprise' && (
                  <p className="mt-0.5 text-xs font-medium text-amber-700">
                    Business (GST)
                    {order.buyer.gstin && <span className="ml-1 break-all font-mono text-gray-700">GSTIN {order.buyer.gstin}</span>}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statusColor}`}>{statusLabel}</span>
                  {!awaiting && order.paymentStatus && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        PAYMENT_STATUS_COLORS[order.paymentStatus] || 'bg-gray-100 text-gray-800'
                      }`}
                    >
                      {PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus}
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  {order.paidAt ? 'Paid' : 'Created'} {formatDateIST(when)} {formatTimeIST(when, '')}
                </p>
              </div>
              <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
