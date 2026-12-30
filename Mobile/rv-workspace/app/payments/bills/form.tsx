/** Add a supplier's bill, or edit one (`id`). Only the supplier is needed; the rest can be filled in later. Accounts must say why when it edits (the server checks). */
import { useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage, supplierBillsApi, type SupplierBill } from '../../../src/api';
import { billDraft, billFields, billProblem, type BillDraft } from '../../../src/api/supplierBills';
import { MAX_ATTACHMENTS } from '../../../src/lib/attachments';
import { istDate } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { changedMeanwhile } from '../../../src/lib/moneySend';
import { cleanMoneyText } from '../../../src/lib/payEdit';
import { ConfirmMoney } from '../../../src/payments/ConfirmMoney';
import { OrderPick } from '../../../src/payments/CourierPick';
import { Problem, Warn } from '../../../src/payments/parts';
import { PickedSupplierRow, SupplierPick } from '../../../src/payments/SupplierPick';
import { useFreshRecord } from '../../../src/payments/useFreshRecord';
import { useMoneySend } from '../../../src/payments/useMoneySend';
import { Button, ErrorState, Field, Screen, T } from '../../../src/ui';
import { AttachmentStrip } from '../../../src/ui/Attachments';
import { DateField } from '../../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { SUPPLIER_BILLS_KEY } from '../../../src/work/keys';

function BillForm({ bill, note, onChanged }: { bill?: SupplierBill; note: string; onChanged: (e: unknown) => unknown }) {
  const qc = useQueryClient();
  const [d, setD] = useState<BillDraft>(() => billDraft(bill));
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<BillDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const send = useMoneySend({
    send: (v: BillDraft, id) => supplierBillsApi.save(bill?.id ?? null, billFields(v, bill, id), v.files),
    onSaved: async (b) => {
      await qc.invalidateQueries({ queryKey: SUPPLIER_BILLS_KEY });
      showToast({ text: `${b.number} ${bill ? 'saved' : 'added'}: ${b.amount == null ? 'amount not known yet' : rupees(b.amount)}, ${b.supplier.name}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
    onRefused: (e) => { setAsking(false); return changedMeanwhile(e) ? onChanged(e) : undefined; },
  });
  const money = d.amount.trim() ? rupees(Number(cleanMoneyText(d.amount))) : 'no amount yet';
  return (
    <Screen>
      <Stack.Screen options={{ title: bill ? `Edit ${bill.number}` : 'Add a supplier bill' }} />
      {note && bill ? <Warn>{`${note} The bill is now ${bill.amount == null ? 'without an amount' : rupees(bill.amount)}. Make your change again.`}</Warn> : null}
      <Section title="Supplier">
        {d.supplier ? (bill ? <T kind="bodyBold">{d.supplier.name}</T> : <PickedSupplierRow s={d.supplier} onChange={() => set({ supplier: null })} disabled={send.busy} />)
          : <SupplierPick label="Type the supplier’s name" name={typed} onName={setTyped} onPick={(supplier) => set({ supplier })} />}
      </Section>
      <Section title="The bill">
        <Field label="Bill amount (₹), empty if not known yet" value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
        <Field label="Bill number (optional)" value={d.billNumber} onChangeText={(billNumber) => set({ billNumber })} autoCorrect={false} maxLength={60} />
        <DateField label="Bill date (optional)" value={d.billDate} onChange={(billDate) => set({ billDate })} max={istDate()} />
        <DateField label="Pay by (optional)" value={d.dueDate} onChange={(dueDate) => set({ dueDate })} />
        <Field label="What it is for (optional)" value={d.description} onChangeText={(description) => set({ description })} multiline maxLength={500} />
        <T kind="small">For an order (optional)</T>
        <OrderPick picked={d.order} onPick={(order) => set({ order })} />
        <AttachmentStrip label="Photo or PDF of the bill" files={d.files} onChange={(files) => set({ files })} max={MAX_ATTACHMENTS} />
        {bill ? <Field label="Why the change (kept in the history)" value={d.reason} onChangeText={(reason) => set({ reason })} maxLength={500} /> : null}
      </Section>
      <Problem text={problem || send.error} />
      {asking ? <ConfirmMoney question={`${bill ? 'Save' : 'Add'} this bill from ${d.supplier?.name}, ${money}?`} notes={['This pays nothing. It records what we owe.']} yes={bill ? 'Yes, save' : 'Yes, add'} busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
        : <Button label={bill ? 'Save changes' : 'Add the bill'} variant="primary" disabled={send.busy} onPress={() => { const p = billProblem(d); setProblem(p); if (!p) setAsking(true); }} />}
    </Screen>
  );
}

export default function BillFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { q, round, note, onRefused } = useFreshRecord<SupplierBill | null>(['supplier-bill', id ?? 'new'], () => (id ? supplierBillsApi.get(id) : Promise.resolve(null)));
  if (q.data === undefined) return <Screen>{q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}</Screen>;
  if (q.data && !q.data.can.edit) return <Screen><T>This bill cannot be edited now. It is {q.data.stateLabel.toLowerCase()}.</T></Screen>;
  return <BillForm key={round} bill={q.data ?? undefined} note={note} onChanged={onRefused} />;
}
