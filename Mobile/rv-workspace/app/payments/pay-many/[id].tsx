/** One account's approved payments: tick some, send ONE transfer from the bank, record it here with its screenshot (the same check as a single payment). */
import { useRef, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { clientId, errorMessage, payReportsApi, type Frame, type PayDetail } from '../../../src/api';
import { PAID_METHODS, payPaths, type PaidMethod } from '../../../src/api/payDesk';
import { batchFields, batchKeyFor, batchProblem, MAX_BATCH, sumRupees, type BatchInput, type BatchKey } from '../../../src/api/payReports';
import { MAX_ATTACHMENTS } from '../../../src/lib/attachments';
import { formatWhen } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { isoOfWhen, whenOf, type When } from '../../../src/lib/marketingForms';
import { AMOUNT_MISMATCH, MAX_PROOF_REASON, payProofState } from '../../../src/lib/payProof';
import { ConfirmMoney } from '../../../src/payments/ConfirmMoney';
import { FileLinks } from '../../../src/payments/FileLinks';
import { Problem, Tick, Warn } from '../../../src/payments/parts';
import { useMoneySend } from '../../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../../src/payments/usePaymentSaved';
import { useSlipReader } from '../../../src/payments/useSlipReader';
import { Choice } from '../../../src/returns/ReturnForms';
import { Button, Card, ErrorState, Field, Screen, T } from '../../../src/ui';
import { AttachmentStrip } from '../../../src/ui/Attachments';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { WhenField } from '../../../src/ui/WhenField';
import { PAY_BATCH_KEY } from '../../../src/work/keys';

const about = (r: PayDetail) => [r.order?.number && `order ${r.order.number}`, r.courierPartner ? 'courier charges' : r.itemNames?.length ? r.itemNames.join(', ') : 'stock, not for one order', r.customer?.name, formatWhen(r.createdAt)].filter(Boolean).join(' · ');

export default function PayManyOne() {
  const params = useLocalSearchParams<{ id: string; who?: string }>();
  const id = params.id;
  const who = params.who === 'couriers' ? 'couriers' : 'suppliers';
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...PAY_BATCH_KEY, 'one', who, id], queryFn: () => payReportsApi.group(who, id), retry: false, staleTime: 0 });
  const [ticked, setTicked] = useState<string[]>([]);
  const [method, setMethod] = useState<PaidMethod>('bank');
  const [reference, setReference] = useState('');
  const [when, setWhen] = useState<When>(() => whenOf(new Date().toISOString()));
  const [proof, setProof] = useState<Frame[]>([]);
  const [proofReason, setProofReason] = useState('');
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const key = useRef<BatchKey | null>(null);
  const refresh = usePaymentSaved();
  const reread = () => Promise.all([qc.invalidateQueries({ queryKey: PAY_BATCH_KEY }), refresh()]);
  const edit = <V,>(set: (v: V) => void) => (v: V) => { setAsking(false); setProblem(''); set(v); };

  const rows = q.data?.requests ?? [];
  const ready = rows.filter((r) => r.status !== 'on_hold');
  const chosen = ready.filter((r) => ticked.includes(r.id));
  const total = sumRupees(chosen.map((r) => r.amount));
  const slip = useSlipReader({
    files: proof,
    onRead: (f) => {
      setAsking(false);
      if (f.reference) setReference((now) => now.trim() || f.reference);
      if (f.transactionAt && Date.parse(f.transactionAt) <= Date.now()) setWhen(whenOf(f.transactionAt));
    },
  });
  const check = payProofState({ state: slip.state, amount: slip.amount, hasFiles: proof.length > 0, expectedAmount: total, foreign: false });
  const input: BatchInput = { ids: chosen.map((r) => r.id), total, method, reference, transactionAt: isoOfWhen(when) || '', slipToken: slip.token, check, proofReason, proof };
  const send = useMoneySend({
    send: (v: BatchInput) => {
      key.current = batchKeyFor(key.current, v.ids, clientId);
      return payReportsApi.payBatch(batchFields(v, key.current.key), v.proof);
    },
    onSaved: async (_, v) => {
      key.current = null;
      setTicked([]); setReference(''); setProof([]); setProofReason(''); setAsking(false);
      showToast({ text: `Recorded ${rupees(v.total)} for ${v.ids.length} payment${v.ids.length === 1 ? '' : 's'}.`, icon: 'checkmark-circle-outline', tone: 'ok' });
      await reread();
    },
    // Changed meanwhile, or no answer: read the account again, so the ticks and the total are what is still to pay.
    onRefused: () => { setAsking(false); return reread(); },
  });
  const pull = usePullRefresh(q.refetch);
  const g = q.data;
  if (!g || q.error) {
    return (
      <Screen {...pull}>
        <Stack.Screen options={{ title: 'Pay many' }} />
        {q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}
        <Problem text={send.error} />
      </Screen>
    );
  }
  const qr = chosen.find((r) => r.payee?.method === 'upi' && !r.payee.upiId && r.files?.some((f) => f.kind === 'qr'));
  const qrFile = qr?.files.find((f) => f.kind === 'qr');
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: g.name }} />
      <Card style={{ gap: 4 }}>
        <T kind="h2">{rupees(g.total)} to pay</T>
        <T kind="small">{g.destination}</T>
        {g.onHoldTotal ? <T kind="small">{rupees(g.onHoldTotal)} on hold is not in the total. Release the hold to pay it.</T> : null}
      </Card>
      {ready.length > 1 ? <Button label={chosen.length === ready.length ? 'Untick all' : 'Tick all'} variant="ghost" disabled={send.busy} onPress={() => edit(setTicked)(chosen.length === ready.length ? [] : ready.slice(0, MAX_BATCH).map((r) => r.id))} /> : null}
      {rows.map((r) => (
        <Tick key={r.id} on={ticked.includes(r.id) && r.status !== 'on_hold'} disabled={send.busy || r.status === 'on_hold'} label={`${r.number}: ${rupees(r.amount)}`}
          hint={`${about(r)}${r.status === 'on_hold' ? `. On hold${r.decisionNote ? `: ${r.decisionNote}` : ''}` : ''}${r.bankNotice ? '. Bank details changed recently: confirm them by phone' : ''}`}
          onChange={(on) => edit(setTicked)(on ? [...ticked, r.id] : ticked.filter((x) => x !== r.id))} />
      ))}
      <Section title={`${chosen.length} ticked: ${rupees(total)}`}>
        <T kind="caption">Send this amount in one transfer from the company bank, then record it. Unticked payments stay here for later.</T>
        {qr && qrFile ? <FileLinks files={[{ id: qrFile.id, path: payPaths.file(qr.id, qrFile.id), label: 'Scan this QR to pay', name: 'qr.jpg' }]} /> : null}
        <Choice value={method} onChange={edit(setMethod)} options={PAID_METHODS} />
        <Field label="Reference (UTR or payout ID), optional" value={reference} onChangeText={edit(setReference)} autoCapitalize="characters" autoCorrect={false} maxLength={120} />
        <WhenField label="When the money was sent" value={when} onChange={edit(setWhen)} />
        <AttachmentStrip label="Payment screenshot" files={proof} onChange={edit(setProof)} max={MAX_ATTACHMENTS} />
        {chosen.length ? (
          check.kind === 'reading' ? <T kind="caption">Reading the screenshot…</T>
            : check.kind === 'matched' ? <T kind="small">The screenshot shows {rupees(check.amount)}. It matches.</T>
            : check.kind === 'mismatch' ? <Warn tone="bad">{`${AMOUNT_MISMATCH} The screenshot shows ${rupees(check.amount)}, the ticked payments add up to ${rupees(total)}.`}</Warn>
            : <><Warn>{check.why}</Warn><Field label="Why are you sure it is right? (accounts sees this)" value={proofReason} onChangeText={edit(setProofReason)} multiline maxLength={MAX_PROOF_REASON} /></>
        ) : null}
        {proof.length ? slip.warnings.filter((w) => w.code !== 'amount_mismatch').map((w) => <Warn key={w.code}>{w.message}</Warn>) : null}
        <Problem text={problem || send.error} />
        {asking ? (
          <ConfirmMoney question={`Record ONE transfer of ${rupees(total)} to ${g.name} for ${chosen.length} payment${chosen.length === 1 ? '' : 's'}?`} yes="Yes, record it" busy={send.busy} onBack={() => setAsking(false)} onYes={() => send.submit(input)} />
        ) : <Button label={`Record payment of ${rupees(total)}`} variant="primary" disabled={send.busy || !chosen.length || check.kind === 'mismatch'} onPress={() => { const p = batchProblem(input); setProblem(p); if (!p) setAsking(true); }} />}
      </Section>
    </Screen>
  );
}
