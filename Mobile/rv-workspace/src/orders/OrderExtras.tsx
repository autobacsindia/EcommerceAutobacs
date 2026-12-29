/**
 * An order's extra charges (RV web's OrderExtraCharges): the server's sum, each one
 * with what may be done to it, asking Accounts for a new one, and recording money
 * the customer has already paid outside the website. Shown to whoever the server lets in.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { clientId, errorMessage, orderMoneyApi, type ExtraAsk, type ExtraCharge, type ReceivedEdit } from '../api';
import { ApiError } from '../api/http';
import { extraAskProblem } from '../api/orderMoney';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import { loaded } from '../lib/queryState';
import { APPROVALS_KEY, EXTRA_RECEIVED_KEY, EXTRAS_KEY, HOME_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Button, Chip, Field, T } from '../ui';
import { Section } from '../ui/kit';
import { ExtraActions, ExtraFacts, ReceivedForm } from './ExtraActions';
import { Actions, ActionText, Box, Choices, ConfirmMoney, useMoneyAction } from './moneyParts';

export const orderExtrasKey = (orderId: string) => ['order', orderId, 'extra-charges'] as const;
const also = [EXTRAS_KEY, EXTRA_RECEIVED_KEY, HOME_KEY, APPROVALS_KEY];

function AskForm({ orderId, customer, onClose }: { orderId: string; customer: string; onClose: () => void }) {
  // One key per form opened: pressing twice, or again after a lost answer, makes one extra.
  const [key] = useState(clientId);
  const [f, setF] = useState<ExtraAsk>({ amount: '', reason: '', confirmed: false });
  const [sure, setSure] = useState(false);
  const act = useMoneyAction({ records: [orderExtrasKey(orderId)], also, send: (v: ExtraAsk) => orderMoneyApi.askExtra(orderId, v, key), done: 'Sent to Accounts', onDone: onClose });
  const problem = extraAskProblem(f);
  if (sure) {
    return (
      <ConfirmMoney title={`Ask for ${rupees(Number(f.amount))} extra?`} rows={[['Amount', `${rupees(Number(f.amount))}, GST included`], ['Customer', customer], ['Reason', f.reason.trim()]]}
        note="Accounts approves it first. After that you can send the payment link." act={act} label="Send to Accounts" onConfirm={() => void act.run(f)} onBack={() => setSure(false)} />
    );
  }
  return (
    <Box title="Add an extra charge">
      <Field label="Extra amount in rupees, GST included" value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} keyboardType="decimal-pad" maxLength={12} />
      <Field label="Reason (the customer will see this)" placeholder="Example: Larger screen fitting" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} multiline maxLength={500} />
      <Choices label="Has the customer agreed to pay this extra amount?" options={[{ value: 'yes', label: 'Yes, they agreed' }, { value: 'no', label: 'Not yet' }]} value={f.confirmed ? 'yes' : 'no'} onChange={(v) => setF({ ...f, confirmed: v === 'yes' })} />
      {problem ? <T kind="caption">{problem}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label="Continue" onPress={() => setSure(true)} onBack={onClose} disabled={!!problem} backLabel="Cancel" />
    </Box>
  );
}

function NewReceived({ orderId, customer, onClose }: { orderId: string; customer: string; onClose: () => void }) {
  const [key] = useState(clientId);
  const act = useMoneyAction({ records: [orderExtrasKey(orderId)], also: [...also, ['order', orderId]], send: (f: ReceivedEdit) => orderMoneyApi.addReceived(orderId, f, key), done: 'Recorded', onDone: onClose });
  return <ReceivedForm orderId={orderId} customer={customer} act={act} onClose={onClose} />;
}

function Row({ x, records }: { x: ExtraCharge; records: readonly unknown[] }) {
  return (
    <View style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{x.reason}</T>
        <T kind="bodyBold">{rupees(x.amount)}</T>
      </View>
      <Chip label={x.statusLabel} tone={x.status === 'paid' && !x.refund ? 'ok' : ['rejected', 'cancelled', 'voided'].includes(x.status) ? 'grey' : 'warn'} />
      <T kind="caption">{`${x.received ? 'Added' : 'Asked'} by ${x.requestedBy || 'staff'} · ${formatWhen(x.requestedAt)}`}</T>
      <ExtraFacts x={x} />
      <ExtraActions x={x} records={records} />
    </View>
  );
}

export function OrderExtrasCard({ orderId, customer }: { orderId: string; customer: string }) {
  const key = orderExtrasKey(orderId);
  const q = useQuery({ queryKey: key, queryFn: () => orderMoneyApi.orderExtras(orderId), retry: 0 });
  const [form, setForm] = useState<null | 'ask' | 'received'>(null);
  const v = loaded(q);
  if (v.kind === 'loading') return null;
  if (v.kind === 'failed') {
    // Teams that do not see extra charges are refused: nothing to show them.
    if (v.error instanceof ApiError && [403, 404].includes(v.error.status)) return null;
    return <Section title="Extra charges"><T kind="small">{errorMessage(v.error)}</T><Button label="Try again" onPress={() => void q.refetch()} /></Section>;
  }
  const { extras, totals, canAdd, canRecordReceived, items = [], priceChanges = [] } = v.data;
  if (!extras.length && !canAdd && !canRecordReceived) return null;
  const close = () => setForm(null);
  return (
    <Section title="Extra charges">
      {totals.extrasWaiting > 0 ? <T kind="small">{`Extra ${rupees(totals.extrasWaiting)} not paid yet. Delivery continues as normal.`}</T> : null}
      {extras.length ? (
        <>
          <T>{`Original ${rupees(totals.original)} + extras paid ${rupees(totals.extrasPaid)}`}</T>
          <T kind="bodyBold">{`Total ${rupees(totals.finalAmount)}`}</T>
          {totals.extrasRefunded > 0 ? <T kind="small">{`${rupees(totals.extrasRefunded)} of extras refunded`}</T> : null}
          {totals.extrasRefundDue > 0 ? <T kind="small" style={{ color: colors.bad }}>{`${rupees(totals.extrasRefundDue)} still to refund`}</T> : null}
          {totals.gst && totals.gst.extras > 0 ? <T kind="caption">{`GST included: ${rupees(totals.gst.total)}`}</T> : null}
        </>
      ) : <T kind="small">None on this order.</T>}
      {priceChanges.map((c) => <T key={c.lineId} kind="small">{`${items.find((i) => i.lineId === c.lineId)?.name || 'Product'}: was ${rupees(c.original)}, now ${rupees(c.total)}`}</T>)}
      {form === 'ask' ? <AskForm orderId={orderId} customer={customer} onClose={close} /> : form === 'received' ? <NewReceived orderId={orderId} customer={customer} onClose={close} /> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {canAdd ? <Button label="Add extra charge" icon="add" onPress={() => setForm('ask')} style={{ flexGrow: 1 }} /> : null}
          {canRecordReceived ? <Button label="Record money received" icon="wallet-outline" onPress={() => setForm('received')} style={{ flexGrow: 1 }} /> : null}
        </View>
      )}
      {extras.map((x) => <Row key={x.id} x={x} records={key} />)}
    </Section>
  );
}
