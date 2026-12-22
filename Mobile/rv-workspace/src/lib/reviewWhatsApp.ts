/**
 * "Send review request": one WhatsApp message per order, ever (RV web:
 * ReviewWhatsAppButton; server: reviewAskService). The server decides who may
 * send, whether it can go and whether it already went. Tested in
 * tests/reviewWhatsApp.test.ts.
 */
export type ReviewSent = { at: string; byName: string; status: 'sent' | 'retrying' | 'failed' | 'sending' };
export type ReviewWhatsApp = { delivered: boolean; sent: ReviewSent | null; blocked: string | null; googleIncluded: boolean };
export type ReviewSendResult = { outcome: 'sent' | 'retrying' | 'already' | 'not_sent'; message: string; sent: ReviewSent | null };
/** Review asked / delivered, last 30 days (sales report). */
export type ReviewAskStats = { days: number; delivered: number; asked: number; capped: boolean; googleLinkSet: boolean };

const base = '/staff/sales-inbox/reviews';
export const reviewWhatsAppPath = (orderId: string) => `${base}/${encodeURIComponent(orderId)}/whatsapp`;
export const REVIEW_STATS_PATH = `${base}/stats`;

/** What went out, from the last read or from the answer to this press. Null = the button may show. */
export function sentOf(status: ReviewWhatsApp | undefined, result: ReviewSendResult | undefined): ReviewSent | null {
  return status?.sent ?? (result && result.outcome !== 'not_sent' ? result.sent : null);
}

export function sentLine(s: ReviewSent, fmt: (iso: string) => string): string {
  const by = s.byName ? ` by ${s.byName}` : '';
  if (s.status === 'failed') return `Tried on ${fmt(s.at)}${by}, but WhatsApp refused it. Call the customer instead.`;
  const going = s.status === 'retrying' || s.status === 'sending';
  return `Review request ${going ? 'is being sent,' : 'sent on'} ${fmt(s.at)}${by}.`;
}

export const askedPercent = (s: Pick<ReviewAskStats, 'asked' | 'delivered'>) =>
  (s.delivered > 0 ? Math.round((s.asked / s.delivered) * 100) : null);
