/** Add a payment already made outside the panel (POST /payment-requests/manual): accounts and the admin. Saved as paid, marked "Manually added" with their name. */
import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, payDeskApi, teamsApi } from '../../src/api';
import { MAX_ATTACHMENTS } from '../../src/lib/attachments';
import { rupees } from '../../src/lib/format';
import { COURIER_TEAMS, forCourier, MANUAL_METHODS, manualDraft, manualFields, manualPayee, manualProblem, NEEDS_REFERENCE, type ManualDraft } from '../../src/lib/manualPayment';
import { isoOfWhen, whenOf, type When } from '../../src/lib/marketingForms';
import { cleanMoneyText, isMoney } from '../../src/lib/payEdit';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { CourierPick, OrderPick } from '../../src/payments/CourierPick';
import { Problem, Warn } from '../../src/payments/parts';
import { PickedSupplierRow, SupplierPick } from '../../src/payments/SupplierPick';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../src/payments/usePaymentSaved';
import { useSlipReader } from '../../src/payments/useSlipReader';
import { Choice } from '../../src/returns/ReturnForms';
import { Button, Field, Screen, Segmented, T } from '../../src/ui';
import { AttachmentStrip } from '../../src/ui/Attachments';
import { Section } from '../../src/ui/kit';
import { TEAMS } from '../../src/ui/TeamPicker';
import { showToast } from '../../src/ui/toast';
import { WhenField } from '../../src/ui/WhenField';

export default function ManualPayment() {
  const [d, setD] = useState<ManualDraft>(() => manualDraft(new Date().toISOString()));
  const [when, setWhen] = useState<When>(() => whenOf(d.transactionAt));
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const saved = usePaymentSaved();
  const set = (over: Partial<ManualDraft>) => { setAsking(false); setProblem(''); setD((cur) => ({ ...cur, ...over })); };
  const setAt = (w: When) => { setWhen(w); set({ transactionAt: isoOfWhen(w) || '' }); };
  const options = useQuery({ queryKey: ['expense-options', d.team, 'manual'], queryFn: () => teamsApi.expenseOptions(d.team), staleTime: 10 * 60_000 });
  const amount = isMoney(d.amount) ? Number(cleanMoneyText(d.amount)) : 0;
  const slip = useSlipReader({
    files: d.files, expectedAmount: amount,
    onRead: (f) => {
      setAsking(false);
      if (f.reference) setD((cur) => ({ ...cur, reference: cur.reference || f.reference }));
      if (f.transactionAt && Date.parse(f.transactionAt) <= Date.now()) setAt(whenOf(f.transactionAt));
    },
  });
  const differs = d.files.length > 0 && slip.amount != null && amount > 0 && Math.round(slip.amount * 100) !== Math.round(amount * 100);
  const send = useMoneySend({
    send: (v: ManualDraft, id) => payDeskApi.addManual(manualFields(v, slip.token, id), v.files),
    onSaved: async (r) => {
      await saved(r);
      showToast({ text: `${r.number} saved as paid: ${rupees(r.amount)} to ${r.payee?.name || manualPayee(d)}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.replace({ pathname: '/payments/[id]', params: { id: r.id } });
    },
    onRefused: () => setAsking(false),
  });
  const courier = forCourier(d);
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Add a payment already made' }} />
      <T kind="small">For money that already went out outside the panel: a bank transfer or UPI from the company account, a cheque, cash or a card. Not for Razorpay payments, which record themselves.</T>
      <Section title="The payment">
        <Field label="Amount (₹)" value={d.amount} onChangeText={(v) => set({ amount: v })} keyboardType="decimal-pad" />
        <WhenField label="Paid on" value={when} onChange={setAt} />
        <Choice value={d.method} onChange={(method) => set({ method })} options={MANUAL_METHODS} />
        <Field label={`${d.method === 'cheque' ? 'Cheque number' : 'UTR / transaction ID'}${NEEDS_REFERENCE.includes(d.method) ? '' : ' (optional)'}`} value={d.reference} onChangeText={(reference) => set({ reference })} autoCapitalize="characters" autoCorrect={false} maxLength={120} />
      </Section>
      <Section title="For">
        <T kind="small">Team</T>
        <Choice value={d.team} onChange={(team) => set({ team, category: '' })} options={TEAMS} />
        {courier ? null : (
          <>
            <T kind="small">What it was for</T>
            {options.error ? <Problem text={errorMessage(options.error)} /> : <Choice value={d.category} onChange={(category) => set({ category })} options={options.data?.categories ?? []} />}
          </>
        )}
      </Section>
      <Section title="Paid to">
        {COURIER_TEAMS.includes(d.team) ? <Segmented value={d.toCourier ? 'courier' : 'other'} onChange={(v) => set({ toCourier: v === 'courier' })} options={[{ value: 'other', label: 'Supplier or other' }, { value: 'courier', label: 'Courier partner' }]} /> : null}
        {courier ? <><CourierPick picked={d.courier} onPick={(p) => set({ courier: p })} /><T kind="caption">It is added to what this courier partner has been paid.</T></>
          : d.supplier ? <PickedSupplierRow s={d.supplier} onChange={() => set({ supplier: null })} disabled={send.busy} />
          : <SupplierPick label="Name (pick a saved supplier, or type who was paid)" name={d.payeeName} onName={(payeeName) => set({ payeeName })} onPick={(supplier) => set({ supplier })} />}
      </Section>
      <Section title="More">
        <Field label="Paid from (company account or card)" value={d.paidFrom} onChangeText={(paidFrom) => set({ paidFrom })} maxLength={80} />
        <Field label="Sent by" value={d.paidBy} onChangeText={(paidBy) => set({ paidBy })} maxLength={80} />
        <T kind="small">Related order (optional)</T>
        <OrderPick picked={d.order} onPick={(order) => set({ order })} />
        <Field label="Related payment (optional), e.g. PR-0412" value={d.related} onChangeText={(related) => set({ related })} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
        <AttachmentStrip label="Payment screenshot" files={d.files} onChange={(files) => set({ files })} max={MAX_ATTACHMENTS} />
        {slip.state === 'reading' ? <T kind="caption">Reading the screenshot…</T> : d.files.length && slip.message ? <T kind="caption">{slip.message}</T> : null}
        {differs ? <Warn>{`The slip shows ${rupees(slip.amount!)}, but this payment is ${rupees(amount)}. Check the slip before saving.`}</Warn> : null}
        {d.files.length ? slip.warnings.filter((w) => w.code !== 'amount_mismatch').map((w) => <Warn key={w.code}>{w.message}</Warn>) : null}
        <Field label={d.files.length ? 'Note (optional)' : 'No screenshot? Say why, and what it was for'} value={d.note} onChangeText={(note) => set({ note })} multiline maxLength={2000} />
      </Section>
      <Problem text={problem || send.error} />
      {asking ? (
        <ConfirmMoney question={`Record ${rupees(amount)} already paid to ${manualPayee(d)}?`} notes={[differs && `The slip shows ${rupees(slip.amount!)}.`, 'It is saved as paid, with your name. No money moves.']}
          yes="Yes, record it" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(d)} />
      ) : <Button label="Save payment" variant="primary" disabled={send.busy} onPress={() => { const p = manualProblem(d, slip.state); setProblem(p); if (!p) setAsking(true); }} />}
    </Screen>
  );
}
