'use client';

import CustomerAccounts from '@/components/accounts/CustomerAccounts';

/** Admin: website customers, business (B2B) or personal (B2C) — same screen as accounts. */
export default function AdminCustomerTypesPage() {
  return (
    <div className="max-w-4xl p-4 md:p-6">
      <h1 className="text-2xl font-bold text-gray-900">Customers · B2B / B2C</h1>
      <p className="mb-6 text-sm text-gray-500">
        Switch a customer between business (B2B) and personal (B2C) and edit their GST details. Business accounts get
        no website offers. Every change needs a reason and is kept.
      </p>
      <CustomerAccounts />
    </div>
  );
}
