/** Add a subscription or bill, or edit one (`id`): RV web's SubscriptionForm. An edit sends only what changed, with the version on screen. */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, duesApi, errorMessage, type Due, type DueOptions, type Frame } from '../../../src/api';
import { dueBill, dueDraft, dueFields, dueNeedsCheck, dueProblem, moneyIn, type DueDraft } from '../../../src/api/dues';
import { MAX_ATTACHMENTS } from '../../../src/lib/attachments';
import { changedMeanwhile } from '../../../src/lib/moneySend';
import { cleanMoneyText } from '../../../src/lib/payEdit';
import { ConfirmMoney } from '../../../src/payments/ConfirmMoney';
import { Problem, Tick, Warn } from '../../../src/payments/parts';
import { useFreshRecord } from '../../../src/payments/useFreshRecord';
import { useMoneySend } from '../../../src/payments/useMoneySend';
import { Choice } from '../../../src/returns/ReturnForms';
import { spacing } from '../../../src/theme';
import { Button, ErrorState, Field, Screen, T } from '../../../src/ui';
import { AttachmentStrip } from '../../../src/ui/Attachments';
import { DateField } from '../../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { SUBSCRIPTIONS_KEY } from '../../../src/work/keys';

function DueForm({ item, o, note, onChanged }: { item?: Due; o: DueOptions; note: string; onChanged: (e: unknown) => unknown }) {
  const qc = useQueryClient();
  const [d, setD] = useState<DueDraft>(() => dueDraft(item));
  const [removed, setRemoved] = useState<string[]>([]);
  const [files, setFiles] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  // The server cannot match a repeated "add" to the first one, so after a lost answer the person checks the list.
  const [unsure, setUnsure] = useState(false);
  const set = (over: Partial<DueDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const send = useMoneySend({
    send: (v: DueDraft) => duesApi.save(item?.id ?? null, dueFields(v, item, removed), files),
    onSaved: async (s) => {
      await qc.invalidateQueries({ queryKey: SUBSCRIPTIONS_KEY });
      showToast({ text: item ? `${s.name} saved.` : `${s.name} (${s.number}) added. Accounts will check it.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
    onRefused: (e) => {
      setAsking(false);
      if (!item && e instanceof ApiError && (e.offline || e.status >= 500)) { setUnsure(true); void qc.invalidateQueries({ queryKey: SUBSCRIPTIONS_KEY }); }
      return changedMeanwhile(e) ? onChanged(e) : undefined;
    },
  });
  const amount = Number(cleanMoneyText(d.amount));
  const rate = o.currencies.find((c) => c.code === d.currency)?.approxInrPerUnit;
  return (
    <Screen>
      <Stack.Screen options={{ title: item ? `Edit ${item.number}` : 'Add a subscription or bill' }} />
      {note && item ? <Warn>{`${note} It is now ${dueBill(item)}, due ${item.dueDate}. Make your change again.`}</Warn> : null}
      <T kind="small">Never type a full card number, CVV or password here. The card is its last 4 digits only.</T>
      <Section title="What it is">
        <Field label="Name, e.g. Railway" value={d.name} onChangeText={(name) => set({ name })} maxLength={80} />
        {o.teams.length ? <><T kind="small">Team</T><Choice value={d.team || o.team || ''} onChange={(team) => set({ team })} options={o.teams} /></> : null}
        <Field label="What it is for" value={d.purpose} onChangeText={(purpose) => set({ purpose })} maxLength={300} />
        <Choice value={d.kind} onChange={(kind) => set({ kind, ...(kind === 'one_time' ? { variableAmount: false } : {}) })} options={o.kinds} />
        <DateField label={d.kind === 'one_time' ? 'Due date' : 'Next due date'} value={d.dueDate} onChange={(dueDate) => set({ dueDate })} />
      </Section>
      <Section title="Amount">
        {d.kind !== 'one_time' ? <Tick on={d.variableAmount} onChange={(variableAmount) => set({ variableAmount })} label="Amount varies (usage-based)" hint="Put a rough estimate here. Enter the real bill, with its invoice, each time it is due." /> : null}
        <Field label={d.variableAmount ? 'Estimated amount' : 'Amount on the bill'} value={d.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" />
        <Choice value={d.currency} onChange={(currency) => set({ currency })} options={o.currencies.map((c) => ({ value: c.code, label: c.code }))} />
        {d.currency !== 'INR' && rate && amount > 0 ? <T kind="caption">About {moneyIn('INR', Math.round((amount * rate) / 10) * 10)}, a rough guide only. What you pay is what the bank debits.</T> : null}
      </Section>
      <Section title="How it is paid">
        <Choice value={d.method} onChange={(method) => set({ method })} options={o.methods} />
        {d.method === 'card' ? <Field label="Card: last 4 digits only" value={d.cardLast4} onChangeText={(v) => set({ cardLast4: v.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" autoComplete="off" maxLength={4} /> : null}
        <Tick on={d.autoDebit} onChange={(autoDebit) => set({ autoDebit })} label="Auto-debit (charged automatically)" />
        <Field label="Billing page link (optional)" value={d.billingUrl} onChangeText={(billingUrl) => set({ billingUrl })} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={500} />
        <Field label="Notes (optional)" value={d.notes} onChangeText={(notes) => set({ notes })} multiline maxLength={1000} />
      </Section>
      <Section title="Invoice (optional)">
        {(item?.files ?? []).map((f) => {
          const gone = removed.includes(f.id);
          return (
            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1, textDecorationLine: gone ? 'line-through' : 'none' }}>{f.name || 'Invoice'}</T>
              <Button label={gone ? 'Keep' : 'Remove'} variant="ghost" onPress={() => { setAsking(false); setRemoved(gone ? removed.filter((x) => x !== f.id) : [...removed, f.id]); }} />
            </View>
          );
        })}
        <AttachmentStrip label="Attach the invoice" files={files} onChange={(f) => { setAsking(false); setFiles(f); }} max={MAX_ATTACHMENTS} />
      </Section>
      {item && dueNeedsCheck(item, d) ? <Warn>This item is verified. Changing the amount, currency, due date, type or how it is paid sends it back to accounts to check again.</Warn> : null}
      {item?.status === 'rejected' ? <Warn>Saving sends it back to accounts to check again.</Warn> : null}
      <Problem text={problem || send.error} />
      {unsure ? <Warn>It may have been added already. Go back and look for it in the list before you send it again.</Warn> : null}
      {asking ? (
        <ConfirmMoney question={`${item ? 'Save' : 'Add'} ${d.name.trim()}: ${d.variableAmount ? 'about ' : ''}${moneyIn(d.currency, amount)}, due ${d.dueDate}?`} notes={['This moves no money.']} yes={item ? 'Yes, save' : 'Yes, add'} busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : <Button label={item ? 'Save changes' : 'Add'} variant="primary" disabled={send.busy} onPress={() => { const p = dueProblem(d, item, o); setProblem(p); if (!p) setAsking(true); }} />}
    </Screen>
  );
}

export default function SubscriptionFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { q, round, note, onRefused } = useFreshRecord<Due | null>(['due', id ?? 'new'], () => (id ? duesApi.get(id) : Promise.resolve(null)));
  const o = useQuery({ queryKey: [...SUBSCRIPTIONS_KEY, 'options'], queryFn: () => duesApi.options(), staleTime: 5 * 60_000 });
  const error = (q.data === undefined && q.error) || (!o.data && o.error);
  if (error) return <Screen><ErrorState message={errorMessage(error)} onRetry={() => { void q.refetch(); void o.refetch(); }} /></Screen>;
  if (q.data === undefined || !o.data) return <Screen><DetailSkeleton /></Screen>;
  if (q.data && !q.data.can.edit) return <Screen><T>This item cannot be edited now.</T></Screen>;
  return <DueForm key={round} item={q.data ?? undefined} o={o.data} note={note} onChanged={onRefused} />;
}
