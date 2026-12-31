'use client';

import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { tokenManager } from '@/lib/http/tokenManager';
import { shouldShareOnPhone } from '@/lib/phoneShare';

/** The same filename the server sends (and the paid-order email attaches). */
export function filenameFrom(disposition: string | null, fallback: string): string {
  const m = /filename="?([^";]+)"?/i.exec(disposition ?? '');
  return m?.[1]?.trim() || fallback;
}

/**
 * "Download summary" — the paid order's ORDER SUMMARY PDF (the one the customer
 * was emailed; not a tax invoice), for a salesperson to forward on WhatsApp.
 *
 * On a phone it opens the share sheet with the PDF attached, so WhatsApp is one
 * tap away; on a computer (or a browser that can't share files) it always downloads.
 * The server decides who may download and refuses unpaid orders; this shows its
 * message as it is.
 */
export default function DownloadSummaryButton({ orderId, orderNumber }: { orderId: string; orderNumber?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setBusy(true);
    setError('');
    try {
      const headers = { ...(tokenManager.getHeaders() as Record<string, string>) };
      delete headers['Content-Type'];
      const res = await fetch(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/order-summary`, { headers, credentials: 'include' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || 'Could not download the order summary.');
      }
      const blob = await res.blob();
      const name = filenameFrom(res.headers.get('Content-Disposition'), `order-summary-${orderNumber || orderId}.pdf`);
      const file = new File([blob], name, { type: 'application/pdf' });
      if (shouldShareOnPhone([file])) {
        try {
          await navigator.share({ files: [file], title: name });
          return;
        } catch (e) {
          if ((e as Error).name === 'AbortError') return; // closed the share sheet
          // Any other share failure: fall back to a plain download.
        }
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      setError((e as Error).message || 'Could not download the order summary.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        title="The order summary the customer was emailed — not a tax invoice"
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
      >
        <FileDown className="h-4 w-4" aria-hidden />
        {busy ? 'Preparing…' : 'Download summary'}
      </button>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
