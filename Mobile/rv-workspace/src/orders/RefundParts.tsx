/**
 * Refunds on an order, for accounts (RV web's WorkOrderPanel — same endpoints):
 *   LineRefundReview  an out-of-stock item the customer wants refunded:
 *                     Approve refund (the server cancels the item and sends the
 *                     money back through Razorpay itself) or Send back to sales
 *                     with a note. Shown only when the server lists 'approve' /
 *                     'reject' in the line's actions.
 *   OrderRefunds      every cancellation with the server's refund amount and
 *                     status; Send / Retry refund when its `canSendRefund` says so,
 *                     and Check Razorpay (`canCheckRazorpay`) for one already
 *                     sent from the Razorpay dashboard. Mark as refunded / not refunded
 *                     sets the status by hand when the money went back another way.
 *
 * Nothing is optimistic. Each button asks once more (showing the server's amount
 * where it has one), is off while sending, and the order on screen is replaced
 * only by the server's answer. A second press or a retry cannot refund twice:
 * the server claims the approval first (a second one gets a 409) and refuses a
 * refund that is already sent — the web sends no extra idempotency field here,
 * and neither does the app.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, moneyApi, orderMoneyApi, type OrderCancellation, type RazorpayCheck, type WorkOrder } from '../api';
import { methodLabel, newPaidOutside, paidOutsideProblem, razorpayCheckText, type PaidOutside } from '../api/orderMoney';
import { formatDay } from '../lib/dates';
import { rupees } from '../lib/format';
import { refundReviewActions, refundStatusText } from '../lib/money';
import { HOME_KEY, orderWorkKey, REFUNDS_KEY, WORK_QUEUE_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { ReasonBox } from '../ui/kit';
import { showToast } from '../ui/toast';
import { Actions, ActionText, Box, ConfirmMoney, PaidOutsideFields, useMoneyAction } from './moneyParts';

/** After a refund answer (done or refused): show the server's order, re-read the queues it left. */
function useRefundWrite<A>(orderId: string, fn: (arg: A) => Promise<WorkOrder>, done: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: true },
    mutationFn: fn,
    onSuccess: (order) => {
      qc.setQueryData(['order', orderId, 'work'], order);
      showToast({ text: done, icon: 'checkmark-circle-outline', tone: 'ok' });
    },
    // Refused (someone else did it, over the limit, the gateway said no): read the order again.
    onError: () => void qc.invalidateQueries({ queryKey: ['order', orderId] }),
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }),
      qc.invalidateQueries({ queryKey: REFUNDS_KEY }),
      qc.invalidateQueries({ queryKey: HOME_KEY }),
    ]),
  });
}

export function LineRefundReview({ orderId, itemId, name, actions }: { orderId: string; itemId: string; name: string; actions?: string[] }) {
  const [step, setStep] = useState<null | 'approve' | 'reject'>(null);
  const can = refundReviewActions(actions);
  const act = useRefundWrite(
    orderId,
    (v: { approve: boolean; note?: string }) => moneyApi.reviewRefund(orderId, itemId, v),
    'Saved',
  );
  if (!can.approve && !can.reject) return null;

  return (
    <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
      {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
      {step === 'reject' ? (
        <ReasonBox
          label="Why are you sending it back? (sales will see this)"
          confirmLabel="Send back to sales"
          busy={act.isPending}
          onCancel={() => setStep(null)}
          onConfirm={(note) => act.mutate({ approve: false, note }, { onSuccess: () => setStep(null) })}
        />
      ) : step === 'approve' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="bodyBold">Approve the refund for “{name}”? It will be cancelled and the refund sent to the customer now.</T>
          <T kind="small">The server works out the amount from what the customer paid and shows it under Refunds. This cannot be undone.</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setStep(null)} style={{ flex: 1 }} disabled={act.isPending} />
            <Button label="Yes, approve refund" variant="primary" onPress={() => act.mutate({ approve: true }, { onSuccess: () => setStep(null) })} loading={act.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {can.reject ? <Button label="Send back" onPress={() => setStep('reject')} style={{ flexGrow: 1 }} /> : null}
          {can.approve ? <Button label="Approve refund" variant="primary" onPress={() => setStep('approve')} style={{ flexGrow: 1 }} /> : null}
        </View>
      )}
    </View>
  );
}

/**
 * Set the status by hand (admin, accounts, marketing head — the server's flags):
 * the money already went back outside Razorpay, or it did not after all. Nothing is
 * sent. The server takes only the full amount it says is owed, and refuses a second one.
 */
function MarkRefund({ orderId, customer, c }: { orderId: string; customer: string; c: OrderCancellation }) {
  const qc = useQueryClient();
  const [step, setStep] = useState<null | 'form' | 'confirm' | 'not'>(null);
  const [form, setForm] = useState<PaidOutside>(newPaidOutside);
  const key = orderWorkKey(orderId);
  const common = {
    records: [key], also: [WORK_QUEUE_KEY, REFUNDS_KEY, HOME_KEY],
    onDone: (next: WorkOrder) => { qc.setQueryData(key, next); setStep(null); setForm(newPaidOutside()); },
  };
  const amount = c.refundAmount;
  const mark = useMoneyAction({ ...common, send: (f: PaidOutside) => orderMoneyApi.markRefunded(orderId, c.id, f, amount ?? 0), done: 'Marked as refunded' });
  const undo = useMoneyAction({ ...common, send: (reason: string) => orderMoneyApi.markNotRefunded(orderId, c.id, reason), done: 'Marked as not refunded' });
  const canMark = !!c.canMarkRefunded && amount != null;
  if (!canMark && !c.canMarkNotRefunded) return null;

  if (step === 'form' && canMark) {
    const problem = paidOutsideProblem(form);
    return (
      <Box title={`Record a refund of ${rupees(amount)} paid outside Razorpay`} hint="This records money that has already gone back. Nothing is sent to the customer from here.">
        <PaidOutsideFields value={form} onChange={setForm} />
        {problem && form.offlineMethod ? <T kind="caption">{problem}</T> : null}
        <Actions act={mark} label="Continue" onPress={() => setStep('confirm')} onBack={() => setStep(null)} disabled={!!problem} backLabel="Cancel" />
      </Box>
    );
  }
  if (step === 'confirm' && canMark) {
    return (
      <ConfirmMoney
        title="Record this refund?"
        rows={[['Amount', rupees(amount)], ['Paid to', customer], ['How', methodLabel(form.offlineMethod)], ['Reference', form.reference.trim()], ['Paid on', formatDay(form.paidAt)]]}
        note="Only if the customer already has this money. Nothing is sent from here."
        act={mark}
        label="Yes, mark as refunded"
        onConfirm={() => void mark.run(form)}
        onBack={() => setStep('form')}
      />
    );
  }
  if (step === 'not' && c.canMarkNotRefunded) {
    return (
      <View style={{ gap: spacing.sm }}>
        <ActionText act={undo} />
        <ReasonBox
          label="Why was this not refunded after all? It goes back to “refund not sent yet”."
          confirmLabel={undo.mustRead ? 'Check first' : 'Mark as not refunded'}
          min={5}
          busy={undo.busy}
          onCancel={() => setStep(null)}
          onConfirm={(reason) => void undo.run(reason)}
        />
      </View>
    );
  }
  return (
    <View style={{ gap: 4 }}>
      <ActionText act={mark} />
      <ActionText act={undo} />
      {canMark ? <Button label="Mark as refunded" onPress={() => setStep('form')} /> : null}
      {c.canMarkNotRefunded ? <Button label="Mark as not refunded" onPress={() => setStep('not')} /> : null}
    </View>
  );
}

function RefundRow({ orderId, customer, c, first }: { orderId: string; customer: string; c: OrderCancellation; first: boolean }) {
  const [asking, setAsking] = useState(false);
  const send = useRefundWrite(orderId, () => moneyApi.sendRefund(orderId, c.id), 'Refund sent');
  const failed = c.refundStatus === 'failed';
  const amount = c.refundAmount != null ? rupees(c.refundAmount) : '';
  return (
    <View style={{ gap: 6, paddingTop: first ? 0 : spacing.sm, borderTopWidth: first ? 0 : 1, borderTopColor: colors.line }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T style={{ flex: 1 }}>{c.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}</T>
        {amount ? <T kind="bodyBold">{amount}</T> : null}
      </View>
      {c.refundStatus ? <Chip label={refundStatusText(c.refundStatus)} tone={failed ? 'bad' : c.refundStatus === 'completed' ? 'ok' : 'info'} /> : null}
      {c.refundFailure ? <T kind="small" style={{ color: colors.bad }}>{c.refundFailure}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      {c.canSendRefund ? (
        asking ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">Send the {amount ? `${amount} ` : ''}refund to the customer now? This cannot be undone.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Back" onPress={() => setAsking(false)} style={{ flex: 1 }} disabled={send.isPending} />
              <Button
                label={amount ? `Yes, send ${amount}` : 'Yes, send it'}
                variant="primary"
                onPress={() => send.mutate(undefined, { onSettled: () => setAsking(false) })}
                loading={send.isPending}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        ) : (
          <Button label={failed ? 'Retry refund' : 'Send refund'} variant="primary" icon="send-outline" onPress={() => setAsking(true)} />
        )
      ) : null}
      {c.refundPaidBy ? (
        <T kind="caption">Paid outside the website: {methodLabel(c.refundPaidBy.method)}{c.refundPaidBy.reference ? `, ref ${c.refundPaidBy.reference}` : ''}</T>
      ) : null}
      {asking ? null : <MarkRefund orderId={orderId} customer={customer} c={c} />}
    </View>
  );
}

/** A refund made on the Razorpay dashboard is found and recorded here. It only reads Razorpay. */
function CheckRazorpay({ orderId }: { orderId: string }) {
  const act = useMoneyAction<void, RazorpayCheck>({
    send: () => orderMoneyApi.checkRazorpay(orderId),
    records: [orderWorkKey(orderId)],
    also: [WORK_QUEUE_KEY, REFUNDS_KEY, HOME_KEY],
    done: razorpayCheckText,
  });
  return (
    <View style={{ gap: 4 }}>
      <Button label={act.busy ? 'Checking Razorpay…' : 'Check Razorpay'} icon="refresh-outline" loading={act.busy} onPress={() => void act.run()} />
      <T kind="caption">Looks for refunds already made on Razorpay and records them here. It does not send money.</T>
      <ActionText act={act} />
    </View>
  );
}

export function OrderRefunds({ order }: { order: WorkOrder }) {
  const list = order.cancellations ?? [];
  if (!list.length && !order.canCheckRazorpay) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">Refunds</T>
      <Card style={{ gap: spacing.sm }}>
        {list.map((c, i) => <RefundRow key={c.id} orderId={order.id} customer={order.customer.name} c={c} first={i === 0} />)}
        {order.canCheckRazorpay ? <CheckRazorpay orderId={order.id} /> : null}
      </Card>
    </View>
  );
}
