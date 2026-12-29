/**
 * Correct how a PAID payment was paid (PUT /payment-requests/:id/payment) — RV web's
 * EditPaidPayment, for accounts and the admin (the server's can.editPayment): paid by,
 * reference / UTR, date and time, screenshots, with a reason. The amount and who was
 * paid never change here; only a foreign bill's rupees debited may be put right.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { errorMessage, payDeskApi, type PayDetail } from '../../src/api';
import { amountText, billAmount, fileLabel } from '../../src/api/payDesk';
import { MAX_ATTACHMENTS } from '../../src/lib/attachments';
import { rupees } from '../../src/lib/format';
import { isoOfWhen, whenOf, type When } from '../../src/lib/marketingForms';
import { changedMeanwhile } from '../../src/lib/moneySend';
import { paidDraft, paidFields, paidForeign, paidMethods, paidProblem, type PaidDraft } from '../../src/lib/payEdit';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { useFreshRecord } from '../../src/payments/useFreshRecord';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../src/payments/usePaymentSaved';
import { useSlipReader } from '../../src/payments/useSlipReader';
import { Choice } from '../../src/returns/ReturnForms';
import { colors, spacing } from '../../src/theme';
import { Button, ErrorState, Field, Screen, T } from '../../src/ui';
import { AttachmentStrip } from '../../src/ui/Attachments';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { WhenField } from '../../src/ui/WhenField';

function CorrectForm({ r, note, onChanged }: { r: PayDetail; note: string; onChanged: (e: unknown) => unknown }) {
  const [d, setD] = useState<PaidDraft>(() => paidDraft(r));
  const [when, setWhen] = useState<When>(() => whenOf(d.transactionAt));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const saved = usePaymentSaved();
  const set = (over: Partial<PaidDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const setAt = (w: When) => { setWhen(w); set({ transactionAt: isoOfWhen(w, r.payment?.transactionAt || r.payment?.paidAt) || '' }); };
  const slip = useSlipReader({
    files: d.add, excludeId: r.id,
    // Correcting the record is why it was added, so what it says replaces the boxes, to be checked before saving.
    onRead: (f) => {
      if (f.reference) set({ reference: f.reference });
      if (f.transactionAt && Date.parse(f.transactionAt) <= Date.now()) setAt(whenOf(f.transactionAt));
    },
  });
  const send = useMoneySend({
    send: (v: PaidDraft, id) => payDeskApi.editPaid(r.id, paidFields(r, v, slip.token, id), v.add),
    onSaved: async (next) => {
      await saved(next);
      showToast({ text: `Saved. The change and your reason are in the history of ${next.number}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
    onRefused: (e) => { setAsking(false); return changedMeanwhile(e) ? onChanged(e) : undefined; },
  });
  const proofs = r.files.filter((f) => f.kind === 'proof');
  const how = paidMethods(r).find((m) => m.value === d.method)?.label ?? d.method;
  return (
    <Screen>
      <Stack.Screen options={{ title: `Correct ${r.number}` }} />
      {note ? <T kind="small" style={{ color: colors.warn }}>{note} This is how it reads now.</T> : null}
      <Section title="Paid">
        <T kind="h2">{amountText(r)} to {r.payee?.name || 'payee not named'}</T>
        <T kind="small">{paidForeign(r) ? `Correct how this was paid, or a typo in the rupees the bank debited for ${billAmount(r)}. Who was paid cannot change.` : 'The amount and who was paid stay as they are: the money has already gone.'}</T>
      </Section>
      <Section title="How it was paid">
        <Choice value={d.method} onChange={(method) => set({ method })} options={paidMethods(r)} />
        <Field label="Reference / UTR (optional)" value={d.reference} onChangeText={(reference) => set({ reference })} autoCapitalize="characters" autoCorrect={false} maxLength={120} />
        {paidForeign(r) ? <Field label={`Rupees debited (₹), was ${rupees(r.amount)}`} value={d.rupees} onChangeText={(v) => set({ rupees: v })} keyboardType="decimal-pad" /> : null}
        {r.paidFrom ? <Field label={`Paid from: ${billAmount(r)} sent, no rupees debited`} value={d.accountLabel} onChangeText={(accountLabel) => set({ accountLabel })} maxLength={80} /> : null}
        <WhenField label="When the money was sent" value={when} onChange={setAt} />
      </Section>
      <Section title="Payment screenshots">
        {proofs.map((f) => {
          const gone = d.removed.includes(f.id);
          return (
            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1, textDecorationLine: gone ? 'line-through' : 'none' }}>{fileLabel(proofs, f)}{f.name ? `: ${f.name}` : ''}</T>
              <Button label={gone ? 'Keep' : 'Remove'} variant="ghost" onPress={() => set({ removed: gone ? d.removed.filter((x) => x !== f.id) : [...d.removed, f.id] })} />
            </View>
          );
        })}
        <AttachmentStrip label="Add screenshots" files={d.add} onChange={(add) => set({ add })} max={MAX_ATTACHMENTS} />
        {slip.state === 'reading' ? <T kind="small">Reading the screenshot…</T> : null}
        {d.add.length && slip.amount != null ? <T kind="small">Screenshot shows {rupees(slip.amount)}.</T> : null}
        {d.add.length && slip.message ? <T kind="small">{slip.message}</T> : null}
        {d.add.length ? slip.warnings.map((w) => <T key={w.code} kind="small" style={{ color: colors.warn }}>{w.message}</T>) : null}
      </Section>
      <Field label="Why the change (kept in the history; whoever raised it is told)" value={d.reason} onChangeText={(reason) => set({ reason })} multiline maxLength={500} />
      {problem || send.error ? <T kind="small" style={{ color: colors.bad }}>{problem || send.error}</T> : null}
      {asking ? (
        <ConfirmMoney question={`Save ${r.number}, ${amountText(r)} to ${r.payee?.name || 'the payee'}, as paid by ${how}${d.reference.trim() ? `, ref ${d.reference.trim()}` : ', no reference'}?`}
          notes={['This moves no money. If it was paid in one transfer with others, they are corrected together.']} yes="Yes, save" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : <Button label="Save changes" variant="primary" disabled={send.busy} onPress={() => { const p = paidProblem(r, d, slip.state); setProblem(p); if (!p) setAsking(true); }} />}
    </Screen>
  );
}

export default function CorrectPayment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { q, round, note, onRefused } = useFreshRecord(['payment', id], () => payDeskApi.get(id));
  const title = <Stack.Screen options={{ title: 'Correct a payment record' }} />;
  if (!q.data) return <Screen>{title}{q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}</Screen>;
  if (!q.data.can?.editPayment) return <Screen>{title}<T>Only a paid payment’s record can be corrected here, by accounts or the admin.</T></Screen>;
  return <CorrectForm key={round} r={q.data} note={note} onChanged={onRefused} />;
}
