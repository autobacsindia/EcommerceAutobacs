'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import NewSalesOrderForm from '@/components/staff/sales/NewSalesOrderForm';

/**
 * `?from=<orderId>` starts the form with that order's customer and address.
 * `?leadKind=lead|meta&lead=<id>` ("Make a quote" on a lead) starts it from the lead
 * and links the quotation to it. Only ids in the URL: the details are read from the server.
 */
function Form() {
  const params = useSearchParams();
  const kind = params.get('leadKind');
  const leadId = params.get('lead');
  const fromLead = (kind === 'lead' || kind === 'meta') && leadId ? { kind, id: leadId } as const : null;
  return <NewSalesOrderForm fromOrderId={params.get('from')} fromLead={fromLead} />;
}

/**
 * GTM: a quotation for a phone / WhatsApp customer. It is shared first; when the
 * customer agrees it becomes the order and payment is requested on it.
 */
export default function NewSalesOrderPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">New quotation</h1>
      <p className="mb-6 text-sm text-gray-500">For a customer who called or messaged. Share the quotation PDF; when they agree, create the order and share how to pay. For an item that is coming later, save the quotation and then press “On-order booking” on it.</p>
      <Suspense fallback={null}>
        <Form />
      </Suspense>
    </div>
  );
}
