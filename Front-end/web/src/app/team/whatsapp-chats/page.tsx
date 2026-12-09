import { Suspense } from 'react';
import WhatsAppChatsPage from '@/components/staff/whatsapp/WhatsAppChatsPage';

/** Customer WhatsApp chats. ?phone=… opens one chat (useSearchParams needs the Suspense). */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <WhatsAppChatsPage />
    </Suspense>
  );
}
