import { Suspense } from 'react';
import Logins from '@/components/hr/Logins';

export default function HrLoginsPage() {
  return <Suspense fallback={null}><Logins /></Suspense>;
}
