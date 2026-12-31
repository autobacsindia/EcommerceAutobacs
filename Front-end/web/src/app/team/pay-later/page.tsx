'use client';

import PayLaterList from '@/components/payments/payLater/PayLaterList';

/** Accounts and the GTM head: orders the admin let ship before payment. */
export default function TeamPayLaterPage() {
  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900">B2B / B2C and ship before payment</h1>
      <p className="mb-6 text-sm text-gray-500">Approve GTM orders as B2B or B2C with a note. Approved orders can ship before payment; those customers pay by bank transfer that accounts confirms, or by a Razorpay link staff make and share. Nothing is sent to the customer by itself.</p>
      <PayLaterList />
    </div>
  );
}
