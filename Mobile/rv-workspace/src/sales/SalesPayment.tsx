/**
 * A seller's unpaid order: where the payment stands and the links to send (RV web
 * SalesOrderPayment + PaymentLinkCard).
 *
 * MONEY PATH — what this screen will and will not do:
 *   · every figure is the server's (`payment`, `collection`, each part's amount);
 *   · a payment can be one link or split into parts: the seller types the parts,
 *     the phone's sum is shown as a check only, and the server refuses any split
 *     that does not add up to ITS amount still to request (RequestPayment);
 *   · bank / GPay-QR / other pay details are checked and saved by the server, which
 *     tells Accounts the exact details (PayDetailsForm);
 *   · "Customer already paid" sends the receipt with the server's own order total;
 *     it marks nothing paid — Accounts confirms it (BankTransferForm);
 *   · nothing here marks anything paid — only Razorpay's verified webhook or
 *     accounts do; the screen re-reads the order every 20 s while it is open;
 *   · a link or the pay details go to the customer only after a yes, and only the
 *     https link the server sent;
 *   · after every answer (or refusal) the order is read again and shown as it is.
 */
import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { dealApi, errorMessage, type SalesOrder } from '../api';
import { formatWhen } from '../lib/dates';
import { PART_STATUS, QR_LIMIT, QR_LIMIT_NOTE, partOrderNumber, payDetailsMessage, payState, paymentMessage, safePaymentUrl } from '../lib/deal';
import { rupees, whatsappNumber } from '../lib/format';
import { openPdf } from '../lib/openPdf';
import { AuthImage } from '../tasks/AuthImage';
import { onTrip } from '../settings/lockRules';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { BankTransferForm } from './BankTransferForm';
import { HoldControl } from './HoldControl';
import { PayDetailsForm } from './PayDetailsForm';
import { RequestPayment } from './RequestPayment';

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <T kind="small">{label}</T>
      <T kind="bodyBold">{value}</T>
    </View>
  );
}

export function SalesPayment({ order: o, onChanged }: { order: SalesOrder; onChanged: () => void }) {
  const s = payState(o);
  const pay = o.payment;
  const parts = pay?.parts ?? [];
  const wa = whatsappNumber(o.customer.phone);
  const after = { onSuccess: onChanged, onError: onChanged };
  // How the customer is asked to pay: bank / GPay QR / other details, or a Razorpay link (RV web's `choice`).
  const [choice, setChoice] = useState<null | 'details' | 'link'>(null);
  // "Customer already paid": the receipt form.
  const [recordPaid, setRecordPaid] = useState(false);
  const done = () => { setChoice(null); setRecordPaid(false); onChanged(); };
  const customerPaid = () => { setChoice(null); setRecordPaid(true); };
  const pdf = useMutation({ mutationFn: async () => openPdf(await dealApi.paymentRequestPdf(o), `Payment request ${o.orderNumber}`) });
  const pdfButton = (
    <>
      <Button label="Payment request PDF" icon="document-text-outline" loading={pdf.isPending} onPress={() => pdf.mutate()} />
      {pdf.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(pdf.error)}</T> : null}
    </>
  );
  const askHowToPay = s.nothingChosen && choice === null && !recordPaid;
  const cancelPart = useMutation({ meta: { haptic: true }, mutationFn: (partId: string) => dealApi.cancelPart(o.id, partId), ...after });
  const cancelOrder = useMutation({ meta: { haptic: true }, mutationFn: () => dealApi.cancelOrder(o.id), ...after });
  const c = o.collection;
  const d = o.payDetails ?? null;

  const send = (text: string) => {
    if (wa) void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`);
    else void onTrip(() => Share.share({ message: text }));
  };

  return (
    <>
      <Section title="Payment">
        {c ? (
          <>
            <Figure label="Original order" value={rupees(c.orderTotal)} />
            {c.extrasAdded ? <Figure label="+ Extra charges" value={rupees(c.extrasAdded)} /> : null}
            <Figure label="= Total to collect" value={rupees(c.totalToCollect)} />
            <Figure label="Paid so far" value={rupees(c.paidSoFar)} />
            <Figure label="Balance due" value={rupees(c.balanceDue)} />
          </>
        ) : (
          <>
            <Figure label="Order total" value={rupees(o.totalAmount)} />
            {pay ? <Figure label="Received" value={rupees(pay.amountPaid)} /> : null}
            {pay && s.open ? <Figure label="Not yet covered by a link" value={rupees(pay.amountToRequest)} /> : null}
          </>
        )}
        {s.paid ? <T kind="small" style={{ color: colors.green }}>Fully paid — the order is with Procurement.</T> : null}
        {s.paid && o.offlinePayment?.method === 'bank_transfer' ? (
          <T kind="small">Paid by bank transfer (UTR {o.offlinePayment.reference}){o.offlinePayment.confirmedBy ? `, confirmed by ${o.offlinePayment.confirmedBy}` : ''}.</T>
        ) : null}
        {o.status === 'cancelled' ? <T kind="small">This order was cancelled.</T> : null}
        {o.quotation ? (
          <Button label={`From quotation ${o.quotation.number}`} icon="document-text-outline" variant="ghost"
            onPress={() => router.push({ pathname: '/quotations/[id]', params: { id: o.quotation!.id } })} />
        ) : null}
        {s.open && !s.anyPaid && !s.transferWaiting && o.quotation ? (
          <T kind="caption">To change the items, price or discount, open the quotation and choose Edit.</T>
        ) : null}
      </Section>

      {s.transferWaiting ? (
        <Card><T kind="small" style={{ color: colors.warn }}>Bank transfer recorded — waiting for accounts. They check the bank and confirm it; the order then goes to Procurement.</T></Card>
      ) : null}

      {s.canPay ? (
        <HoldControl hold={o.hold} what="order" onHold={(b) => dealApi.holdOrder(o.id, b)} onResume={() => dealApi.resumeOrder(o.id)} onDone={onChanged} />
      ) : null}

      {/* How to pay: nothing chosen yet → ask; details saved → the card to share; Razorpay link → the request form. */}
      {askHowToPay ? (
        <Section title="How will the customer pay?">
          <T kind="caption">You can change this until the payment is recorded.</T>
          <Button label="Bank transfer / GPay QR / other" icon="cash-outline" variant="primary" onPress={() => setChoice('details')} />
          <Button label="Razorpay payment link" icon="link-outline" onPress={() => setChoice('link')} />
          <Button label="Customer already paid — attach receipt" icon="receipt-outline" onPress={customerPaid} />
        </Section>
      ) : null}

      {s.canPay && choice === 'details' ? (
        <PayDetailsForm order={o} onDone={done} onRefused={onChanged} onCancel={() => setChoice(null)}
          onCustomerPaid={s.canRecordTransfer ? customerPaid : undefined} />
      ) : null}

      {/* Not on a cancelled order: its share button would send the customer an amount nobody should pay. */}
      {d && o.status !== 'cancelled' && choice !== 'details' ? (
        <Section title={`${d.method === 'bank' ? 'Bank transfer' : d.method === 'upi_qr' ? 'GPay / UPI QR' : 'Other payment'} — how the customer pays`}>
          {d.method === 'upi_qr' && d.hasQr ? <AuthImage key={d.setAt ?? ''} url={dealApi.payDetailsQrUrl(o.id)} style={{ width: 120, height: 120 }} /> : null}
          {d.upiId ? <T kind="small">UPI ID: {d.upiId}</T> : null}
          {d.bank ? <T kind="small">{d.bank.accountName} · A/c {d.bank.accountNumber} · IFSC {d.bank.ifsc}{d.bank.bankName ? ` · ${d.bank.bankName}` : ''}</T> : null}
          {d.note ? <T kind="small">{d.note}</T> : null}
          {d.method === 'upi_qr' && o.totalAmount > QR_LIMIT ? <T kind="small" style={{ color: colors.warn }}>Tells the customer: “{QR_LIMIT_NOTE}”</T> : null}
          {d.setBy ? <T kind="caption">Set by {d.setBy}{d.setAt ? ` · ${formatWhen(d.setAt)}` : ''}</T> : null}
          {pdfButton}
          {s.canPay ? (
            <ConfirmButton
              label={wa ? 'Share on WhatsApp' : 'Share these details'} icon={wa ? 'logo-whatsapp' : 'share-outline'} variant="outline" confirmLabel={wa ? 'Open WhatsApp' : 'Share'}
              question={`${wa ? 'WhatsApp opens' : 'The share sheet opens'} with the payment details for ${o.orderNumber} (${rupees(o.totalAmount)}) for ${o.customer.name || 'the customer'}. You press send there.`}
              onConfirm={() => send(payDetailsMessage(o, d, rupees(o.totalAmount)))}
            />
          ) : null}
          {d.method === 'upi_qr' ? <T kind="caption">Send the QR with the message — it is on the payment request PDF.</T> : null}
          {s.canPay ? <Button label="Change" icon="create-outline" variant="ghost" onPress={() => { setRecordPaid(false); setChoice('details'); }} /> : null}
        </Section>
      ) : null}

      {s.canRequestLink && d && parts.length === 0 && choice === null ? (
        <Button label="Also send a Razorpay payment link" icon="link-outline" variant="ghost" onPress={() => setChoice('link')} />
      ) : null}

      {s.canRequestLink && (choice === 'link' || parts.length > 0) ? (
        // A new amount to request (a link was made or cancelled) starts the boxes again from the server's figure.
        <RequestPayment key={s.toRequest} order={o} toRequest={s.toRequest} onDone={done} onRefused={onChanged} />
      ) : null}

      {s.canRecordTransfer && recordPaid ? (
        <BankTransferForm order={o} onDone={done} onRefused={onChanged} onCancel={() => setRecordPaid(false)} />
      ) : null}
      {s.canRecordTransfer && !recordPaid && !askHowToPay ? (
        <Button label="Customer already paid (bank transfer / GPay / UPI)" icon="business-outline" onPress={customerPaid} />
      ) : null}

      {parts.length ? (
        <Section title="Payment links">
          {pdfButton}
          {parts.map((p, i) => {
            const st = PART_STATUS[p.status] ?? { label: p.status, tone: 'grey' as const };
            const url = p.status === 'pending' ? safePaymentUrl(p.url) : null;
            return (
              <View key={p.id} style={{ gap: spacing.sm, paddingTop: i ? spacing.sm : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
                  <T kind="bodyBold">Payment {p.n} · {rupees(p.amount)}</T>
                  <Chip label={st.label} tone={st.tone} />
                </View>
                {p.status === 'paid' && p.paidAt ? <T kind="caption">Received {formatWhen(p.paidAt)}</T> : null}
                {p.status === 'expired' ? <T kind="caption" style={{ color: colors.bad }}>Not paid in time. Cancel it, then request this amount again.</T> : null}
                {url ? (
                  <>
                    <T kind="caption">{url}{p.expiresAt ? ` · valid until ${formatWhen(p.expiresAt)}` : ''}</T>
                    <ConfirmButton
                      label={wa ? 'Send on WhatsApp' : 'Share link'} icon={wa ? 'logo-whatsapp' : 'share-outline'} confirmLabel={wa ? 'Open WhatsApp' : 'Share'}
                      question={`${wa ? 'WhatsApp opens' : 'The share sheet opens'} with the ${rupees(p.amount)} payment link for ${o.customer.name || 'the customer'}${wa ? ` (${o.customer.phone})` : ''}. You press send there.`}
                      onConfirm={() => send(paymentMessage({
                        customerName: o.customer.name, orderNumber: partOrderNumber(o.orderNumber, p.n, s.liveCount), amount: rupees(p.amount), url,
                      }))}
                    />
                  </>
                ) : null}
                {s.canPay && (p.status === 'pending' || p.status === 'expired') ? (
                  <ConfirmButton
                    label="Cancel link" variant="danger" confirmLabel="Yes, cancel the link"
                    question={`Cancel the ${rupees(p.amount)} link? It stops working, and you can then request that amount again.`}
                    loading={cancelPart.isPending && cancelPart.variables === p.id} disabled={cancelPart.isPending && cancelPart.variables !== p.id}
                    onConfirm={() => cancelPart.mutate(p.id)}
                  />
                ) : null}
              </View>
            );
          })}
          {cancelPart.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancelPart.error)}</T> : null}
        </Section>
      ) : null}

      <Button label="New quotation for this customer" icon="person-add-outline"
        onPress={() => router.push({ pathname: '/quotations/new', params: { from: o.id } })} />

      {s.canCancelOrder ? (
        <>
          <ConfirmButton
            label="Cancel order" variant="danger" confirmLabel="Yes, cancel the order"
            question={`Cancel order ${o.orderNumber}? Every waiting payment link stops working.`}
            loading={cancelOrder.isPending} onConfirm={() => cancelOrder.mutate()}
          />
          {cancelOrder.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancelOrder.error)}</T> : null}
        </>
      ) : null}
    </>
  );
}
