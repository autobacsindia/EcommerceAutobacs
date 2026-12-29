/** One bill we owe: its payments, papers and history, then Pay (an ordinary supplier payment for all or part of it), Edit and Cancel when the server allows. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, supplierBillsApi, supplyApi, type Frame, type SupplierBill } from '../../../src/api';
import { raisedNotice, type RaisedPayment } from '../../../src/api/money';
import { billDue, billPaths, payBillFields, payBillProblem } from '../../../src/api/supplierBills';
import { MAX_ATTACHMENTS } from '../../../src/lib/attachments';
import { formatDay, formatWhen } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { changedMeanwhile } from '../../../src/lib/moneySend';
import { cleanMoneyText, isMoney } from '../../../src/lib/payEdit';
import { ConfirmMoney } from '../../../src/payments/ConfirmMoney';
import { FileLinks } from '../../../src/payments/FileLinks';
import { KV, Problem, Tick, Warn } from '../../../src/payments/parts';
import { useMoneySend } from '../../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../../src/payments/usePaymentSaved';
import { spacing } from '../../../src/theme';
import { Button, ErrorState, Field, Screen, T } from '../../../src/ui';
import { AttachmentStrip } from '../../../src/ui/Attachments';
import { DetailSkeleton, NavRow, ReasonBox, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { SUPPLIER_BILLS_KEY } from '../../../src/work/keys';

type FormProps = { b: SupplierBill; onBack: () => void; onRefused: (e: unknown) => unknown };

/** A bill whose amount is not known cannot be paid: save the amount first. */
function AmountFirst({ b, onBack, onRefused, onSaved }: FormProps & { onSaved: (b: SupplierBill) => unknown }) {
  const [amount, setAmount] = useState('');
  const [asking, setAsking] = useState(false);
  const send = useMoneySend({ send: (v: string) => supplierBillsApi.setAmount(b, v), onSaved, onRefused: (e) => { setAsking(false); return onRefused(e); } });
  return (
    <Section title="Add the amount first">
      <T kind="small">The amount of this bill is not known yet. Save it, then pay all of it or a part.</T>
      <Field label="Bill amount (₹)" value={amount} onChangeText={(v) => { setAsking(false); setAmount(v); }} keyboardType="decimal-pad" />
      <Problem text={send.error} />
      {asking ? <ConfirmMoney question={`Save ${b.number} from ${b.supplier.name} as ${rupees(Number(cleanMoneyText(amount)))}?`} yes="Yes, save" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(amount)} />
        : <><Button label="Save amount" variant="primary" disabled={!isMoney(amount)} onPress={() => setAsking(true)} /><Button label="Back" variant="ghost" onPress={onBack} /></>}
    </Section>
  );
}

function PayBill({ b, onBack, onRefused, onSaved }: FormProps & { onSaved: (r: RaisedPayment) => unknown }) {
  const [d, setD] = useState({ amount: String(b.leftToAsk ?? ''), description: '', useCredit: false });
  const [files, setFiles] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<typeof d>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const supplier = useQuery({ queryKey: ['supplier', b.supplier.id], queryFn: () => supplyApi.supplier(b.supplier.id) });
  const credit = supplier.data?.credit?.find((c) => c.currency === 'INR' && c.owed > 0);
  const send = useMoneySend({
    send: (v: typeof d, id) => supplierBillsApi.pay(payBillFields(b.id, { ...v, useCredit: v.useCredit && !!credit }, id), files), onSaved,
    onRefused: (e) => { setAsking(false); return onRefused(e); },
  });
  return (
    <Section title={`Pay ${b.supplier.name}`}>
      <T kind="small">{rupees(b.leftToAsk ?? 0)} is left to pay. It goes to accounts to approve, then the admin pays from their saved bank or UPI details.</T>
      <Field label="Amount to pay now (₹)" value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
      <Field label="Note for accounts (optional)" value={d.description} onChangeText={(description) => set({ description })} maxLength={1000} />
      {credit ? <Tick on={d.useCredit} onChange={(useCredit) => set({ useCredit })} label="Use supplier credit on this payment" hint={`${b.supplier.name} owes us ${credit.owedText}. The server takes as much of it as it can off this payment.`} /> : null}
      <AttachmentStrip label="Bill photo or PDF for accounts (optional)" files={files} onChange={(f) => { setAsking(false); setFiles(f); }} max={MAX_ATTACHMENTS} />
      <Problem text={problem || send.error} />
      {asking ? (
        <ConfirmMoney question={`Ask accounts to approve ${rupees(Number(cleanMoneyText(d.amount)))} to ${b.supplier.name} for ${b.number}?`} notes={[d.useCredit && 'Supplier credit comes off it. The server works out what is left to transfer.']}
          yes="Yes, send" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : <><Button label="Send for approval" variant="primary" onPress={() => { const p = payBillProblem(b, d.amount); setProblem(p); if (!p) setAsking(true); }} /><Button label="Back" variant="ghost" onPress={onBack} /></>}
    </Section>
  );
}

export default function SupplierBillScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: [...SUPPLIER_BILLS_KEY, 'one', id], queryFn: () => supplierBillsApi.get(id) });
  const [mode, setMode] = useState<null | 'pay' | 'cancel'>(null);
  const [moved, setMoved] = useState('');
  const refresh = usePaymentSaved();
  const refused = async (e: unknown) => {
    if (!changedMeanwhile(e)) return;
    await q.refetch();
    setMoved(errorMessage(e)); setMode(null);
  };
  const cancel = useMoneySend({ send: (reason: string) => supplierBillsApi.cancel(id, reason), onSaved: async () => { setMode(null); setMoved(''); await refresh(); }, onRefused: refused });
  const pull = usePullRefresh(q.refetch);
  const b = q.data;
  if (!b) return <Screen><Stack.Screen options={{ title: 'Supplier bill' }} />{q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}</Screen>;
  const form = { b, onBack: () => setMode(null), onRefused: refused };
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: b.number }} />
      {moved ? <Warn>{`${moved} This is how the bill is now.`}</Warn> : null}
      <Section title={b.supplier.name}>
        <T kind="h2">{b.amount == null || b.owed == null ? 'Amount not known yet' : `${rupees(b.owed)} owed of ${rupees(b.amount)}`}</T>
        <KV k="State" v={b.stateLabel} />
        <KV k="Paid" v={b.paid > 0 ? rupees(b.paid) : null} />
        <KV k="Waiting" v={b.waiting > 0 ? `${rupees(b.waiting)} for approval or payment` : null} />
        <KV k="Bill" v={[b.billNumber, b.billDate && formatDay(b.billDate)].filter(Boolean).join(' · ')} />
        <KV k="Due" v={b.dueDate ? [formatDay(b.dueDate), billDue(b)].filter(Boolean).join(' · ') : 'No due date'} />
        <KV k="For" v={b.description} />
        <KV k="Order" v={b.order?.number} />
        <KV k="Added by" v={`${b.createdByName} · ${formatWhen(b.createdAt)}`} />
        <FileLinks files={b.files.map((f, i) => ({ id: f.id, path: billPaths.file(b.id, f.id), label: `Bill${b.files.length > 1 ? ` ${i + 1}` : ''}`, name: f.name || `${b.number}.pdf`, contentType: f.contentType }))} />
      </Section>
      {mode === 'pay' && (b.amount == null || b.leftToAsk == null) ? <AmountFirst {...form} onSaved={async () => { setMoved(''); await refresh(); }} />
        : mode === 'pay' ? (
          <PayBill key={b.rev} {...form} onSaved={async (r) => { setMode(null); setMoved(''); showToast({ text: raisedNotice(r), icon: 'checkmark-circle-outline', tone: 'ok' }); await refresh(); }} />
        ) : mode === 'cancel' ? <ReasonBox label={`Why cancel ${b.number} from ${b.supplier.name}?`} confirmLabel="Cancel the bill" busy={cancel.busy} onCancel={() => setMode(null)} onConfirm={cancel.submit} />
        : (
          <View style={{ gap: spacing.sm }}>
            {b.can.pay ? <Button label="Pay" variant="primary" icon="wallet-outline" onPress={() => { setMoved(''); setMode('pay'); }} /> : null}
            {b.can.edit ? <Button label="Edit" icon="create-outline" onPress={() => router.push({ pathname: '/payments/bills/form', params: { id: b.id } })} /> : null}
            {b.can.cancel ? <Button label="Cancel bill" variant="ghost" onPress={() => { cancel.reset(); setMode('cancel'); }} /> : null}
          </View>
        )}
      <Problem text={moved ? '' : cancel.error} />
      <Section title="Payments on this bill">
        {b.payments.length ? b.payments.map((p, i) => (
          <NavRow key={p.id} icon="wallet-outline" label={`${p.number}: ${rupees(p.amount + (p.credit ?? 0))}`} last={i === b.payments.length - 1}
            hint={`${p.statusLabel}${p.credit ? ` · ${rupees(p.credit)} from supplier credit, ${p.amount > 0 ? `${rupees(p.amount)} to pay` : 'nothing transferred'}` : ''}`}
            onPress={() => router.push({ pathname: '/payments/[id]', params: { id: p.id } })} />
        )) : <T kind="small">No payments yet.</T>}
      </Section>
      {b.history?.length ? <Section title="History">{b.history.map((h, i) => <T key={i} kind="small">{h.action.charAt(0).toUpperCase() + h.action.slice(1)} by {h.byName}, {formatWhen(h.at)}{h.note ? `: ${h.note}` : ''}</T>)}</Section> : null}
    </Screen>
  );
}
