/**
 * Correct a payment request before it is paid (PUT /payment-requests/:id) — RV web's
 * EditPaymentRequest: amount, what for, details, who is paid, bills and QR, with a reason
 * accounts sees. Rules and fields: src/lib/payEdit.ts. The server works the amount out
 * again, and refuses if the request changed since this screen read it: the form then
 * starts again from the new figures.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ApiError, errorMessage, payDeskApi, teamsApi, type ExpenseOptions, type PayDetail } from '../../src/api';
import { amountText, fileLabel } from '../../src/api/payDesk';
import { MAX_ATTACHMENTS } from '../../src/lib/attachments';
import { fuelPreview, kmText } from '../../src/lib/claims';
import { figures } from '../../src/lib/customPayment';
import { istDate } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { changedMeanwhile } from '../../src/lib/moneySend';
import { currencyLocked, editDraft, editFields, editMode, editNeedsDetails, editProblem, editQuestion, type EditDraft } from '../../src/lib/payEdit';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { CustomFields } from '../../src/payments/CustomFields';
import { PayeeFields } from '../../src/payments/PayeeFields';
import { PickedSupplierRow, SupplierPick } from '../../src/payments/SupplierPick';
import { useFreshRecord } from '../../src/payments/useFreshRecord';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../src/payments/usePaymentSaved';
import { Choice } from '../../src/returns/ReturnForms';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { AttachmentStrip } from '../../src/ui/Attachments';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';

function EditForm({ r, o, note, onChanged }: { r: PayDetail; o: ExpenseOptions; note: string; onChanged: (e: unknown) => unknown }) {
  const today = istDate();
  const [d, setD] = useState<EditDraft>(() => editDraft(r, today));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const [margin, setMargin] = useState('');
  const saved = usePaymentSaved();
  const set = (over: Partial<EditDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const send = useMoneySend({
    send: (v: EditDraft, id) => payDeskApi.edit(r.id, editFields(r, v, o, id, !!margin), { bills: v.bills, qr: v.qr }),
    onSaved: async (next) => {
      await saved(next);
      showToast({ text: `${next.number} saved: ${amountText(next)} to ${next.payee?.name || 'nobody named yet'}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
    onRefused: (e) => {
      setAsking(false);
      if (e instanceof ApiError && e.code === 'MARGIN_BELOW') setMargin(errorMessage(e));
      else if (changedMeanwhile(e)) return onChanged(e);
      return undefined;
    },
  });
  const mode = editMode(r, d, o);
  const expense = r.kind === 'expense';
  const categories = [
    ...(o.categories.some((c) => c.value === r.category) || !r.category ? [] : [{ value: r.category, label: `${r.categoryLabel || r.category} (old option)` }]), ...o.categories,
  ];
  const codes = o.currencies ?? [];
  const currencies = [...(codes.some((c) => c.code === (r.currency || 'INR')) ? [] : [{ code: r.currency || 'INR', label: '' }]), ...codes];
  const attached = r.files.filter((f) => f.kind !== 'proof');
  const rate = r.reimbursement?.type === 'fuel' && r.reimbursement.ratePerKm ? r.reimbursement.ratePerKm : o.reimbursement?.fuelRatePerKm ?? 0;
  const km = Number(d.claim.km);
  const setClaim = (over: Partial<EditDraft['claim']>) => set({ claim: { ...d.claim, ...over } });

  return (
    <Screen>
      <Stack.Screen options={{ title: `Edit ${r.number}` }} />
      {note ? <Card style={{ gap: 4, borderColor: colors.warn }}><T kind="small" style={{ color: colors.warn }}>{note}</T><T kind="bodyBold">It is now {amountText(r)} to {r.payee?.name || 'nobody named yet'}. Check it, then make your change again.</T></Card> : null}
      {r.status !== 'submitted' ? <T kind="small" style={{ color: colors.warn }}>{r.statusLabel}. Saving can send it back to accounts to approve again.</T> : null}

      <Section title="Amount">
        {expense && categories.length ? (
          <>
            <T kind="small">What for</T>
            <Choice value={d.category} onChange={(category) => set({ category, ...(category === 'reimbursement' || category === 'custom' ? { currency: 'INR' } : {}) })} options={categories} />
          </>
        ) : null}
        {!currencyLocked(r) && currencies.length > 1 && (mode === 'rupees' || mode === 'foreign') ? (
          <>
            <T kind="small">Currency</T>
            <Choice value={d.currency} onChange={(currency) => set({ currency })} options={currencies.map((c) => ({ value: c.code, label: c.code }))} />
          </>
        ) : null}
        {mode === 'rupees' ? <Field label={r.credit ? 'Bill amount (₹)' : 'Amount (₹)'} value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" /> : null}
        {mode === 'foreign' ? (
          <>
            <Field label={`Bill amount (${d.currency})`} value={d.foreignAmount} onChangeText={(foreignAmount) => set({ foreignAmount })} keyboardType="decimal-pad" />
            <T kind="caption">The rupee amount is what the bank debits. The admin records it when paying.</T>
          </>
        ) : null}
        {r.credit ? <T kind="small">Supplier credit comes off this bill. The server works out what is left to transfer.</T> : null}
        {mode === 'claim' ? (
          <>
            <Choice value={d.claim.type} onChange={(type) => setClaim({ type })} options={o.reimbursement!.types} />
            <DateField label="Date of the expense" value={d.claim.on} onChange={(on) => setClaim({ on })} max={today} />
            {d.claim.type === 'fuel' ? (
              <>
                <Field label="Kilometres driven" value={d.claim.km} onChangeText={(v) => setClaim({ km: v })} keyboardType="decimal-pad" />
                {km > 0 ? <T kind="small">{kmText(km)} km × {rupees(rate)} = about {rupees(fuelPreview(km, rate))}. The server works out the amount.</T> : null}
              </>
            ) : <Field label="Amount (₹)" value={d.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" />}
            <Field label="From (optional)" value={d.claim.from} onChangeText={(from) => setClaim({ from })} maxLength={120} />
            <Field label="To (optional)" value={d.claim.to} onChangeText={(to) => setClaim({ to })} maxLength={120} />
          </>
        ) : null}
      </Section>
      {mode === 'custom' ? (
        <CustomFields draft={d.custom} custom={o.custom!} figs={figures(d.custom, { maxRoundOffPaise: Math.round((o.custom!.maxRoundOff ?? 0.99) * 100) })}
          onChange={(next) => { setAsking(false); setD((cur) => ({ ...cur, custom: typeof next === 'function' ? next(cur.custom) : next })); }} />
      ) : null}

      <Section title={expense ? 'Pay to' : 'Supplier'}>
        {d.supplier ? <PickedSupplierRow s={d.supplier} onChange={() => set({ supplier: null })} disabled={send.busy} /> : (
          <>
            {expense ? <Field label="Name" value={d.payee.name} onChangeText={(name) => set({ payee: { ...d.payee, name } })} maxLength={120} />
              : <SupplierPick label="Name (pick a saved supplier, or keep the typed one)" name={d.payee.name} onName={(name) => set({ payee: { ...d.payee, name } })} onPick={(supplier) => set({ supplier })} />}
            <PayeeFields value={d.payee} onChange={(payee) => set({ payee })} optional={expense} />
          </>
        )}
      </Section>

      <Section title="Details and papers">
        <Field label={editNeedsDetails(r, d, o) ? 'Details (required)' : 'Details'} value={d.description} onChangeText={(description) => set({ description })} multiline maxLength={2000} />
        {attached.map((f) => {
          const gone = d.removed.includes(f.id);
          return (
            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <T kind="small" style={{ flex: 1, textDecorationLine: gone ? 'line-through' : 'none' }}>{fileLabel(attached, f)}{f.name ? `: ${f.name}` : ''}</T>
              <Button label={gone ? 'Keep' : 'Remove'} variant="ghost" onPress={() => set({ removed: gone ? d.removed.filter((x) => x !== f.id) : [...d.removed, f.id] })} />
            </View>
          );
        })}
        <AttachmentStrip label="Add bills or invoices" files={d.bills} onChange={(bills) => set({ bills })} max={MAX_ATTACHMENTS} />
        <AttachmentStrip label="Add their payment QR" files={d.qr} onChange={(qr) => set({ qr })} max={1} pdf={false} />
      </Section>

      {margin ? (
        <Section title="Below our minimum margin">
          <T kind="small" style={{ color: colors.warn }}>{margin}</T>
          <Field label="Why should we buy at this price? (accounts sees this)" value={d.marginReason} onChangeText={(marginReason) => set({ marginReason })} multiline maxLength={500} />
        </Section>
      ) : null}
      <Field label="Why are you changing it? (accounts sees this)" value={d.reason} onChangeText={(reason) => set({ reason })} multiline maxLength={1000} placeholder="Wrong amount: the bill says ₹1,800" />
      {problem || (send.error && !margin) ? <T kind="small" style={{ color: colors.bad }}>{problem || send.error}</T> : null}
      {asking ? (
        <ConfirmMoney question={editQuestion(r, d, o)} notes={['This moves no money. It changes the request.']} yes="Yes, save" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : (
        <Button label={r.status === 'submitted' ? 'Save changes' : 'Save and send to accounts'} variant="primary" disabled={send.busy} onPress={() => {
          const p = editProblem(r, d, o, today) || (margin && d.marginReason.trim().length < 3 ? 'Say why the margin is lower. Accounts will see it.' : '');
          setProblem(p);
          if (!p) setAsking(true);
        }} />
      )}
    </Screen>
  );
}

export default function EditPayment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // Read fresh each time it opens, and never kept: it carries bank details.
  const { q, round, note, onRefused } = useFreshRecord(['payment', id], () => payDeskApi.get(id));
  const team = q.data?.team;
  const options = useQuery({ queryKey: ['expense-options', team ?? 'own', 'edit'], queryFn: () => teamsApi.expenseOptions(team), enabled: !!q.data, staleTime: 10 * 60_000 });
  const title = <Stack.Screen options={{ title: 'Edit payment' }} />;
  const error = (!q.data && q.error) || (!options.data && options.error);
  if (error) return <Screen>{title}<ErrorState message={errorMessage(error)} onRetry={() => { void q.refetch(); void options.refetch(); }} /></Screen>;
  if (!q.data || !options.data) return <Screen>{title}<DetailSkeleton /></Screen>;
  if (!q.data.can?.edit) return <Screen>{title}<T>{note || 'This payment can no longer be edited here.'} It is now: {q.data.statusLabel}, {amountText(q.data)}.</T></Screen>;
  return <EditForm key={round} r={q.data} o={options.data} note={note} onChanged={onRefused} />;
}
