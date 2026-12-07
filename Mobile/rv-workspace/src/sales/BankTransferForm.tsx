/**
 * "Customer already paid" — the customer paid into our account (bank transfer,
 * or GPay / UPI to our QR) and the seller attaches their receipt: a screenshot
 * or a PDF (RV web components/staff/sales/BankTransferForm).
 *
 * MONEY PATH: recording this does NOT mark the order paid. The server cancels
 * the payment links (so the customer cannot pay twice) and Accounts confirms
 * once the money is in the bank. The amount is the server's own order total,
 * sent straight back; the server refuses anything else, a UTR already used, and
 * a second record on the same order. RV web also reads the slip to fill the
 * boxes; the phone does not — the seller types the UTR and date.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { dealApi, errorMessage, type Frame, type SalesOrder } from '../api';
import { MAX_ATTACHMENTS } from '../lib/attachments';
import { addDays, istDate } from '../lib/dates';
import { transferFields, transferProblem } from '../lib/deal';
import { rupees } from '../lib/format';
import { colors } from '../theme';
import { Button, Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { ConfirmButton } from '../ui/ConfirmButton';
import { DateField } from '../ui/DateField';
import { Section } from '../ui/kit';

export function BankTransferForm({ order: o, onDone, onRefused, onCancel }: {
  order: SalesOrder;
  /** Recorded: close the form and read the order again. */
  onDone: () => void;
  /** Refused: read the order again, keep the form and the server's message. */
  onRefused: () => void;
  onCancel: () => void;
}) {
  const today = istDate();
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<Frame[]>([]);
  const [tried, setTried] = useState(false);
  const draft = { reference, paidOn, note };
  const problem = transferProblem(draft, files.length);
  const record = useMutation({
    meta: { haptic: true },
    mutationFn: () => dealApi.recordBankTransfer(o.id, transferFields(o.totalAmount, draft), files),
    onSuccess: onDone, onError: onRefused,
  });
  const busy = record.isPending;

  return (
    <Section title={`Customer already paid — ${rupees(o.totalAmount)}`}>
      <T kind="small">
        The order stays unpaid until Accounts finds the money in the bank and confirms it. Recording this cancels the payment links, so the customer cannot pay twice.
      </T>
      <Field label="UTR / bank or UPI reference" placeholder="From the customer's receipt" value={reference} onChangeText={setReference}
        editable={!busy} autoCapitalize="characters" autoCorrect={false} maxLength={40} />
      {/* The server takes a date up to 90 days back; older ones go to Accounts. */}
      <DateField label="Date paid" value={paidOn} onChange={setPaidOn} min={addDays(today, -90)} max={today} />
      <Field label="Note for accounts (optional)" placeholder="For example: paid from his company account" value={note} onChangeText={setNote}
        editable={!busy} multiline maxLength={500} />
      <AttachmentStrip label="Payment receipt — screenshot or PDF" files={files} onChange={setFiles} max={MAX_ATTACHMENTS} />

      {tried && problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {record.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(record.error)}</T> : null}
      {problem ? (
        <Button label="Send to accounts" variant="primary" icon="business-outline" onPress={() => setTried(true)} />
      ) : (
        <ConfirmButton
          label="Send to accounts" icon="business-outline" confirmLabel="Yes, send to accounts" loading={busy}
          question={`Record a payment of ${rupees(o.totalAmount)}? The payment links for ${o.orderNumber} will be cancelled, and accounts will check the bank.`}
          onConfirm={() => record.mutate()}
        />
      )}
      <Button label="Cancel" variant="ghost" disabled={busy} onPress={onCancel} />
    </Section>
  );
}
