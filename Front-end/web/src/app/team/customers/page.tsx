'use client';

import CustomerAccounts from '@/components/accounts/CustomerAccounts';

/** Accounts: website customers, business (B2B) or personal (B2C). */
export default function TeamCustomersPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">Customers · B2B / B2C</h1>
      <p className="mb-6 text-sm text-gray-500">
        Every website customer. Switch an account between business (B2B) and personal (B2C), and edit their
        company name and GSTIN. Business accounts pay the regular website price: no coupons or offers. Every change
        needs a reason and is kept.
      </p>
      <CustomerAccounts />
    </div>
  );
}
