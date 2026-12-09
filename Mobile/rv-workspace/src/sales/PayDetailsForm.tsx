/**
 * How the customer pays: bank details, a GPay / UPI QR, or another way
 * (RV web components/staff/sales/PayDetails → PayDetailsForm).
 *
 * The server checks every field and saves it only on an unpaid order; it also
 * tells Accounts the exact details in team chat. Nothing here marks anything
 * paid, and nothing is shown as saved until the server has answered and the
 * order has been read again. The QR box takes OUR QR as a picture only — a
 * customer's receipt goes under "Customer already paid".
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { dealApi, errorMessage, type Frame, type SalesOrder } from '../api';
import { PAY_METHODS, QR_LIMIT, QR_LIMIT_NOTE, payDetailsDraft, payDetailsFields, payDetailsProblem, type BankDraft } from '../lib/deal';
import { rupees } from '../lib/format';
import { AuthImage } from '../tasks/AuthImage';
import { colors, spacing } from '../theme';
import { Button, Field, Segmented, T } from '../ui';
import { AttachButtons, AttachedFiles } from '../ui/Attachments';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';

/** The server takes a QR picture of 5 MB at most (salesPayDetailsService). */
const MAX_QR_BYTES = 5 * 1024 * 1024;

export function PayDetailsForm({ order: o, onDone, onRefused, onCancel, onCustomerPaid }: {
  order: SalesOrder;
  /** Saved: close the form and read the order again. */
  onDone: () => void;
  /** Refused: read the order again, keep the form and the server's message. */
  onRefused: () => void;
  onCancel: () => void;
  /** Open "Customer already paid" instead (not offered once a link has been paid). */
  onCustomerPaid?: () => void;
}) {
  const was = o.payDetails;
  const [d, setD] = useState(() => payDetailsDraft(was));
  const [qr, setQr] = useState<Frame[]>([]);
  const [tried, setTried] = useState(false);
  const over = o.totalAmount > QR_LIMIT;
  const problem = payDetailsProblem(d, { picked: qr.length > 0, saved: !!was?.hasQr });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => dealApi.savePayDetails(o.id, payDetailsFields(d), d.method === 'upi_qr' ? qr[0] ?? null : null),
    onSuccess: onDone, onError: onRefused,
  });
  const busy = save.isPending;
  const setBank = (k: keyof BankDraft) => (v: string) => setD({ ...d, bank: { ...d.bank, [k]: v } });

  const bankFields = (
    <>
      <Field label="Account holder name" value={d.bank.accountName} onChangeText={setBank('accountName')} editable={!busy} maxLength={120} />
      <Field label="Account number" value={d.bank.accountNumber} onChangeText={setBank('accountNumber')} editable={!busy} keyboardType="number-pad" maxLength={24} />
      <Field label="IFSC, e.g. HDFC0001234" value={d.bank.ifsc} onChangeText={setBank('ifsc')} editable={!busy} autoCapitalize="characters" autoCorrect={false} maxLength={11} />
      <Field label="Bank (optional)" value={d.bank.bankName} onChangeText={setBank('bankName')} editable={!busy} maxLength={120} />
    </>
  );

  return (
    <Section title={`How the customer pays — ${rupees(o.totalAmount)}`}>
      <T kind="caption">Goes on the payment request PDF and the WhatsApp message. Accounts is told the exact details.</T>
      <Segmented options={PAY_METHODS.map((m) => ({ ...m, disabled: busy }))} value={d.method} onChange={(method) => setD({ ...d, method })} />

      {d.method === 'bank' ? bankFields : null}

      {d.method === 'upi_qr' ? (
        <>
          {over ? (
            <T kind="small" style={{ color: colors.warn }}>
              This order is above {rupees(QR_LIMIT)}. The customer will be told: “{QR_LIMIT_NOTE}” Add the bank details below so they can.
            </T>
          ) : null}
          <T kind="label">{was?.hasQr ? 'Our GPay / UPI QR — choose a picture to replace it' : 'Our GPay / UPI QR (a picture)'}</T>
          {was?.hasQr && !qr.length ? <AuthImage key={was.setAt ?? ''} url={dealApi.payDetailsQrUrl(o.id)} style={{ width: 120, height: 120 }} /> : null}
          <AttachedFiles files={qr} onChange={setQr} />
          <AttachButtons files={qr} onChange={setQr} max={1} pdf={false} maxTotalBytes={MAX_QR_BYTES} disabled={busy} />
          <T kind="caption">Only a picture of our QR, which the customer scans to pay. The customer&apos;s payment receipt (photo or PDF) goes under “Customer already paid”.</T>
          {onCustomerPaid ? <Button label="Customer already paid — attach receipt" icon="receipt-outline" variant="ghost" disabled={busy} onPress={onCustomerPaid} /> : null}
          <Field label="UPI ID (optional), e.g. autobacs@okhdfcbank" value={d.upiId} onChangeText={(upiId) => setD({ ...d, upiId })} editable={!busy} autoCapitalize="none" autoCorrect={false} maxLength={100} />
          <T kind="label">Bank details {over ? '(needed above ₹50,000)' : '(optional)'}</T>
          {bankFields}
        </>
      ) : null}

      <Field
        label={d.method === 'other' ? 'How should the customer pay?' : 'Note for the customer (optional)'}
        placeholder={d.method === 'other' ? 'e.g. Cash at our Kochi office' : 'e.g. Please mention the order number'}
        value={d.note} onChangeText={(note) => setD({ ...d, note })} editable={!busy} multiline maxLength={500}
      />

      {tried && problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {problem ? (
        <Button label="Save payment details" variant="primary" onPress={() => setTried(true)} />
      ) : (
        <ConfirmButton
          label="Save payment details" confirmLabel="Yes, save" loading={busy}
          question={`${was ? 'Change' : 'Save'} how the customer pays ${rupees(o.totalAmount)} on order ${o.orderNumber}? Accounts is told these exact details in team chat. Nothing is sent to the customer yet.`}
          onConfirm={() => save.mutate()}
        />
      )}
      <View style={{ marginTop: spacing.xs }}>
        <Button label="Cancel" variant="ghost" disabled={busy} onPress={onCancel} />
      </View>
    </Section>
  );
}
