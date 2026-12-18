import { Suspense } from 'react';
import SalesInboxPage from '@/components/staff/salesInbox/SalesInboxPage';

/** GTM: every lead source in one WhatsApp-style inbox (owner 2026-12-18). The older lists stay for now. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <SalesInboxPage />
    </Suspense>
  );
}
