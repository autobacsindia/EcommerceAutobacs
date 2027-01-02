'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api';
import { errorText, type GoogleConnection } from './types';

type Result = { ok: true; connection: GoogleConnection } | { ok: false; message: string };

/**
 * Google's answer is in the address. It is taken out of the address bar first, then sent to the
 * server once: the server accepts each answer a single time, for the admin who started it.
 */
export default function GoogleReturn() {
  const [result, setResult] = useState<Result | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    const q = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', window.location.pathname);
    const [state, code] = [q.get('state'), q.get('code')];
    if (q.get('error') || !state || !code) {
      setResult({ ok: false, message: q.get('error') === 'access_denied' ? 'Google was not given permission, so nothing was connected.' : 'Google did not finish the sign-in, so nothing was connected.' });
      return;
    }
    apiClient.post<{ connection: GoogleConnection }>('/google-connections/finish', { state, code })
      .then((r) => setResult({ ok: true, connection: r.connection }))
      .catch((e) => setResult({ ok: false, message: errorText(e) }));
  }, []);

  if (!result) return <p role="status" className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Connecting the account…</p>;
  return (
    <div role={result.ok ? 'status' : 'alert'} className="max-w-xl space-y-3">
      <h1 className="text-xl font-semibold text-gray-900">{result.ok ? 'Connected' : 'Not connected'}</h1>
      <p className="text-sm text-gray-700">{result.ok ? `${result.connection.serviceLabel} is connected for ${result.connection.account}.` : result.message}</p>
      <Link href="/admin/google-accounts" className="inline-block rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800">Back to Google accounts</Link>
    </div>
  );
}
