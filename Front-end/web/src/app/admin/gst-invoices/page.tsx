'use client';

import GstInvoicesPending from '@/components/orders/GstInvoicesPending';
import WithAddressParams from '@/components/ui/WithAddressParams';

/** Dispatched orders still waiting for their GST invoice (made in Zoho by Accounts). */
export default function GstInvoicesPage() {
  return (
    <div className="max-w-4xl p-4 md:p-6">
      <h1 className="text-2xl font-bold text-gray-900">GST invoices</h1>
      <p className="mb-6 text-sm text-gray-500">
        Orders that have left us but have no GST invoice yet. Open the order, upload the invoice from Zoho, then send it to the customer.
      </p>
      <WithAddressParams render={(p) => <GstInvoicesPending key={`${p.get('show')}|${p.get('focus')}`} initialShow={p.get('show')} focus={p.get('focus')} />} />
    </div>
  );
}
