/**
 * Getting paid on an order that came from a quotation (RV web: /team/sales/orders/:id),
 * through the panel's own endpoints with the app's Bearer login:
 *
 *   POST /staff/sales/orders/:id/payment-parts { amounts: [rupees…] }  create the Razorpay link(s), 1–10 parts
 *   POST /staff/sales/orders/:id/pay-details   multipart: method, bank(JSON)?, upiId?, note, qr(image)?
 *   GET  /staff/sales/orders/:id/pay-details/qr                        the saved QR picture (private)
 *   GET  /staff/sales/orders/:id/payment-request                       PDF: the pay details / every waiting link, with its QR
 *   POST /staff/sales/orders/:id/bank-transfer multipart: amount, reference, paidOn, note?, proof (1–20)
 *   POST /staff/sales/orders/:id/payment-parts/:partId/cancel {}       cancel one waiting / expired link
 *   POST /staff/sales/orders/:id/hold { until: YYYY-MM-DD, note }      "On hold — customer thinking"
 *   POST /staff/sales/orders/:id/resume {}
 *   POST /staff/sales/orders/:id/cancel {}                             cancel an UNPAID order
 *
 * MONEY PATH. The amounts of a split are what the seller typed; the server refuses
 * any set that does not add up to ITS amount still to request, so a wrong split
 * creates nothing. A bank transfer carries the server's own order total, straight
 * back. Nothing here marks anything paid — only Razorpay's verified webhook (or
 * accounts, for a bank transfer) does.
 * RV web sends no idempotency key or version on these; a second press is refused by
 * the server's own state check ("already paid or closed" / "must add up to ₹0" /
 * "a bank transfer is already waiting" / "this UTR is already recorded").
 * After every answer the screen reads the order again and shows only that.
 */
import type { Http } from './http';
import { withPhoto } from './tasks';
import type { Frame } from './types';

const enc = encodeURIComponent;
const O = '/staff/sales/orders';

/** Exported for tests: the exact paths. */
export const dealPaths = {
  paymentParts: (orderId: string) => `${O}/${enc(orderId)}/payment-parts`,
  cancelPart: (orderId: string, partId: string) => `${O}/${enc(orderId)}/payment-parts/${enc(partId)}/cancel`,
  payDetails: (orderId: string) => `${O}/${enc(orderId)}/pay-details`,
  payDetailsQr: (orderId: string) => `${O}/${enc(orderId)}/pay-details/qr`,
  paymentRequest: (orderId: string) => `${O}/${enc(orderId)}/payment-request`,
  bankTransfer: (orderId: string) => `${O}/${enc(orderId)}/bank-transfer`,
  hold: (orderId: string) => `${O}/${enc(orderId)}/hold`,
  resume: (orderId: string) => `${O}/${enc(orderId)}/resume`,
  cancel: (orderId: string) => `${O}/${enc(orderId)}/cancel`,
};

export interface DealApi {
  /** One link, or several: the parts must add up to the SERVER's `payment.amountToRequest`, or it creates nothing. */
  requestPayment(orderId: string, amounts: number[]): Promise<void>;
  /** How the customer is told to pay. `fields` from lib/deal `payDetailsFields`; `qr` only for a new QR picture. */
  savePayDetails(orderId: string, fields: [string, string][], qr: Frame | null): Promise<void>;
  /** The customer already paid: `fields` from lib/deal `transferFields`, receipts as `proof`. Accounts confirms it. */
  recordBankTransfer(orderId: string, fields: [string, string][], receipts: Frame[]): Promise<void>;
  cancelPart(orderId: string, partId: string): Promise<void>;
  /** The server's payment request PDF, downloaded to the phone; resolves to the local file. */
  paymentRequestPdf(o: { id: string; orderNumber: string }): Promise<string>;
  /** Where the saved QR picture is read from (shown with the app's login — never a public link). */
  payDetailsQrUrl(orderId: string): string;
  holdOrder(orderId: string, body: { until: string; note: string }): Promise<void>;
  resumeOrder(orderId: string): Promise<void>;
  cancelOrder(orderId: string): Promise<void>;
}

export type DealDeps = {
  http: Http;
  /** Ends in /api/v1. */
  baseUrl?: string;
  downloadPdf?: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
  isWeb?: boolean;
};

export function createDealApi({ http, baseUrl = '', downloadPdf, isWeb = false }: DealDeps): DealApi {
  return {
    paymentRequestPdf: async (o) => {
      if (!downloadPdf) throw new Error('The PDF cannot be opened here.');
      return downloadPdf(`${baseUrl}${dealPaths.paymentRequest(o.id)}`, await http.authHeader(), `payment-request-${o.orderNumber.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'order'}.pdf`);
    },
    // `/api/v1/…` is how the app's signed-in image loader names a file on the API host.
    payDetailsQrUrl: (orderId) => `/api/v1${dealPaths.payDetailsQr(orderId)}`,
    requestPayment: async (orderId, amounts) => { await http.post(dealPaths.paymentParts(orderId), { amounts }); },
    async savePayDetails(orderId, fields, qr) {
      const f = new FormData();
      for (const [k, v] of fields) f.append(k, v);
      await withPhoto(f, qr, isWeb, 'qr');
      await http.upload(dealPaths.payDetails(orderId), f);
    },
    async recordBankTransfer(orderId, fields, receipts) {
      const f = new FormData();
      for (const [k, v] of fields) f.append(k, v);
      for (let i = 0; i < receipts.length; i++) await withPhoto(f, receipts[i], isWeb, 'proof', i + 1);
      await http.upload(dealPaths.bankTransfer(orderId), f);
    },
    cancelPart: async (orderId, partId) => { await http.post(dealPaths.cancelPart(orderId, partId), {}); },
    holdOrder: async (orderId, body) => { await http.post(dealPaths.hold(orderId), { until: body.until, note: body.note.trim() }); },
    resumeOrder: async (orderId) => { await http.post(dealPaths.resume(orderId), {}); },
    cancelOrder: async (orderId) => { await http.post(dealPaths.cancel(orderId), {}); },
  };
}
