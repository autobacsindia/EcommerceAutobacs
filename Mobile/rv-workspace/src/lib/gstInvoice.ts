/**
 * The GST invoice card's rules (RV web components/orders/GstInvoiceCard.tsx).
 * The server decides everything — who may, whether it is uploaded, whether a send
 * is a repeat (expectedSends compare-and-set: a double tap is ONE email). This
 * only words what it answered. Pure, tested.
 */
import type { GstInvoiceState, GstPendingRow } from '../api/desk';
import { isPdfFile, mb, type PickedFile } from './attachments';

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

// ── Uploading / replacing the PDF (accounts, admin) ───────────────────────────

/** The server's limits (gstInvoiceService): a PDF up to 10 MB, a number up to 40 characters. */
export const GST_PDF_MAX_BYTES = 10 * 1024 * 1024;
export const GST_NUMBER_MAX = 40;
export const GST_NOTE_MAX = 500;

export type GstUploadDraft = { number: string; date: string; note: string; file: PickedFile | null };

/** Why the form cannot be sent yet ('' = fine). The server checks all of it again, from the file's bytes. */
export function gstUploadProblem(inv: Pick<GstInvoiceState, 'uploaded' | 'number' | 'date'>, d: GstUploadDraft, today: string): string {
  const number = d.number.trim();
  if (!number) return 'Type the invoice number from Zoho.';
  if (number.length > GST_NUMBER_MAX) return `Keep the invoice number under ${GST_NUMBER_MAX} characters.`;
  if (!/^[A-Za-z0-9][A-Za-z0-9 /_.#-]*$/.test(number)) return 'The invoice number can have letters, digits, spaces and - / _ . # only.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return 'Pick the invoice date.';
  if (d.date > today) return 'The invoice date cannot be in the future.';
  if (d.file) {
    if (!isPdfFile(d.file)) return 'Only a PDF can be uploaded. Download the invoice from Zoho as a PDF and try again.';
    if (typeof d.file.size === 'number' && d.file.size > GST_PDF_MAX_BYTES) return `The PDF is too large (${mb(GST_PDF_MAX_BYTES)} maximum).`;
  } else if (!inv.uploaded) {
    return 'Attach the invoice PDF.';
  } else if (number === inv.number && d.date === inv.date) {
    return 'Nothing changed. Attach the corrected PDF or change the number or date.';
  }
  return '';
}

/**
 * The form fields RV web sends (the PDF goes beside them as `invoice`):
 * number, date, and — only when one is already uploaded — replace=true, the
 * version on screen (a replace over someone's newer upload is refused) and the note.
 */
export function gstUploadFields(inv: Pick<GstInvoiceState, 'uploaded' | 'version'>, d: GstUploadDraft): [string, string][] {
  const out: [string, string][] = [['number', d.number.trim()], ['date', d.date]];
  if (inv.uploaded) {
    out.push(['replace', 'true'], ['version', String(inv.version)]);
    if (d.note.trim()) out.push(['note', d.note.trim()]);
  }
  return out;
}

/** What is asked before a replace or a correction is saved. */
export function replaceQuestion(inv: Pick<GstInvoiceState, 'number' | 'sentCount' | 'customerEmail'>, d: GstUploadDraft): string {
  const what = d.file ? `Replace the PDF of GST invoice ${inv.number} with the file you chose?` : `Change the details of GST invoice ${inv.number}?`;
  const sent = inv.sentCount > 0 && d.file ? ' The customer already has the old file — nothing is emailed until you press “Send again”.' : ' Nothing is emailed until you send it.';
  return `${what}${sent}`;
}

/** The server's refusal code for "already sent, confirm to send again". */
export const CONFIRM_RESEND = 'confirm_resend';

/** The email side of an uploaded invoice in the "not sent" list (RV web's emailLine). */
export function gstEmailLine(r: Pick<GstPendingRow, 'sending' | 'lastSendFailed' | 'sendError' | 'hasEmail'>): { text: string; bad?: boolean } {
  if (r.sending) return { text: 'Sending the email…' };
  if (r.lastSendFailed) return { text: `Email not sent (${r.sendError || 'the email did not go through'})`, bad: true };
  if (r.hasEmail === false) return { text: 'No customer email on this order, send it on WhatsApp' };
  return { text: 'Not emailed to the customer yet' };
}
/** A send already on its way, or an order with no email, gets no button. */
export const canSendGst = (r: Pick<GstPendingRow, 'sending' | 'hasEmail'>) => !!r.hasEmail && !r.sending;
