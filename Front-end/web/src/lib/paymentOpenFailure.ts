import { httpStatusOf } from '@/lib/reportClientError';

/**
 * "The payment window never opened" — the order exists, nothing was charged.
 *
 * This is the step between POST /orders (which empties the cart server-side) and
 * Razorpay's window appearing: the gateway script, POST /razorpay/create-order, and
 * building the window. A failure here used to leave the customer on the Review step
 * with a raw gateway error and a Place Order button that could only answer "Your cart
 * is empty". Tagging the error lets checkout offer a retry on the SAME order instead.
 *
 * Display only: it changes what the customer is told and which button they see, never
 * an amount, an order state, or how a payment is verified.
 */
export const PAYMENT_NOT_OPENED = 'PAYMENT_NOT_OPENED' as const;

export const PAYMENT_OPEN_FRIENDLY_MESSAGE =
  "We couldn't open the payment window. Your order is saved and nothing has been charged — please try again.";

export interface PaymentOpenFailure extends Error {
  code: typeof PAYMENT_NOT_OPENED;
  orderId: string;
  /**
   * false when the server refused the order for a reason a retry cannot change
   * (expired checkout, cancelled, already paid, not found). Its own message says why.
   */
  retryable: boolean;
}

/** Messages the hook writes itself that already tell the customer what to do. */
const SELF_EXPLANATORY = [/no internet connection/i, /ad ?blockers?/i];

export function describeOpenFailure(err: unknown): { message: string; retryable: boolean } {
  const status = httpStatusOf(err);
  const raw = (err as { message?: unknown } | null)?.message;
  const message = typeof raw === 'string' ? raw.trim() : '';

  // A 4xx is the server's considered answer about THIS order (409 expired / cancelled /
  // already paid, 404 not found). Its message is written for customers; trying again
  // would get the same answer. 408 and 429 are "not now", so they stay retryable.
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return { message: message || PAYMENT_OPEN_FRIENDLY_MESSAGE, retryable: false };
  }

  if (message && SELF_EXPLANATORY.some((re) => re.test(message))) {
    return { message, retryable: true };
  }

  // 5xx, timeouts, gateway outages: the raw text ("Failed to create Razorpay order:
  // Authentication failed") means nothing to a shopper. It still reaches Website errors.
  return { message: PAYMENT_OPEN_FRIENDLY_MESSAGE, retryable: true };
}

export function toPaymentOpenFailure(err: unknown, orderId: string): PaymentOpenFailure {
  const { message, retryable } = describeOpenFailure(err);
  const failure = new Error(message) as PaymentOpenFailure;
  failure.code = PAYMENT_NOT_OPENED;
  failure.orderId = orderId;
  failure.retryable = retryable;
  return failure;
}

export function isPaymentOpenFailure(err: unknown): err is PaymentOpenFailure {
  return (err as { code?: unknown } | null)?.code === PAYMENT_NOT_OPENED;
}
