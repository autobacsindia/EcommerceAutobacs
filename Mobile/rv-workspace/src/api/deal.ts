/**
 * Getting paid on an order that came from a quotation (RV web: /team/sales/orders/:id),
 * through the panel's own endpoints with the app's Bearer login:
 *
 *   POST /staff/sales/orders/:id/payment-parts { amounts: [rupees] }   create the Razorpay link(s)
 *   POST /staff/sales/orders/:id/payment-parts/:partId/cancel {}       cancel one waiting / expired link
 *   POST /staff/sales/orders/:id/hold { until: YYYY-MM-DD, note }      "On hold — customer thinking"
 *   POST /staff/sales/orders/:id/resume {}
 *   POST /staff/sales/orders/:id/cancel {}                             cancel an UNPAID order
 *
 * MONEY PATH. The phone never works out an amount: the only figure it sends is the
 * server's own `payment.amountToRequest`, back to the server, which refuses anything
 * that does not add up to what is still to request. Nothing here marks anything
 * paid — only Razorpay's verified webhook (or accounts, for a bank transfer) does.
 * RV web sends no idempotency key or version on these; a second press is refused by
 * the server's own state check ("already paid or closed" / "must add up to ₹0").
 * After every answer the screen reads the order again and shows only that.
 */
import type { Http } from './http';

const enc = encodeURIComponent;
const O = '/staff/sales/orders';

/** Exported for tests: the exact paths. */
export const dealPaths = {
  paymentParts: (orderId: string) => `${O}/${enc(orderId)}/payment-parts`,
  cancelPart: (orderId: string, partId: string) => `${O}/${enc(orderId)}/payment-parts/${enc(partId)}/cancel`,
  hold: (orderId: string) => `${O}/${enc(orderId)}/hold`,
  resume: (orderId: string) => `${O}/${enc(orderId)}/resume`,
  cancel: (orderId: string) => `${O}/${enc(orderId)}/cancel`,
};

export interface DealApi {
  /** One link for the whole amount the SERVER says no link covers yet (`payment.amountToRequest`, passed straight back). */
  requestPayment(orderId: string, serverAmountToRequest: number): Promise<void>;
  cancelPart(orderId: string, partId: string): Promise<void>;
  holdOrder(orderId: string, body: { until: string; note: string }): Promise<void>;
  resumeOrder(orderId: string): Promise<void>;
  cancelOrder(orderId: string): Promise<void>;
}

export function createDealApi(http: Http): DealApi {
  return {
    requestPayment: async (orderId, amount) => { await http.post(dealPaths.paymentParts(orderId), { amounts: [amount] }); },
    cancelPart: async (orderId, partId) => { await http.post(dealPaths.cancelPart(orderId, partId), {}); },
    holdOrder: async (orderId, body) => { await http.post(dealPaths.hold(orderId), { until: body.until, note: body.note.trim() }); },
    resumeOrder: async (orderId) => { await http.post(dealPaths.resume(orderId), {}); },
    cancelOrder: async (orderId) => { await http.post(dealPaths.cancel(orderId), {}); },
  };
}
