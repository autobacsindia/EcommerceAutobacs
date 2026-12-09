'use client';

import CustomerMessagesPage from '@/components/staff/messages/CustomerMessagesPage';

/** Marketing: the same message history the admin sees (the API allows admin + marketing only). */
export default function MarketingCustomerMessagesPage() {
  return <CustomerMessagesPage />;
}
