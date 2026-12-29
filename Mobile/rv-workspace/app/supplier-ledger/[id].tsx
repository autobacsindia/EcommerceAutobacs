/** One supplier's credit (RV web SupplierCreditPanel): what they owe us, every entry, Add a credit entry (procurement; waits for accounts) and Write off (admin). */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { errorMessage, supplierLedgerApi, type LedgerBalance } from '../../src/api';
import { ENTRY_TYPES, entryFields, entryProblem, MAX_CREDIT_PRODUCTS, type CreditProduct, type EntryDraft } from '../../src/api/supplierLedger';
import { MAX_ATTACHMENTS } from '../../src/lib/attachments';
import { istDate } from '../../src/lib/dates';
import { cleanMoneyText, isMoney } from '../../src/lib/payEdit';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { OrderPick } from '../../src/payments/CourierPick';
import { LedgerEntryCard } from '../../src/payments/LedgerEntryCard';
import { Problem } from '../../src/payments/parts';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../src/payments/usePaymentSaved';
import { Choice } from '../../src/returns/ReturnForms';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { AttachmentStrip } from '../../src/ui/Attachments';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Empty, Section } from '../../src/ui/kit';
import { FilterChip } from '../../src/ui/premium';
import { showToast } from '../../src/ui/toast';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { SUPPLIER_CREDIT_KEY } from '../../src/work/keys';

type FormProps = { id: string; name: string; balances: LedgerBalance[]; onDone: () => void };
const said = (text: string) => showToast({ text, icon: 'checkmark-circle-outline', tone: 'ok' });

function ProductPick({ picked, onChange }: { picked: CreditProduct[]; onChange: (p: CreditProduct[]) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const full = picked.length >= MAX_CREDIT_PRODUCTS;
  const found = useQuery({ queryKey: [...SUPPLIER_CREDIT_KEY, 'products', q], queryFn: () => supplierLedgerApi.products(q), enabled: q.length >= 2 && !full, staleTime: 30_000 });
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{picked.map((p) => <FilterChip key={p.id} label={p.name} icon="close-outline" on onPress={() => onChange(picked.filter((x) => x.id !== p.id))} />)}</View>
      {full ? <T kind="caption">{MAX_CREDIT_PRODUCTS} products is the most one entry can name.</T> : <Field label="Products (optional): name or SKU" value={text} onChangeText={setText} autoCorrect={false} />}
      {found.error ? <Problem text={errorMessage(found.error)} /> : null}
      {q.length >= 2 && !full ? (found.data ?? []).filter((p) => !picked.some((x) => x.id === p.id)).slice(0, 8).map((p) => (
        <Button key={p.id} label={`${p.name}${p.sku ? ` (${p.sku})` : ''}`} variant="ghost" onPress={() => { onChange([...picked, p]); setText(''); }} />
      )) : null}
    </View>
  );
}

function AddEntry({ id, name, balances, onDone }: FormProps) {
  const refresh = usePaymentSaved();
  const [d, setD] = useState<EntryDraft>(() => ({ type: 'credit_given', currency: balances[0]?.currency || 'INR', amount: '', date: istDate(), reason: '', reference: '', paymentNumber: '', order: null, products: [], proof: [] }));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const set = (over: Partial<EntryDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const send = useMoneySend({
    send: (v: EntryDraft, key) => supplierLedgerApi.add(id, entryFields(v, key), v.proof),
    onSaved: async (e) => { await refresh(); said(`${e.kindLabel} ${e.amountText} sent to accounts. It counts once approved.`); onDone(); },
    // Refused: the balances above are read again.
    onRefused: () => { setAsking(false); return refresh(); },
  });
  const type = ENTRY_TYPES.find((t) => t.value === d.type)!;
  const owed = balances.find((b) => b.currency === d.currency);
  return (
    <Section title="Add a credit entry">
      <Choice value={d.type} onChange={(v) => set({ type: v })} options={ENTRY_TYPES} />
      <T kind="caption">{type.hint}</T>
      <Field label="Currency" value={d.currency} onChangeText={(v) => set({ currency: v.toUpperCase() })} autoCapitalize="characters" autoCorrect={false} maxLength={3} />
      <Field label="Amount" value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />
      <T kind="caption">Owes us {owed ? owed.owedText : 'nothing'} now</T>
      <DateField label="Date" value={d.date} onChange={(date) => set({ date })} max={istDate()} />
      <Field label="Reason, e.g. credit note CN-112 for the returned bumper" value={d.reason} onChangeText={(reason) => set({ reason })} multiline maxLength={1000} />
      <Field label="Reference (optional): UTR or credit note number" value={d.reference} onChangeText={(reference) => set({ reference })} autoCorrect={false} maxLength={120} />
      <Field label="Supplier payment (optional), e.g. PR-0088" value={d.paymentNumber} onChangeText={(paymentNumber) => set({ paymentNumber })} autoCapitalize="characters" autoCorrect={false} maxLength={40} />
      <T kind="small">Order (optional)</T>
      <OrderPick picked={d.order} onPick={(order) => set({ order })} />
      <ProductPick picked={d.products} onChange={(products) => set({ products })} />
      <AttachmentStrip label="Proof (optional)" files={d.proof} onChange={(proof) => set({ proof })} max={MAX_ATTACHMENTS} />
      <Problem text={problem || send.error} />
      {asking ? <ConfirmMoney question={`Send ${type.label.toLowerCase()}, ${d.currency} ${Number(cleanMoneyText(d.amount)).toLocaleString('en-IN')}, for ${name} to accounts?`} yes="Yes, send" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
        : <><Button label="Send to accounts" variant="primary" disabled={send.busy} onPress={() => { const p = entryProblem(d); setProblem(p); if (!p) setAsking(true); }} /><Button label="Back" variant="ghost" disabled={send.busy} onPress={onDone} /></>}
    </Section>
  );
}

function WriteOff({ id, name, balances, onDone }: FormProps) {
  const refresh = usePaymentSaved();
  const [currency, setCurrency] = useState(balances[0].currency);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const owed = balances.find((b) => b.currency === currency);
  const send = useMoneySend({
    send: (_: void, formKey) => supplierLedgerApi.writeOff(id, { currency, amount: Number(cleanMoneyText(amount)), note: note.trim(), formKey }),
    onSaved: async (e) => { await refresh(); said(`${e.amountText} written off.`); onDone(); },
    onRefused: () => { setAsking(false); return refresh(); },
  });
  return (
    <Section title="Write off what they owe">
      {balances.length > 1 ? <Choice value={currency} onChange={(c) => { setAsking(false); setCurrency(c); }} options={balances.map((b) => ({ value: b.currency, label: b.currency }))} /> : null}
      <Field label={`Amount (${currency}). Owes us ${owed?.owedText ?? 'nothing'}`} value={amount} onChangeText={(v) => { setAsking(false); setAmount(v); }} keyboardType="decimal-pad" />
      <Field label="Why it is written off" value={note} onChangeText={(v) => { setAsking(false); setNote(v); }} multiline maxLength={1000} />
      <Problem text={send.error} />
      {asking ? <ConfirmMoney question={`Write off ${currency} ${Number(cleanMoneyText(amount)).toLocaleString('en-IN')} that ${name} owes us?`} notes={['It takes effect at once.']} yes="Yes, write off" danger busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit()} />
        : <><Button label="Write off" variant="danger" disabled={!isMoney(amount) || !note.trim() || send.busy} onPress={() => setAsking(true)} /><Button label="Back" variant="ghost" disabled={send.busy} onPress={onDone} /></>}
    </Section>
  );
}

export default function SupplierLedger() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [form, setForm] = useState<null | 'add' | 'writeoff'>(null);
  const q = useInfiniteQuery({
    queryKey: [...SUPPLIER_CREDIT_KEY, 'supplier', id], queryFn: ({ pageParam }) => supplierLedgerApi.supplier(id, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextAfter,
  });
  const pull = usePullRefresh(q.refetch);
  const first = q.data?.pages[0];
  if (!first) return <Screen><Stack.Screen options={{ title: 'Supplier credit' }} />{q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}</Screen>;
  const balances = first.balances ?? [];
  const owing = balances.filter((b) => b.owed > 0);
  const entries = q.data!.pages.flatMap((p) => p.entries);
  const props = { id, name: first.supplier.name, balances: owing, onDone: () => setForm(null) };
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: first.supplier.name }} />
      <Card style={{ gap: 4 }}>
        {balances.length ? balances.map((b) => (
          <View key={b.currency} style={{ gap: 2 }}>
            <T kind="h2">Owes us {b.owedText}</T>
            {b.pending ? <T kind="small" style={{ color: colors.warn }}>{b.pending > 0 ? '+' : '−'}{b.pendingText} waiting for accounts</T> : null}
          </View>
        )) : <T kind="bodyBold">Owes us nothing</T>}
        <T kind="caption">Credit is used on this supplier’s next payment, in the same currency.</T>
      </Card>
      {form === 'add' ? <AddEntry {...props} /> : form === 'writeoff' && owing.length ? <WriteOff {...props} /> : (
        <View style={{ gap: spacing.sm }}>
          {first.can.propose ? <Button label="Add a credit entry" variant="primary" icon="add-circle-outline" onPress={() => setForm('add')} /> : null}
          {first.can.writeOff && owing.length ? <Button label="Write off" onPress={() => setForm('writeoff')} /> : null}
        </View>
      )}
      {entries.length ? entries.map((e) => <LedgerEntryCard key={e.id} e={e} />) : <Empty icon="swap-vertical-outline" title="No entries yet" />}
      {q.hasNextPage ? <Button label="Show older" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} /> : null}
    </Screen>
  );
}
