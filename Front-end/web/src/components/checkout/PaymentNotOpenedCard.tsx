'use client';

import Link from 'next/link';
import { AlertTriangle, Loader2, RotateCcw } from 'lucide-react';

interface PaymentNotOpenedCardProps {
  /** Already customer-facing (see lib/paymentOpenFailure). */
  message: string;
  /** false → the server refused this order for good; no retry button. */
  retryable: boolean;
  retrying: boolean;
  onRetry: () => void;
  /** Signed-in customers can open the order; guests have no order page to go to. */
  orderHref: string | null;
}

/**
 * Shown on the Review step when the order was created but the payment window never
 * opened. It replaces Place Order: the cart was already turned into this order on the
 * server, so a second Place Order could only fail with "Your cart is empty" (or, with a
 * refilled cart, create a duplicate order). Retrying pays the SAME order.
 */
export default function PaymentNotOpenedCard({ message, retryable, retrying, onRetry, orderHref }: PaymentNotOpenedCardProps) {
  return (
    <div role="alert" className="mb-4 rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-5">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-yellow-700" aria-hidden="true" />
        <div className="flex-1">
          <h3 className="mb-1 font-display font-bold text-yellow-700">
            {retryable ? "Payment didn't open" : 'This order can’t be paid'}
          </h3>
          <p className="mb-4 font-display text-sm text-ink/70">{message}</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {retryable && (
              <button
                type="button"
                onClick={onRetry}
                disabled={retrying}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 py-3 font-display font-bold uppercase tracking-[0.12em] text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-obsidian-deep disabled:text-ink-muted"
              >
                {retrying ? (
                  <><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /><span>Opening payment…</span></>
                ) : (
                  <><RotateCcw className="h-5 w-5" aria-hidden="true" /><span>Try payment again</span></>
                )}
              </button>
            )}
            {orderHref ? (
              <Link
                href={orderHref}
                className="flex items-center justify-center rounded-lg border border-hairline bg-obsidian-raised px-5 py-3 font-display font-bold text-ink/70 transition-colors hover:text-ink"
              >
                View order
              </Link>
            ) : (
              !retryable && (
                <Link
                  href="/products"
                  className="flex items-center justify-center rounded-lg border border-hairline bg-obsidian-raised px-5 py-3 font-display font-bold text-ink/70 transition-colors hover:text-ink"
                >
                  Continue shopping
                </Link>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
