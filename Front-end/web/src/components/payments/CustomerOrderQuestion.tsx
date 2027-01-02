'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import OrderPicker from './OrderPicker';
import type { OrderMatch } from './api';

export type ForCustomer = '' | 'yes' | 'no';

/**
 * "Is this for a customer's order?" on a supplier payment that has no order. Yes leads to
 * the order, where Procurement raises it: the order, its margin and its dispatch then all
 * know about it. The server refuses a yes here as well.
 */
export default function CustomerOrderQuestion({ value, onChange }: { value: ForCustomer; onChange: (v: ForCustomer) => void }) {
  const [order, setOrder] = useState<OrderMatch | null>(null);
  const base = usePathname()?.startsWith('/admin') ? '/admin/orders' : '/team/orders';
  return (
    <fieldset className="rounded-lg border border-gray-200 p-3 text-sm">
      <legend className="px-1 text-sm font-semibold text-gray-900">Is this for a customer’s order?</legend>
      <div className="flex gap-4">
        {(['yes', 'no'] as const).map((v) => (
          <label key={v} className="flex cursor-pointer items-center gap-2 text-gray-800">
            <input type="radio" name="for-customer" checked={value === v} onChange={() => onChange(v)} /> {v === 'yes' ? 'Yes' : 'No, it is stock'}
          </label>
        ))}
      </div>
      {value === 'yes' && (
        <div className="mt-3 space-y-2">
          <label htmlFor="pr-customer-order" className="block text-gray-800">Choose the order. Procurement raises this payment there, so everyone on the order sees it.</label>
          <OrderPicker id="pr-customer-order" picked={order} onPick={setOrder} />
          {order
            ? <Link href={`${base}/${order.id}`} className="inline-flex rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700">Open order {order.number}</Link>
            : <p className="text-xs text-gray-600">Only paid orders show here. Not paid yet? Open it from your orders list. Not in the system yet? Log the order first.</p>}
        </div>
      )}
    </fieldset>
  );
}
