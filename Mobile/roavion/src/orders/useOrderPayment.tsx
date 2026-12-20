/**
 * "Pay now" for an unpaid order on the order screen.
 *
 * Same protections as checkout (src/checkout/pendingOrder.ts):
 * - the payment Razorpay reports is remembered BEFORE the server is asked to
 *   confirm it, so a failed confirm never leads to a second payment — the button
 *   then only re-asks the server ("Confirm my payment");
 * - 409 ORDER_ALREADY_PAID from create-order = already paid, never pay again;
 * - nothing on the phone marks the order paid: the screen re-reads the order
 *   until the server (webhook / verify-payment) shows it.
 */
import { useRef, useState } from 'react';
import { confirmOrderPayment, openOrderPayment } from '../checkout/payment';
import { markPaid, type PendingOrder } from '../checkout/pendingOrder';
import { RazorpaySheet } from '../checkout/RazorpaySheet';
import type { PaymentMessage } from '../checkout/razorpayPage';
import { haptic } from '../ui';

export function useOrderPayment({ orderId, prefill, onSettled }: {
  orderId: string;
  prefill: { name: string; email: string; phone: string };
  /** The server says it is paid (or may be): re-read the order and start watching it. */
  onSettled: (outcome: 'paid' | 'already-paid' | 'expired') => void;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const pendingRef = useRef<PendingOrder | null>(null);

  const confirm = async (response: Record<string, string>) => {
    setBusy(true);
    try {
      const { confirmed, reason } = await confirmOrderPayment(orderId, response);
      if (!confirmed) {
        setUnconfirmed(true);
        setError(
          `Your payment went through, but we could not confirm it yet${reason ? ` (${reason})` : ''}. ` +
            'Do not pay again — tap “Confirm my payment” when you have signal, or pull down to refresh in a minute.',
        );
        return;
      }
      pendingRef.current = null;
      setUnconfirmed(false);
      setError('');
      haptic.success();
      onSettled('paid');
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    if (busy || html) return; // a double tap must not open two payments
    setError('');
    // Money already taken but not confirmed: only confirm it, never pay again.
    if (pendingRef.current?.paidResponse) return confirm(pendingRef.current.paidResponse);
    setBusy(true);
    try {
      const res = await openOrderPayment(orderId, prefill);
      if (res.kind === 'already-paid') {
        haptic.success();
        onSettled('already-paid');
      } else if (res.kind === 'expired') {
        setError(res.message || 'This checkout has expired. You can put the items back in your cart.');
        onSettled('expired');
      } else {
        setHtml(res.html);
      }
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Payment could not be started. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const onMessage = (msg: PaymentMessage) => {
    setHtml(null);
    if (msg.type === 'cancelled') return setError('Payment was cancelled — nothing was charged. You can try again.');
    if (msg.type === 'failed') return setError(msg.message || 'Payment failed. Nothing was charged — you can try again.');
    pendingRef.current = markPaid(pendingRef.current, orderId, msg.response);
    void confirm(msg.response);
  };

  return {
    pay,
    busy,
    error,
    unconfirmed,
    sheet: <RazorpaySheet html={html} onMessage={onMessage} />,
  };
}
