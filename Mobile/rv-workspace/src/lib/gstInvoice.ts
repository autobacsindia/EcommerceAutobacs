/**
 * The GST invoice card's rules (RV web components/orders/GstInvoiceCard.tsx).
 * The server decides everything — who may, whether it is uploaded, whether a send
 * is a repeat (expectedSends compare-and-set: a double tap is ONE email). This
 * only words what it answered. Pure, tested.
 */
import type { GstInvoiceState } from '../api/desk';

/** The one line under the invoice: sending, failed, sent, or not sent yet. */
export function sendStatus(inv: GstInvoiceState): { text: string; tone: 'info' | 'bad' | 'ok' | 'warn' } {
  if (inv.sending) return { text: `Sending to ${inv.customerEmail}…${inv.sendError ? ` Retrying: ${inv.sendError}` : ''}`, tone: 'info' };
  if (inv.lastSendFailed) {
    return {
      text: `Not sent to the customer. ${inv.sendError || 'The email did not go through.'}${inv.sentCount > 0 ? ` (An earlier email did reach ${inv.lastSentTo}.)` : ''}`,
      tone: 'bad',
    };
  }
  if (inv.sentCount > 0) {
    return {
      text: `Emailed to ${inv.lastSentTo}${inv.sentCount > 1 ? ` · sent ${inv.sentCount} times` : ''}${inv.sentFileIsOld ? ' · the customer has an older file' : ''}`,
      tone: inv.sentFileIsOld ? 'warn' : 'ok',
    };
  }
  return { text: 'Not sent to the customer yet.', tone: 'warn' };
}

/** The send button: its words, the question asked first, and whether it is a confirmed re-send. */
export function sendPlan(inv: GstInvoiceState, when: (iso: string) => string): { label: string; question: string; confirmResend: boolean } | null {
  if (!inv.uploaded || !inv.customerEmail) return null;
  if (inv.sentCount > 0) {
    const old = inv.sentFileIsOld ? ' The file has been replaced since, so they will get the new one.' : '';
    return {
      label: 'Send again',
      question: `The customer was already emailed this invoice${inv.lastSentAt ? ` on ${when(inv.lastSentAt)}` : ''}.${old} Send it again to ${inv.customerEmail}?`,
      confirmResend: true,
    };
  }
  return {
    label: inv.lastSendFailed ? 'Try sending again' : 'Send to customer',
    question: `Email GST invoice ${inv.number} to ${inv.customerEmail}?`,
    confirmResend: false,
  };
}

/** The server's refusal code for "already sent, confirm to send again". */
export const CONFIRM_RESEND = 'confirm_resend';
