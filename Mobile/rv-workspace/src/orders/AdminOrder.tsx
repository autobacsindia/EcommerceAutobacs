/**
 * Admin only (the routes answer nobody else): cancel an order, cancel some of its
 * items, and send the money back. The same routes as RV web's admin order page.
 *
 * Cancelling and refunding are two steps, as there: the server prices the refund when
 * the cancellation is saved, and sending it is a separate press.
 *
 * Cancelling items has NO repeat guard on the server (the same request twice cancels
 * twice as many). So after any answer that is not a clear yes, what is left is read
 * from the server again and every quantity goes back to none before it can be sent.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ApiError, errorMessage, orderMoneyApi } from '../api';
import {
  CANCEL_REASONS, canCancelOrder, cancelLines, cancelWarnings, canRefundOrder, methodLabel, newPaidOutside, paidOutsideProblem, refundsDue,
  type AdminOrder, type Cancellations, type CancelItems, type PaidOutside, type RemainingLine,
} from '../api/orderMoney';
import { formatDay } from '../lib/dates';
import { rupees } from '../lib/format';
import { Tick } from '../payments/parts';
import { adminOrderKey, APPROVALS_KEY, cancellationsKey, HOME_KEY, REFUNDS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { Actions, ActionText, Box, Choices, ConfirmMoney, PaidOutsideFields, useMoneyAction } from './moneyParts';

const touched = (orderId: string) => [['order', orderId], WORK_QUEUE_KEY, REFUNDS_KEY, APPROVALS_KEY, HOME_KEY, ['orders']];
const nameOf = (l: Pick<RemainingLine, 'name' | 'variantLabel'>) => [l.name || 'Item', l.variantLabel].filter(Boolean).join(', ');

function CancelOrder({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [notes, setNotes] = useState('');
  const act = useMoneyAction<void, void>({
    send: () => orderMoneyApi.cancelOrder(orderId, notes), records: [adminOrderKey(orderId)], also: touched(orderId), done: 'Order cancelled', onDone: onClose,
  });
  return (
    <Box title="Cancel the whole order?" hint="The customer is emailed. A cancelled order cannot be opened again. Any refund is sent separately.">
      <Field label="Note (optional)" value={notes} onChangeText={setNotes} multiline maxLength={500} />
      <ActionText act={act} />
      <Actions act={act} label="Yes, cancel order" danger onPress={() => void act.run()} onBack={onClose} />
    </Box>
  );
}

function CancelSome({ orderId, remaining, reading, onClose }: { orderId: string; remaining: RemainingLine[]; reading: boolean; onClose: () => void }) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [sure, setSure] = useState(false);
  const act = useMoneyAction<CancelItems, string>({
    send: (f) => orderMoneyApi.cancelItems(orderId, f), records: [cancellationsKey(orderId)], also: touched(orderId), done: (m) => m, onDone: onClose,
  });
  const lines = cancelLines(remaining, qty);
  const submit = async () => {
    const r = await act.run({ lines, reason, notes });
    if (r.kind === 'busy' || r.kind === 'done') return;
    // Not a clear yes: choose again from what the server now says is left.
    setQty({});
    setSure(false);
  };
  if (sure) {
    return (
      <ConfirmMoney
        title="Cancel these items?"
        rows={[
          ...lines.map((l) => ['Cancel', `${nameOf(remaining.find((x) => x.itemId === l.itemId)!)} × ${l.quantity}`] as const),
          ['Reason', CANCEL_REASONS.find((x) => x.value === reason)?.label ?? ''],
        ]}
        note={[...cancelWarnings(remaining, qty), 'The server works out the refund, less any discount on this order. Sending it is a separate step.'].join(' ')}
        act={act} label="Yes, cancel items" danger onConfirm={() => void submit()} onBack={() => setSure(false)}
      />
    );
  }
  return (
    <Box title="Cancel items" hint="How many of each should be cancelled?">
      {remaining.map((l) => (
        <View key={l.itemId} style={{ gap: 4 }}>
          <T>{nameOf(l)}</T>
          <T kind="caption">{l.quantity} can be cancelled{l.packed > 0 ? `, ${l.packed} already packed` : ''}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Button label="Less" onPress={() => setQty({ ...qty, [l.itemId]: Math.max(0, (qty[l.itemId] ?? 0) - 1) })} disabled={act.busy || !qty[l.itemId]} />
            <T kind="bodyBold">{Math.min(qty[l.itemId] ?? 0, l.quantity)}</T>
            <Button label="More" onPress={() => setQty({ ...qty, [l.itemId]: Math.min(l.quantity, (qty[l.itemId] ?? 0) + 1) })} disabled={act.busy || (qty[l.itemId] ?? 0) >= l.quantity} />
          </View>
        </View>
      ))}
      {cancelWarnings(remaining, qty).map((w) => <T key={w} kind="small" style={{ color: colors.warn }}>{w}</T>)}
      <Choices label="Reason" options={CANCEL_REASONS} value={reason} onChange={setReason} />
      <Field label="Notes (optional)" value={notes} onChangeText={setNotes} maxLength={200} />
      <ActionText act={act} />
      <Actions
        act={act} label="Continue" backLabel="Close" onBack={onClose}
        onPress={() => { if (act.mustRead) void submit(); else { act.clear(); setSure(true); } }}
        disabled={!act.mustRead && (reading || !lines.length || !reason)}
      />
    </Box>
  );
}

/** Every refund still due on an order cancelled item by item. */
function RefundItems({ orderId, customer, c }: { orderId: string; customer: string; c: Cancellations }) {
  const [sure, setSure] = useState(false);
  const act = useMoneyAction<void, string>({
    send: () => orderMoneyApi.refundAll(orderId), records: [cancellationsKey(orderId)], also: touched(orderId), done: (m) => m, onDone: () => setSure(false),
  });
  const due = refundsDue(c);
  const repair = c.refundRepairNeeded ? 'Items cancelled with the order that have no refund record yet are recorded and sent too.' : '';
  if (!sure) {
    return (
      <View style={{ gap: 4 }}>
        {due.map((d) => (
          <View key={d.id}>
            <T kind="small">Cancellation {d.sequence}: {rupees(d.rupees)} to refund</T>
            {d.failure ? <T kind="caption" style={{ color: colors.bad }}>Last attempt failed: {d.failure}</T> : null}
          </View>
        ))}
        {repair ? <T kind="caption">{repair}</T> : null}
        <Button label="Send every refund due" variant="primary" icon="send-outline" onPress={() => { act.clear(); setSure(true); }} />
      </View>
    );
  }
  return (
    <ConfirmMoney
      title="Send every refund due on this order?"
      rows={[...due.map((d) => [`Cancellation ${d.sequence}`, rupees(d.rupees)] as const), ['Goes to', customer], ['How', 'Razorpay, back to how they paid']]}
      note={['This cannot be undone.', repair].filter(Boolean).join(' ')}
      act={act} label="Yes, send refund" onConfirm={() => void act.run()} onBack={() => setSure(false)}
    />
  );
}

/** The whole order's money: sent through Razorpay, or recorded when it was already paid back another way. */
function RefundOrder({ orderId, o }: { orderId: string; o: AdminOrder }) {
  const [step, setStep] = useState<null | 'send' | 'form' | 'record'>(null);
  const [form, setForm] = useState<PaidOutside>(newPaidOutside);
  const [notify, setNotify] = useState(true);
  const common = { records: [adminOrderKey(orderId)], also: touched(orderId), done: (m: string) => m, onDone: () => setStep(null) };
  const send = useMoneyAction<void, string>({ ...common, send: () => orderMoneyApi.refundOrder(orderId) });
  const record = useMoneyAction<void, string>({ ...common, send: () => orderMoneyApi.refundOrderOutside(orderId, form, o.paidAmount, notify) });
  const amount = rupees(o.paidAmount);

  const sendNow = async () => {
    const r = await send.run();
    const e = 'error' in r ? r.error : null;
    // Already refunded by hand on Razorpay: the server says so, and it can only be recorded.
    if (e instanceof ApiError && e.extra.offlineSettlementSuggested) {
      const ref = /rfnd_[A-Za-z0-9]+/.exec(String(e.extra.gatewayError ?? ''))?.[0] ?? '';
      setForm((f) => ({ ...f, reference: ref || f.reference }));
      setStep('form');
    }
  };

  if (step === 'send') {
    return (
      <ConfirmMoney
        title={`Refund ${amount}?`} rows={[['Amount', amount], ['Goes to', o.customer], ['How', 'Razorpay, back to how they paid']]} note="This cannot be undone."
        act={send} label="Yes, send refund" onConfirm={() => void sendNow()} onBack={() => setStep(null)}
      />
    );
  }
  if (step === 'form') {
    const problem = paidOutsideProblem(form);
    return (
      <Box title={`Record a refund of ${amount} paid outside Razorpay`} hint="This records money that has already gone back. Nothing is sent from here.">
        <ActionText act={send} />
        <PaidOutsideFields value={form} onChange={setForm} />
        <Tick on={notify} onChange={setNotify} label="Email the customer about it" />
        {problem && form.offlineMethod ? <T kind="caption">{problem}</T> : null}
        <Actions act={record} label="Continue" onPress={() => { record.clear(); setStep('record'); }} onBack={() => setStep(null)} disabled={!!problem} backLabel="Cancel" />
      </Box>
    );
  }
  if (step === 'record') {
    return (
      <ConfirmMoney
        title="Record this refund?"
        rows={[['Amount', amount], ['Paid to', o.customer], ['How', methodLabel(form.offlineMethod)], ['Reference', form.reference.trim()], ['Paid on', formatDay(form.paidAt)]]}
        note={`Only if the customer already has this money.${notify ? ' They will be emailed.' : ''}`}
        act={record} label="Yes, record it" onConfirm={() => void record.run()} onBack={() => setStep('form')}
      />
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="small">Refund due: {amount}</T>
      {o.refund?.failure ? <T kind="small" style={{ color: colors.bad }}>Last attempt: {o.refund.failure}</T> : null}
      <ActionText act={send} />
      <Button label={o.refund?.status === 'failed' ? 'Retry refund' : `Refund ${amount}`} variant="primary" icon="send-outline" onPress={() => { send.clear(); setStep('send'); }} />
      <Button label="Already paid back outside Razorpay" onPress={() => setStep('form')} />
    </View>
  );
}

export function AdminOrderCard({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState<null | 'order' | 'items'>(null);
  // Always read afresh: a cancellation is chosen from what is left now.
  const order = useQuery({ queryKey: adminOrderKey(orderId), queryFn: () => orderMoneyApi.adminOrder(orderId), staleTime: 0, retry: 1 });
  const items = useQuery({ queryKey: cancellationsKey(orderId), queryFn: () => orderMoneyApi.cancellations(orderId), staleTime: 0, retry: 1 });
  const error = order.error ?? items.error;
  const o = order.data;
  const c = items.data;
  const refundItems = !!o && !!c && o.paymentStatus === 'paid' && (refundsDue(c).length > 0 || c.refundRepairNeeded);
  const refundWhole = !!o && canRefundOrder(o);
  const canItems = !!c?.remaining.length;
  if (!error && (!o || !c)) return null;
  if (!error && !refundItems && !refundWhole && !canItems && !canCancelOrder(o!)) return null;
  const close = () => setOpen(null);
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Cancel and refund (admin)</T>
      <Card style={{ gap: spacing.sm }}>
        {error ? (
          <>
            <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T>
            <Button label="Try again" onPress={() => { void order.refetch(); void items.refetch(); }} />
          </>
        ) : null}
        {refundItems ? <RefundItems orderId={orderId} customer={o.customer} c={c} /> : null}
        {refundWhole ? <RefundOrder orderId={orderId} o={o} /> : null}
        {/* Stays open through a failed read, so an unclear answer is not forgotten. */}
        {open === 'items' && c ? <CancelSome orderId={orderId} remaining={c.remaining} reading={items.isFetching} onClose={close} /> : null}
        {open === 'order' ? <CancelOrder orderId={orderId} onClose={close} /> : null}
        {open ? null : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {canItems ? <Button label="Cancel items" variant="danger" onPress={() => setOpen('items')} disabled={items.isFetching || !!items.error} style={{ flexGrow: 1 }} /> : null}
            {o && canCancelOrder(o) ? <Button label="Cancel whole order" variant="danger" onPress={() => setOpen('order')} style={{ flexGrow: 1 }} /> : null}
          </View>
        )}
      </Card>
    </View>
  );
}
