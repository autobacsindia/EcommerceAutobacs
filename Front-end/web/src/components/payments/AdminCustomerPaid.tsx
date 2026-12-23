'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { staffKeys } from '@/hooks/queries/keys';
import BankTransferForm from '@/components/staff/sales/BankTransferForm';
import { payLaterKeys } from './payLater/api';

/** The parts of GET /orders/:id this reads (staff see the whole order). */
export interface CustomerPaidOrder {
  _id: string;
  orderNumber?: string;
  status: string;
  paymentStatus?: string;
  totalAmount: number;
  salesUser?: unknown;
  bankTransferPendingAt?: string | null;
  payLater?: { approvedAt?: string | null } | null;
  paymentParts?: Array<{ status?: string }> | null;
}

/** Shipped-before-payment orders still owed (server: config/payLater.js PAY_LATER_OPEN_STATUSES). */
const PAY_LATER_OPEN = ['processing', 'shipped', 'delivered'];

/** A salesperson's order still owed in full. Mirrors recordBankTransfer, which decides. */
export function isOwedSalesOrder(o: CustomerPaidOrder): boolean {
  if (!o.salesUser || o.paymentStatus !== 'pending') return false;
  if ((o.paymentParts ?? []).some((p) => p.status === 'paid')) return false;
  return o.status === 'awaiting_payment' || (!!o.payLater?.approvedAt && PAY_LATER_OPEN.includes(o.status));
}

/**
 * Admin order page: record that the customer already paid into the bank, for a
 * salesperson's order nobody else can record it on (they left, or are away). The
 * same form and endpoint the salesperson uses: it never marks the order paid —
 * accounts still confirms the money. Renders nothing on any other order.
 */
export default function AdminCustomerPaid(props: { order: CustomerPaidOrder; onChanged?: () => void }) {
  return isOwedSalesOrder(props.order) ? <RecordPayment {...props} /> : null;
}

function RecordPayment({ order, onChanged }: { order: CustomerPaidOrder; onChanged?: () => void }) {
  const queryClient = useQueryClient();
  const orderNumber = order.orderNumber ? `#${order.orderNumber.replace(/^#/, '')}` : `#${order._id.slice(-8).toUpperCase()}`;

  if (order.bankTransferPendingAt) {
    return (
      <p className="text-sm text-blue-800">
        This customer&apos;s payment is recorded and waiting for accounts to check the bank.{' '}
        <Link href={`/admin/bank-transfers?${new URLSearchParams({ q: orderNumber })}`} className="font-medium underline">See it in Bank transfers</Link>
      </p>
    );
  }

  return (
    <BankTransferForm
      order={{ id: order._id, orderNumber, totalAmount: order.totalAmount }}
      onDone={() => {
        queryClient.invalidateQueries({ queryKey: payLaterKeys.all });
        queryClient.invalidateQueries({ queryKey: staffKeys.orders() });
        onChanged?.();
      }}
    />
  );
}
