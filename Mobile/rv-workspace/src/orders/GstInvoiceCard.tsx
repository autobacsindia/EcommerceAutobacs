/**
 * The REAL GST invoice of a dispatched order (accounts and the admin) — RV web's
 * GstInvoiceCard. The website issues no tax invoice: Accounts makes it in Zoho,
 * uploads the PDF with its number and date, and emails it to the customer.
 *
 * On the phone: see its state, open the PDF, and send it to the customer
 * (POST /gst-invoices/orders/:id/send with the send count on screen — a double
 * tap or a retry is ONE email; an already-sent invoice asks once more first).
 * Uploading / replacing the PDF stays on RV web: the invoice is a PDF downloaded
 * from Zoho on a computer, and this app has no file picker.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, deskApi, errorMessage, type GstInvoiceState } from '../api';
import { formatWhen } from '../lib/dates';
import { CONFIRM_RESEND, sendPlan, sendStatus } from '../lib/gstInvoice';
import { dayLabel } from '../lib/handover';
import { openPdf } from '../lib/openPdf';
import { GST_KEY, gstInvoiceKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';
import { Bone } from '../ui/kit';

const TONE = { info: colors.info, bad: colors.bad, ok: colors.green, warn: colors.warn } as const;

export function GstInvoiceCard({ orderId }: { orderId: string }) {
  const qc = useQueryClient();
  const key = gstInvoiceKey(orderId);
  const q = useQuery({
    queryKey: key,
    queryFn: () => deskApi.gstInvoice(orderId),
    // While an email is queued, look again shortly so "Sending…" turns into "Sent".
    refetchInterval: (query) => (query.state.data?.sending ? 5000 : false),
  });
  const [asking, setAsking] = useState(false);
  const [info, setInfo] = useState('');

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: (v: { inv: GstInvoiceState; confirmResend: boolean }) =>
      deskApi.gstSend(orderId, { expectedSends: v.inv.sendCount, confirmResend: v.confirmResend }),
    onSuccess: (res) => {
      qc.setQueryData(key, res.invoice);
      setAsking(false);
      setInfo(res.duplicate ? 'Already sent — no second email went out.'
        : res.invoice.sending || res.invoice.lastSendFailed ? '' : `Emailed to ${res.invoice.lastSentTo}.`);
    },
    // Refused: the screen was behind (someone sent or replaced it). Read it again.
    onError: () => { setAsking(false); void qc.invalidateQueries({ queryKey: key }); },
    onSettled: () => qc.invalidateQueries({ queryKey: GST_KEY }),
  });
  const pdf = useMutation({
    mutationFn: (inv: GstInvoiceState) => deskApi.gstPdf(orderId, inv.number).then((uri) => openPdf(uri, `GST invoice ${inv.number}`)),
  });

  const body = () => {
    if (q.isPending) return <><Bone width="50%" height={14} /><Bone width="80%" /></>;
    if (q.error) {
      return (
        <>
          <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>
          <Button label="Try again" onPress={() => void q.refetch()} />
        </>
      );
    }
    const inv = q.data;
    const plan = sendPlan(inv, formatWhen);
    const status = sendStatus(inv);
    const sendError = send.error instanceof ApiError && send.error.code === CONFIRM_RESEND
      ? 'Already sent. Use “Send again” to email it a second time.'
      : send.error ? errorMessage(send.error) : '';
    return (
      <>
        {!inv.uploaded ? (
          <T kind="small">
            {inv.dispatched ? 'No GST invoice uploaded yet. Upload the PDF from Zoho on RV web, then send it from here or there.' : 'The GST invoice is uploaded once this order is dispatched.'}
          </T>
        ) : (
          <>
            <T kind="bodyBold">{inv.number} · {dayLabel(inv.date)}</T>
            <T kind="caption">
              Uploaded by {inv.uploadedByName || '—'}{inv.uploadedAt ? ` · ${formatWhen(inv.uploadedAt)}` : ''}{inv.version > 1 ? ` · version ${inv.version}` : ''}
            </T>
            <T kind="small" style={{ color: TONE[status.tone] }}>
              {status.text}{inv.sentCount > 0 && !inv.sending && !inv.lastSendFailed && inv.lastSentAt ? ` · ${formatWhen(inv.lastSentAt)}` : ''}
            </T>
            {!inv.customerEmail ? <T kind="small" style={{ color: colors.warn }}>This order has no customer email — send the invoice by hand (WhatsApp).</T> : null}
            {asking && plan ? (
              <View style={{ gap: spacing.sm }}>
                <T kind="bodyBold">{plan.question}</T>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Back" onPress={() => setAsking(false)} disabled={send.isPending} style={{ flex: 1 }} />
                  <Button label={plan.label} variant="primary" loading={send.isPending} style={{ flex: 1 }} onPress={() => send.mutate({ inv, confirmResend: plan.confirmResend })} />
                </View>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="View PDF" icon="document-text-outline" loading={pdf.isPending} onPress={() => pdf.mutate(inv)} style={{ flex: 1 }} />
                {plan ? (
                  <Button
                    label={plan.label}
                    icon="mail-outline"
                    variant="primary"
                    disabled={inv.sending || send.isPending}
                    onPress={() => { setInfo(''); send.reset(); setAsking(true); }}
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
            )}
            <T kind="caption">Replacing or correcting the invoice: RV web.</T>
          </>
        )}
        {sendError ? <T kind="small" style={{ color: colors.bad }}>{sendError}</T> : null}
        {pdf.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(pdf.error)}</T> : null}
        {info && !sendError ? <T kind="small">{info}</T> : null}
      </>
    );
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">GST invoice (Zoho)</T>
      <Card style={{ gap: spacing.sm }}>{body()}</Card>
    </View>
  );
}
