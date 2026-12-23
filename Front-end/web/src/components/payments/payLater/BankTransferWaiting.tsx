'use client';

import { useContext } from 'react';
import Link from 'next/link';
import AuthContext from '@/context/AuthContext';

/** The customer says they paid by bank transfer: opens the bank transfers list on that order's transfer. */
export default function BankTransferWaiting({ orderNumber }: { orderNumber: string }) {
  const base = useContext(AuthContext)?.user?.role === 'admin' ? '/admin' : '/team';
  return (
    <p className="text-xs text-blue-800">
      <Link href={`${base}/bank-transfers?${new URLSearchParams({ q: orderNumber })}`} className="underline decoration-blue-300 underline-offset-2 hover:decoration-blue-800">
        A bank transfer is waiting for accounts to check.
      </Link>
    </p>
  );
}
