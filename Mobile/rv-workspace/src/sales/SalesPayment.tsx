/**
 * A seller's unpaid order: where the payment stands and the links to send (RV web
 * SalesOrderPayment + PaymentLinkCard).
 *
 * MONEY PATH — what this screen will and will not do:
 *   · every figure is the server's (`payment`, `collection`, each part's amount);
 *     the phone adds, subtracts and splits nothing;
 *   · "Create payment link" sends the server's own `amountToRequest` back as one
 *     part; splitting into several parts stays on RV web;
 *   · nothing here marks anything paid — only Razorpay's verified webhook or
 *     accounts do; the screen re-reads the order every 20 s while it is open;
 *   · a link goes to the customer only after a yes, and only the https link the
 *     server sent;
 *   · after every answer (or refusal) the order is read again and shown as it is.
 * Bank / GPay-QR details and "customer already paid — attach receipt" are set on
 * RV web; details already saved are shown and can be sent.
 */
import { Linking, Share, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation } from '@tanstack/react-query';
import { dealApi, errorMessage, type SalesOrder } from '../api';
import { formatWhen } from '../lib/dates';
import { PART_STATUS, partOrderNumber, payDetailsMessage, payState, paymentMessage, safePaymentUrl } from '../lib/deal';
import { rupees, whatsappNumber } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Section } from '../ui/kit';
import { HoldControl } from './HoldControl';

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
  const request = useMutation({ meta: { haptic: true }, mutationFn: () => dealApi.requestPayment(o.id, s.toRequest), ...after });
  const cancelPart = useMutation({ meta: { haptic: true }, mutationFn: (partId: string) => dealApi.cancelPart(o.id, partId), ...after });
  const cancelOrder = useMutation({ meta: { haptic: true }, mutationFn: () => dealApi.cancelOrder(o.id), ...after });
  const c = o.collection;

  const send = (text: string) => {
    if (wa) void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`);
    else void Share.share({ message: text });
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

      {o.payDetails && o.status !== 'cancelled' ? (
        <Section title="How the customer pays">
          {o.payDetails.method === 'bank' && o.payDetails.bank ? (
            <T kind="small">Bank transfer · {o.payDetails.bank.accountName} · {o.payDetails.bank.accountNumber} · {o.payDetails.bank.ifsc}</T>
          ) : o.payDetails.method === 'upi_qr' ? (
            <T kind="small">GPay / UPI QR{o.payDetails.upiId ? ` · ${o.payDetails.upiId}` : ''} — send the QR image from RV web.</T>
          ) : <T kind="small">{o.payDetails.note}</T>}
          {o.payDetails.setBy ? <T kind="caption">Set by {o.payDetails.setBy}{o.payDetails.setAt ? ` · ${formatWhen(o.payDetails.setAt)}` : ''}</T> : null}
          {s.canPay && o.payDetails.method !== 'upi_qr' ? (
            <ConfirmButton
              label="Send these details" icon="logo-whatsapp" variant="outline" confirmLabel={wa ? 'Open WhatsApp' : 'Share'}
              question={`${wa ? 'WhatsApp opens' : 'The share sheet opens'} with the payment details for ${o.orderNumber} (${rupees(o.totalAmount)}) for ${o.customer.name || 'the customer'}. You press send there.`}
              onConfirm={() => send(payDetailsMessage(o, o.payDetails!, rupees(o.totalAmount)))}
            />
          ) : null}
        </Section>
      ) : null}

      {s.canRequestLink ? (
        <Section title="Razorpay payment link">
          <T kind="small">One secure link for {rupees(s.toRequest)} — the amount the server says no link covers yet. To split it into parts, use RV web.</T>
          <ConfirmButton
            label={`Create payment link · ${rupees(s.toRequest)}`} icon="link-outline" confirmLabel="Yes, create the link"
            question={`Create a Razorpay payment link for ${rupees(s.toRequest)} on order ${o.orderNumber}? It is valid for 48 hours. Nothing is sent to the customer yet.`}
            loading={request.isPending} onConfirm={() => request.mutate()}
          />
          {request.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(request.error)}</T> : null}
        </Section>
      ) : null}

      {parts.length ? (
        <Section title="Payment links">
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
