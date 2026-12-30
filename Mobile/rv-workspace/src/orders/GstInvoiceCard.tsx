/**
 * The REAL GST invoice of a dispatched order (accounts and the admin) — RV web's
 * GstInvoiceCard. The website issues no tax invoice: Accounts makes it in Zoho,
 * uploads the PDF with its number and date, and emails it to the customer.
 *
 * On the phone: see its state, open the PDF, and send it to the customer
 * (POST /gst-invoices/orders/:id/send with the send count on screen — a double
 * tap or a retry is ONE email; an already-sent invoice asks once more first).
 *
 * Uploading / replacing the PDF (POST /gst-invoices/orders/:id, multipart
 * `invoice` + number, date, and on a replace: replace=true, the version on
 * screen, note) — the same fields as RV web. A replace or a correction asks
 * first. Nothing is shown as saved until the server answers; if someone else
 * changed the invoice meanwhile the server refuses (version) and the card is
 * read again. Uploading never emails the customer — sending is its own step.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, deskApi, errorMessage, type GstInvoiceState } from '../api';
import { formatWhen } from '../lib/dates';
import { chooseFiles, PICK_FAILED } from '../files/pick';
import { todayIST } from '../lib/customPayment';
import {
  CONFIRM_RESEND, GST_NOTE_MAX, GST_NUMBER_MAX, gstUploadFields, gstUploadProblem, replaceQuestion, sendPlan, sendStatus, type GstUploadDraft,
} from '../lib/gstInvoice';
import { dayLabel } from '../lib/handover';
import { openPdf } from '../lib/openPdf';
import { GST_KEY, gstInvoiceKey } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { DateField } from '../ui/DateField';
import { Bone } from '../ui/kit';

const TONE = { info: colors.info, bad: colors.bad, ok: colors.green, warn: colors.warn } as const;

/** Upload the PDF with its number and date, or replace / correct the one that is there. */
function UploadForm({ orderId, inv, onDone, onCancel }: { orderId: string; inv: GstInvoiceState; onDone: (inv: GstInvoiceState) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<GstUploadDraft>({ number: inv.number, date: inv.date || todayIST(), note: '', file: null });
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const [picking, setPicking] = useState(false);
  const set = (p: Partial<GstUploadDraft>) => { setProblem(''); setAsking(false); setDraft((d) => ({ ...d, ...p })); };

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.gstUpload(orderId, gstUploadFields(inv, draft), draft.file),
    onSuccess: onDone,
    // Refused (someone replaced it first, or the server did not accept the file): show why and read it again.
    onError: () => { setAsking(false); void qc.invalidateQueries({ queryKey: gstInvoiceKey(orderId) }); },
    onSettled: () => qc.invalidateQueries({ queryKey: GST_KEY }),
  });

  const pick = () => {
    if (picking) return;
    setPicking(true);
    setProblem('');
    chooseFiles(1, { pdf: true })
      .then(([f]) => { if (f) set({ file: f }); })
      .catch(() => setProblem(PICK_FAILED))
      .finally(() => setPicking(false));
  };
  const submit = () => {
    const p = gstUploadProblem(inv, draft, todayIST());
    setProblem(p);
    if (p) return;
    save.reset();
    if (inv.uploaded) setAsking(true);
    else save.mutate();
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <Field label="Invoice number (from Zoho)" value={draft.number} onChangeText={(number) => set({ number })} maxLength={GST_NUMBER_MAX} autoCapitalize="characters" autoCorrect={false} />
      <DateField label="Invoice date" value={draft.date} onChange={(date) => set({ date })} max={todayIST()} />
      <T kind="label">{inv.uploaded ? 'New PDF (leave empty to keep the current file)' : 'Invoice PDF (up to 10 MB)'}</T>
      {draft.file ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <T kind="small" style={{ flex: 1 }} numberOfLines={2}>{draft.file.name || 'PDF chosen'}</T>
          <Button label="Remove" variant="ghost" onPress={() => set({ file: null })} disabled={save.isPending} />
        </View>
      ) : null}
      <Button label={draft.file ? 'Choose another PDF' : 'Choose PDF'} icon="document-attach-outline" onPress={pick} loading={picking} disabled={save.isPending} />
      {inv.uploaded ? <Field label="Why is it changed? (optional)" value={draft.note} onChangeText={(note) => set({ note })} maxLength={GST_NOTE_MAX} /> : null}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {asking ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">{replaceQuestion(inv, draft)}</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setAsking(false)} disabled={save.isPending} style={{ flex: 1 }} />
            <Button label={draft.file ? 'Yes, replace' : 'Yes, change'} variant="primary" loading={save.isPending} onPress={() => save.mutate()} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Cancel" onPress={onCancel} disabled={save.isPending} style={{ flex: 1 }} />
          <Button label={inv.uploaded ? 'Save' : 'Upload'} variant="primary" icon="cloud-upload-outline" loading={save.isPending} onPress={submit} style={{ flex: 1 }} />
        </View>
      )}
    </View>
  );
}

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
  const [editing, setEditing] = useState(false);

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
    if (q.error && !q.data) {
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
    if (editing) {
      return (
        <UploadForm
          // A fresh form for each version: after a refusal the card is re-read and the form starts from the server's state.
          key={`${inv.version}-${inv.number}-${inv.date}`}
          orderId={orderId}
          inv={inv}
          onCancel={() => setEditing(false)}
          onDone={(next) => {
            qc.setQueryData(key, next);
            setEditing(false);
            setInfo(next.version > 1 ? 'Saved. Send it to the customer again if they had the old one.' : 'Uploaded. Now send it to the customer.');
          }}
        />
      );
    }
    const startEdit = () => { setInfo(''); setAsking(false); send.reset(); setEditing(true); };
    return (
      <>
        {!inv.uploaded ? (
          <>
            <T kind="small">
              {inv.dispatched ? 'No GST invoice uploaded yet. Upload the PDF from Zoho, then send it to the customer.' : 'The GST invoice is uploaded once this order is dispatched.'}
            </T>
            {inv.dispatched ? <Button label="Upload invoice PDF" icon="cloud-upload-outline" variant="primary" onPress={startEdit} /> : null}
          </>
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
            {!asking ? <Button label="Replace or correct" icon="create-outline" variant="ghost" onPress={startEdit} disabled={send.isPending} /> : null}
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
