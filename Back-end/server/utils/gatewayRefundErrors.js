/**
 * Recognising the one gateway refund failure that is not really a failure.
 *
 * When an admin refunds a payment by hand in the Razorpay DASHBOARD, nothing is written
 * here: the resulting `refund.processed` webhook carries no order / return /
 * cancellation note, so it resolves to nothing and is dropped. The local refund records
 * and `Payment.refundAmount` therefore still read ₹0 refunded, `remainingRefundable`
 * reports full headroom, and the refund button happily claims the order and calls the
 * gateway — which rejects it, because the payment is already fully refunded.
 *
 * The order then lands in `failed` and the button becomes "Retry Refund" for ever. The
 * headroom guard in processRefund documents this as the case it cannot catch ("a guard,
 * NOT a guarantee").
 *
 * Detecting it does not fix anything by itself — the money really is already back with
 * the customer and there is nothing left to send. What it buys is a truthful message
 * and a route out: the admin is told to RECORD the dashboard refund as an offline
 * settlement, which reconciles the books and closes the order.
 *
 * ⚠️ MATCHED ON TEXT, SO IT MUST ONLY EVER BE ADVISORY. Razorpay's wording is not a
 * contract and can change; a false negative just means the admin sees the raw error
 * (today's behaviour), and a false positive must never do anything more than offer a
 * suggestion. Nothing here may gate a money movement.
 */

const ALREADY_REFUNDED_PATTERNS = [
  /fully refunded/i,
  /already been refunded/i,
  /already refunded/i,
  /refund.*exceeds.*amount captured/i,
  /amount is greater than (the )?(amount )?(available|captured)/i,
];

/**
 * Does this gateway error mean "there is nothing left to refund on this payment"?
 * @param {Error|string} err
 * @returns {boolean}
 */
export const isAlreadyRefundedAtGateway = (err) => {
  const message = typeof err === 'string' ? err : (err?.message || '');
  if (!message) return false;
  return ALREADY_REFUNDED_PATTERNS.some((re) => re.test(message));
};

/**
 * Admin-facing explanation + the action that actually resolves it.
 * @param {string} rawMessage - the gateway's own wording, kept so nothing is hidden
 * @returns {string}
 */
export const alreadyRefundedGuidance = (rawMessage) =>
  `Razorpay reports this payment has already been refunded in full ("${rawMessage}"). `
  + 'That usually means the refund was issued by hand in the Razorpay dashboard, which '
  + 'writes nothing back to this system. Nothing more can be sent to the gateway — '
  + 'record it here as a refund settled offline (using the Razorpay refund id as the '
  + 'reference) to reconcile the order and clear it from the refunds queue.';

/**
 * Razorpay's raw wording out of whatever the SDK threw. The SDK rejects with a plain
 * object ({ statusCode, error: { code, description } }), not an Error.
 * @param {unknown} error
 * @returns {string}
 */
export const gatewayDescription = (error) =>
  error?.error?.description
  || error?.description
  || error?.message
  || (error && typeof error === 'object' ? JSON.stringify(error) : String(error ?? ''));

const FORBIDDEN_PATTERNS = [/access is forbidden/i, /\bforbidden\b/i, /not (permitted|authori[sz]ed)/i, /permission/i];
const BALANCE_PATTERNS = [/not have enough balance/i, /insufficient (balance|funds)/i, /low balance/i];

/**
 * A refund failure from Razorpay, in words an admin can act on.
 *
 * Advisory only, like everything else in this file: it picks the WORDS shown on the
 * order page. Whether money may move is decided from Razorpay's numbers (see
 * refundReconcileService), never from this text.
 *
 * @param {unknown} error - what the Razorpay SDK threw
 * @returns {{ code: 'forbidden'|'insufficient_balance'|'already_refunded'|'other',
 *   message: string, raw: string }}
 */
export const describeGatewayRefundError = (error) => {
  const raw = gatewayDescription(error);
  const said = raw ? ` (Razorpay said: ${raw})` : '';

  if (error?.statusCode === 403 || FORBIDDEN_PATTERNS.some((re) => re.test(raw))) {
    return {
      code: 'forbidden',
      raw,
      message: "Razorpay refused: this key can't create refunds. Refund it from the Razorpay "
        + `dashboard, then press Check Razorpay.${said}`,
    };
  }
  if (BALANCE_PATTERNS.some((re) => re.test(raw))) {
    return {
      code: 'insufficient_balance',
      raw,
      message: 'Razorpay balance is too low to send this refund. Add funds in the Razorpay '
        + `dashboard (or wait for new payments to settle), then press Refund again.${said}`,
    };
  }
  if (isAlreadyRefundedAtGateway(raw)) {
    return {
      code: 'already_refunded',
      raw,
      message: 'Razorpay says this payment is already refunded. Press Check Razorpay to '
        + `record it here.${said}`,
    };
  }
  return { code: 'other', raw, message: `Razorpay refused the refund${said || '.'}` };
};

/**
 * Could asking again later give a different answer? True for "Razorpay is not
 * answering" — a network error, a 5xx, a 429, a 401 (our key), and the 403 our live
 * key intermittently gets on reads. False for any other 4xx (a bad or unknown id, a malformed request):
 * Razorpay answered, and it will give the same answer every time.
 *
 * Used only to decide whether a scheduled job should stop early; it never decides
 * whether money may move.
 * @param {unknown} error - what the Razorpay SDK threw
 * @returns {boolean}
 */
export const isTransientGatewayError = (error) => {
  const status = Number(error?.statusCode);
  if (!Number.isFinite(status) || status === 0) return true; // no HTTP answer at all
  // 401/403 are about our key, not this record: every other call would fail the same way.
  if (status >= 500 || status === 429 || status === 403 || status === 401) return true;
  return !(status >= 400 && status < 500);
};

export default {
  isAlreadyRefundedAtGateway, alreadyRefundedGuidance, gatewayDescription, describeGatewayRefundError,
  isTransientGatewayError,
};
