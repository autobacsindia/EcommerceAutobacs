/**
 * Record a payment owed to a courier partner — RV web's RecordCourierPayment:
 *   GET  /courier-partners/:id             who it is for and where the money goes
 *   POST /courier-partners/:id/payments    multipart amount (₹), description, clientId, bill files
 * It waits for accounts to approve; the admin pays it. The partner's pay details
 * are copied by the server, never typed here. One clientId per form: a retried
 * or double-tapped send is stored once (the server keeps the first).
 */
import { useRef, useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clientId as newClientId, errorMessage, opsApi, type Frame } from '../../src/api';
import { courierPaymentProblem, courierPayLine } from '../../src/lib/couriers';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { COURIERS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors } from '../../src/theme';
import { Button, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';

const MAX_BILLS = 5;

export default function RecordCourierPayment() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const partner = useQuery({ queryKey: ['courier-form', id, 'pay'], queryFn: () => opsApi.courier(id), gcTime: 0 });
  const cid = useRef(newClientId());
  const [amount, setAmount] = useState('');
  const [details, setDetails] = useState('');
  const [bills, setBills] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');

  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => opsApi.recordCourierPayment(id, { amount, details, clientId: cid.current, bills }),
    onSuccess: async (r) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: COURIERS_KEY }), qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY }),
      ]);
      showToast({ text: `Recorded ${r.number} — ${rupees(r.amount)} to ${r.payee.name}. It waits for accounts to approve.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
  });
  const submit = () => {
    const p = courierPaymentProblem(amount, details);
    setProblem(p);
    if (!p) send.mutate();
  };

  const title = 'Record a payment';
  if (partner.isPending) return <Screen><Stack.Screen options={{ title }} /><DetailSkeleton /></Screen>;
  if (!partner.data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={errorMessage(partner.error)} onRetry={() => void partner.refetch()} /></Screen>;
  const p = partner.data;
  if (!p.can.recordPayment) {
    return <Screen><Stack.Screen options={{ title }} /><T>Courier payments are recorded by procurement and operations{p.active ? '' : ', and only for an active partner'}.</T></Screen>;
  }
  return (
    <Screen>
      <Stack.Screen options={{ title: `Pay ${p.name}` }} />
      <Section title={`Record a payment to ${p.name}`}>
        <T kind="small">Paid to: {courierPayLine({ payment: { ...p.payment, accountNumber: '' } }) || 'pay details not saved yet — accounts fills them in'}</T>
        {p.bankChangedAt ? <Chip label={`Bank details changed ${formatWhen(p.bankChangedAt)}`} tone="warn" icon="alert-circle-outline" /> : null}
        <Field label="Amount owed (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="850" />
        <Field label="What it is for" value={details} onChangeText={setDetails} maxLength={300} placeholder="Pickups 1–7 December, invoice D-2231" />
      </Section>
      <Section title={`The courier's bill (${bills.length}/${MAX_BILLS})`}>
        <AttachedFiles files={bills} onChange={setBills} />
        <AttachButtons files={bills} onChange={setBills} max={MAX_BILLS} pdf />
      </Section>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {send.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      <Button label="Record payment" variant="primary" loading={send.isPending} onPress={submit} />
      <Button label="Cancel" variant="ghost" disabled={send.isPending} onPress={() => router.back()} />
    </Screen>
  );
}
