'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';

/**
 * "Check Razorpay" — asks the server to look up this order's refunds on Razorpay and
 * record any it has no record of (typically a refund made by hand in the Razorpay
 * dashboard). It never sends money; a second press changes nothing.
 *
 * `auto` runs the same check once, quietly, when an order that still shows a refund
 * owed is opened — so a dashboard refund clears without anyone pressing anything. A
 * quiet run only speaks up when it actually changed something.
 */

interface CheckResult {
  message?: string;
  recorded?: unknown[];
  settled?: unknown[];
  unmatched?: unknown[];
}

interface Props {
  orderId: string;
  /** Run once on mount, quietly. */
  auto?: boolean;
  onChanged?: () => void;
  disabled?: boolean;
}

export default function CheckRazorpayButton({ orderId, auto = false, onChanged, disabled = false }: Props) {
  const [busy, setBusy] = useState(false);
  const autoRan = useRef<string | null>(null);

  const run = async (quiet: boolean) => {
    setBusy(true);
    try {
      const res = await apiClient.post<CheckResult>(API_ENDPOINTS.REFUND_CHECK_RAZORPAY(orderId), {});
      const changed = (res.recorded?.length || 0) + (res.settled?.length || 0) > 0;
      const odd = (res.unmatched?.length || 0) > 0;
      if (changed) toast.success(res.message || 'Recorded the refund found on Razorpay.', { duration: 10000 });
      else if (odd) toast.error(res.message || 'Razorpay shows a refund that does not match.', { duration: 15000 });
      else if (!quiet) toast(res.message || 'Everything already matches Razorpay.', { duration: 8000 });
      if (changed) onChanged?.();
    } catch (err: any) {
      if (!quiet) toast.error(err?.message || 'Could not check Razorpay. Try again in a minute.', { duration: 10000 });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!auto || autoRan.current === orderId) return;
    autoRan.current = orderId;
    run(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, orderId]);

  return (
    <button
      type="button"
      onClick={() => run(false)}
      disabled={busy || disabled}
      className="w-full px-4 py-2 border border-gray-300 text-gray-700 text-sm font-medium rounded-md hover:bg-gray-50 disabled:opacity-60"
    >
      {busy ? 'Checking Razorpay…' : 'Check Razorpay'}
    </button>
  );
}
