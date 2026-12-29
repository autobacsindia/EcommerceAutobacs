/** One customer bank transfer in full: customer, products, order, quotation, payment and history, then Edit and Withdraw when the server allows. Confirming stays under Waiting for approval. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { bankTransfersApi, errorMessage, type TransferDetails, type TransferFull } from '../../src/api';
import { MAX_TRANSFER_ROWS, transferBody, transferDraft, transferProblem, type TransferDraft, type TransferRow } from '../../src/api/bankTransfers';
import { formatDay, formatWhen, istDate } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { KV, Problem, Warn } from '../../src/payments/parts';
import { TransferProof } from '../../src/payments/TransferProof';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../src/payments/usePaymentSaved';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const words = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '');

function EditForm({ t, onBack, onSaved, onRefused }: { t: TransferFull; onBack: () => void; onSaved: (t: TransferFull) => unknown; onRefused: () => unknown }) {
  const [d, setD] = useState<TransferDraft>(() => transferDraft(t));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<TransferDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const setRow = (i: number, over: Partial<TransferRow>) => set({ rows: d.rows!.map((r, j) => (j === i ? { ...r, ...over } : r)) });
  const send = useMoneySend({ send: (v: TransferDraft) => bankTransfersApi.edit(t.id, transferBody(v)), onSaved, onRefused: () => { setAsking(false); return onRefused(); } });
  return (
    <Section title="Edit">
      <T kind="small">{rupees(t.amount)} from {t.customer.name || 'the customer'}. The amount cannot change.{t.status === 'confirmed' ? ' It is already confirmed, so the order’s record changes with it.' : ''}</T>
      {d.rows ? (
        <>
          {d.rows.map((r, i) => (
            <Card key={i} style={{ gap: spacing.sm }}>
              <T kind="label">Payment {i + 1}</T>
              <Field label="UTR / bank reference" value={r.reference} onChangeText={(reference) => setRow(i, { reference })} autoCapitalize="characters" autoCorrect={false} maxLength={60} />
              <Field label="Amount (₹)" value={r.amount} onChangeText={(amount) => setRow(i, { amount })} keyboardType="decimal-pad" />
              <DateField label="Date paid" value={r.paidOn} onChange={(paidOn) => setRow(i, { paidOn })} max={istDate()} />
              {d.rows!.length > 1 ? <Button label="Remove this payment" variant="ghost" onPress={() => set({ rows: d.rows!.filter((_, j) => j !== i) })} /> : null}
            </Card>
          ))}
          {d.rows.length < MAX_TRANSFER_ROWS ? <Button label="Add another payment" icon="add-outline" onPress={() => set({ rows: [...d.rows!, { reference: '', amount: '', paidOn: '' }] })} /> : null}
        </>
      ) : (
        <>
          <Field label="UTR / bank reference" value={d.reference} onChangeText={(reference) => set({ reference })} autoCapitalize="characters" autoCorrect={false} maxLength={60} />
          <DateField label="Date paid" value={d.paidOn} onChange={(paidOn) => set({ paidOn })} max={istDate()} />
          {!t.extraChargeId ? <Button label="Paid in parts? Split into several payments" variant="ghost" onPress={() => set({ rows: [{ reference: d.reference, amount: String(t.amount), paidOn: d.paidOn }, { reference: '', amount: '', paidOn: d.paidOn }] })} /> : null}
        </>
      )}
      <Field label="Note" value={d.note} onChangeText={(note) => set({ note })} multiline maxLength={500} />
      <Field label="Why the change" value={d.reason} onChangeText={(reason) => set({ reason })} maxLength={500} placeholder="e.g. UTR typed wrong, checked the bank statement" />
      <Problem text={problem || send.error} />
      {asking ? (
        <ConfirmMoney question={`Save ${rupees(t.amount)} from ${t.customer.name || 'the customer'} for order ${t.orderNumber} as ${d.rows ? `${d.rows.length} payment${d.rows.length === 1 ? '' : 's'}` : `UTR ${d.reference.trim()}`}?`} yes="Yes, save" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : (
        <>
          <Button label="Save changes" variant="primary" disabled={send.busy} onPress={() => { const p = transferProblem(d, t.amount); setProblem(p); if (!p) setAsking(true); }} />
          <Button label="Back" variant="ghost" disabled={send.busy} onPress={onBack} />
        </>
      )}
    </Section>
  );
}

function Details({ d }: { d: TransferDetails }) {
  const o = d.order;
  const quote = d.quotation;
  return (
    <>
      {o ? (
        <>
          <Section title="Customer">
            <KV k="Name" v={o.customer.name} />
            <KV k="Phone" v={[o.customer.phone, o.customer.alternatePhone].filter(Boolean).join(', ')} />
            <KV k="Email" v={o.customer.email} />
            <KV k="Company" v={o.buyer.legalName} />
            <KV k="GSTIN" v={o.buyer.gstin} />
            <KV k="Ship to" v={o.shippingAddress?.lines.join(', ')} />
            <KV k="Bill to" v={o.billingAddress?.lines.join(', ')} />
          </Section>
          <Section title="Products">
            {o.items.map((i, n) => <T key={n} kind="small">{i.name}{i.variantLabel ? ` (${i.variantLabel})` : ''}: {i.quantity} × {rupees(i.price)} = {rupees(i.lineTotal)}</T>)}
          </Section>
          <Section title="Order">
            <KV k="Order" v={d.orderNumber} />
            <KV k="Status" v={words(o.status)} />
            <KV k="Payment" v={words(o.paymentStatus)} />
            <KV k="Sold by" v={d.salesPerson} />
            <KV k="Placed" v={o.createdAt ? formatWhen(o.createdAt) : null} />
            <KV k="Subtotal" v={o.totals.subtotal == null ? null : rupees(o.totals.subtotal)} />
            <KV k="Shipping" v={rupees(o.totals.shipping)} />
            <KV k="Tax" v={rupees(o.totals.tax)} />
            <KV k="Discount" v={o.totals.discount > 0 ? `${rupees(o.totals.discount)}${o.totals.couponCode ? ` (${o.totals.couponCode})` : ''}` : null} />
            <KV k="Total" v={o.totals.total == null ? null : rupees(o.totals.total)} />
          </Section>
        </>
      ) : <Warn>The order linked to this payment could not be found, so only the payment record is shown.</Warn>}
      <Section title="Quotation">
        {quote ? (
          <>
            <KV k="Number" v={quote.number} />
            {quote.lines.map((l) => <T key={l.n} kind="small">{l.name}: {l.quantity} × {rupees(l.offerPrice)} = {rupees(l.amount)}</T>)}
            <KV k="Discount" v={quote.discount > 0 ? rupees(quote.discount) : null} />
            <KV k="Delivery" v={quote.shipping > 0 ? rupees(quote.shipping) : 'Extra, as applicable'} />
            <KV k="Total" v={rupees(quote.total)} />
          </>
        ) : <T kind="small">No quotation for this order.</T>}
      </Section>
      {d.history.length || o?.statusHistory.length ? (
        <Section title="History">
          {d.history.map((h, i) => <T key={`p${i}`} kind="small">Payment {h.action}{h.by ? ` by ${h.by}` : ''}, {formatWhen(h.at)}{h.note ? `: ${h.note}` : ''}</T>)}
          {o?.statusHistory.map((h, i) => <T key={`o${i}`} kind="small">Order: {words(h.status)}{h.by ? ` by ${h.by}` : ''}{h.at ? `, ${formatWhen(h.at)}` : ''}{h.reason ? `: ${h.reason}` : ''}</T>)}
        </Section>
      ) : null}
    </>
  );
}

export default function BankTransferScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const t = useQuery({ queryKey: ['bank-transfers', 'one', id], queryFn: () => bankTransfersApi.get(id), staleTime: 0 });
  const more = useQuery({ queryKey: ['bank-transfers', 'details', id], queryFn: () => bankTransfersApi.details(id), staleTime: 0 });
  const [editing, setEditing] = useState(false);
  const refreshPayments = usePaymentSaved();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['bank-transfers'] }), refreshPayments()]);
  const saved = async (next: TransferFull) => {
    setEditing(false);
    await refresh();
    showToast({ text: `${rupees(next.amount)} for order ${next.orderNumber}: ${next.status === 'withdrawn' ? 'withdrawn' : 'saved'}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
  };
  // Refused: read it again, so the card above the form shows the transfer as it is now.
  const withdraw = useMoneySend({ send: () => bankTransfersApi.withdraw(id), onSaved: saved, onRefused: refresh });
  const pull = usePullRefresh(t.refetch, more.refetch);
  const x = t.data;
  if (!x) return <Screen><Stack.Screen options={{ title: 'Bank transfer' }} />{t.error ? <ErrorState message={errorMessage(t.error)} onRetry={() => void t.refetch()} /> : <DetailSkeleton />}</Screen>;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: `Order ${x.orderNumber}` }} />
      <Section title={x.extraChargeId ? 'Extra charge payment' : 'Payment'}>
        <T kind="h2">{rupees(x.amount)} from {x.customer.name || 'the customer'}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={x.statusLabel} tone={x.status === 'confirmed' ? 'ok' : x.status === 'rejected' ? 'bad' : x.status === 'pending' ? 'warn' : 'grey'} /></View>
        <KV k="UTR" v={x.reference} />
        <KV k="Date paid" v={x.paidOn ? formatDay(x.paidOn.slice(0, 10)) : null} />
        <KV k="Recorded" v={`${x.recordedBy}, ${formatWhen(x.recordedAt)}`} />
        <KV k={x.status === 'rejected' ? 'Rejected' : 'Confirmed'} v={more.data?.reviewedAt ? `${more.data.reviewedBy}, ${formatWhen(more.data.reviewedAt)}` : null} />
        <KV k="Reason" v={more.data?.reviewNote} />
        <KV k="Note" v={x.note} />
        <TransferProof t={x} />
      </Section>
      {editing && x.can.edit ? <EditForm t={x} onBack={() => setEditing(false)} onSaved={saved} onRefused={refresh} /> : (
        <>
          {x.can.edit ? <Button label="Edit" icon="create-outline" onPress={() => { withdraw.reset(); setEditing(true); }} /> : null}
          {x.can.edit && x.editableUntil ? <T kind="caption">You can edit until {formatWhen(x.editableUntil)}.</T> : null}
          {x.can.withdraw ? (
            <ConfirmButton label="Withdraw" variant="danger" loading={withdraw.busy} confirmLabel="Yes, withdraw" onConfirm={() => withdraw.submit(undefined)}
              question={`Withdraw ${rupees(x.amount)} from ${x.customer.name || 'the customer'} on order ${x.orderNumber}? Only if it was recorded by mistake: ${x.extraChargeId ? 'the extra charge' : 'the order'} becomes unpaid again.`} />
          ) : null}
        </>
      )}
      <Problem text={withdraw.error} />
      {more.data ? <Details d={more.data} /> : more.error ? <ErrorState message={errorMessage(more.error)} onRetry={() => void more.refetch()} /> : <DetailSkeleton />}
      {more.data?.canOpenOrder ? <Button label="Open the order" icon="open-outline" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: x.orderId } })} /> : null}
    </Screen>
  );
}
