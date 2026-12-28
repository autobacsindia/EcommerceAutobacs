/**
 * Record a courier expense, or fill in / correct one (?id=) — RV web's CourierExpenseForm:
 *   POST /courier-partners/expenses · PUT /courier-partners/expenses/:id
 * Fill what is known; the rules and wording are in src/lib/courierExpense.ts. This moves no
 * money: "Already paid" records what the team paid, "Not paid yet" goes to accounts, then the admin.
 */
import { useRef, useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clientId as newKey, errorMessage, opsApi, payDeskApi, type Frame, type PayDetail } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { MAX_ATTACHMENTS, MAX_ATTACHMENTS_TOTAL_BYTES } from '../../src/lib/attachments';
import {
  COURIER_PAID_METHODS, courierDraft, courierExpenseFields, courierExpenseProblem, courierMissing, courierSavedText, needsReason,
} from '../../src/lib/courierExpense';
import { istDate } from '../../src/lib/dates';
import { CourierPick, OrderPick } from '../../src/payments/CourierPick';
import { Choice } from '../../src/returns/ReturnForms';
import { colors } from '../../src/theme';
import { Button, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { COURIERS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { PAYMENT_KEY } from '../payments/[id]';

const TEAMS = [{ value: 'operations', label: 'Operations' }, { value: 'procurement', label: 'Procurement' }] as const;
const sizeOf = (files: Frame[]) => files.reduce((n, f) => n + (f.size ?? 0), 0);

function ExpenseForm({ existing }: { existing: PayDetail | null }) {
  const qc = useQueryClient();
  const admin = useMe().role === 'admin';
  const [d, setD] = useState(() => courierDraft(existing));
  const set = (over: Partial<typeof d>) => { setD((cur) => ({ ...cur, ...over })); setProblem(''); };
  const [team, setTeam] = useState<(typeof TEAMS)[number]['value']>('operations');
  const [bills, setBills] = useState<Frame[]>([]);
  const [proofs, setProofs] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');
  const key = useRef(newKey());
  const missing = courierMissing(d);
  const withAccounts = needsReason(existing);
  const shots = d.paid ? proofs : [];

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => opsApi.saveCourierExpense(
      courierExpenseFields(d, key.current, { existing, team: admin ? team : undefined }), { bills, proofs: shots }, existing?.id,
    ),
    onSuccess: async (r) => {
      await Promise.all([PAYMENT_KEY, COURIERS_KEY, MY_PAYMENTS_KEY, HOME_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));
      showToast({ text: courierSavedText(r), icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
  });
  const submit = () => {
    const p = courierExpenseProblem(d, { bills: bills.length, proofs: shots.length }, existing);
    setProblem(p);
    if (!p) send.mutate();
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: existing ? `${withAccounts ? 'Edit' : 'Fill in'} ${existing.number}` : 'Courier expense' }} />
      <T kind="small">Fill what you know. Nothing here is a must.</T>
      {admin && !existing ? (
        <Section title="Which team is it for?"><Segmented value={team} onChange={setTeam} options={[...TEAMS]} /></Section>
      ) : null}
      <Section title="Courier partner"><CourierPick picked={d.partner} onPick={(partner) => set({ partner })} /></Section>
      <Section title="Amount and order">
        <Field label="Amount (₹)" value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" placeholder="850" />
        <T kind="label">Order</T>
        <OrderPick picked={d.order} onPick={(order) => set({ order })} />
      </Section>
      {/* Once with accounts it stays "already paid": money still owed is a new record (the server says the same). */}
      {withAccounts ? null : (
        <Section title="Is it paid?">
          <Segmented value={d.paid ? 'paid' : 'owed'} onChange={(v) => set({ paid: v === 'paid' })}
            options={[{ value: 'paid', label: 'Already paid' }, { value: 'owed', label: 'Not paid yet' }]} />
          <T kind="small">{d.paid ? 'Accounts checks it. Nobody pays it again.' : 'Accounts approves, then the admin pays it.'}</T>
        </Section>
      )}
      {d.paid ? (
        <Section title="How it was paid">
          <DateField label="Payment date" value={d.paidOn} onChange={(paidOn) => set({ paidOn })} max={istDate()} />
          {d.paidOn ? <Button label="Clear the date" variant="ghost" onPress={() => set({ paidOn: '' })} /> : null}
          <T kind="label">Payment method</T>
          <Choice value={d.method} options={[{ value: '', label: 'Not known' }, ...COURIER_PAID_METHODS]} onChange={(method) => set({ method })} />
          <Field label="Transaction reference (UTR / UPI)" value={d.reference} onChangeText={(reference) => set({ reference })} maxLength={120} autoCapitalize="characters" autoCorrect={false} />
        </Section>
      ) : null}
      <Section title="Remarks">
        <Field label="Description or remarks" value={d.remarks} onChangeText={(remarks) => set({ remarks })} multiline maxLength={2000} placeholder="Two parcels to Kochi, docket D-2231" />
      </Section>
      <Section title="The courier's bill">
        <AttachedFiles files={bills} onChange={setBills} />
        <AttachButtons files={bills} onChange={setBills} max={MAX_ATTACHMENTS} maxTotalBytes={MAX_ATTACHMENTS_TOTAL_BYTES - sizeOf(shots)} />
      </Section>
      {d.paid ? (
        <Section title="Payment screenshot">
          <AttachedFiles files={proofs} onChange={setProofs} />
          <AttachButtons files={proofs} onChange={setProofs} max={MAX_ATTACHMENTS} maxTotalBytes={MAX_ATTACHMENTS_TOTAL_BYTES - sizeOf(bills)} />
        </Section>
      ) : null}
      {withAccounts ? <Field label="Why are you changing it?" value={d.reason} onChangeText={(reason) => set({ reason })} maxLength={1000} /> : null}
      {missing && !withAccounts ? (
        <T kind="small" style={{ color: colors.warn }}>
          Without the {missing} it is saved as “Details missing”. It is not sent to accounts or added to any total until that is filled in.
        </T>
      ) : null}
      {problem || send.error ? <T kind="small" style={{ color: colors.bad }}>{problem || errorMessage(send.error)}</T> : null}
      <Button label={withAccounts ? 'Save changes' : missing ? 'Save for now' : 'Save and send to accounts'} variant="primary" loading={send.isPending} onPress={submit} />
      <Button label="Cancel" variant="ghost" disabled={send.isPending} onPress={() => router.back()} />
    </Screen>
  );
}

export default function CourierExpenseScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const access = useAccess();
  // Read fresh each time it opens: a save on an old copy is refused by the server (rev).
  const query = useQuery({ queryKey: ['courier-expense-form', id], queryFn: () => payDeskApi.get(id!), enabled: !!id, gcTime: 0, refetchOnWindowFocus: false });
  const title = <Stack.Screen options={{ title: 'Courier expense' }} />;
  if (!id) return access.courierAdd ? <ExpenseForm existing={null} /> : <Screen>{title}<T>Courier expenses are recorded by procurement and operations.</T></Screen>;
  if (query.isPending) return <Screen>{title}<DetailSkeleton /></Screen>;
  if (!query.data) return <Screen>{title}<ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} /></Screen>;
  if (!query.data.can?.editCourierExpense) return <Screen>{title}<T>This courier expense cannot be changed here any more.</T></Screen>;
  return <ExpenseForm existing={query.data} />;
}
