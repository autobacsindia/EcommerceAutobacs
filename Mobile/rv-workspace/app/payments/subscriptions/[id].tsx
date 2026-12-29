/** One subscription or bill: its bills paid, its history, and the buttons the server allows (`can`): mark paid, verify, reject, edit, delete. */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { duesApi, errorMessage, type Due } from '../../../src/api';
import { dueBill, dueIn, duePaths, moneyIn, paidWith } from '../../../src/api/dues';
import { formatDay, formatWhen } from '../../../src/lib/dates';
import { changedMeanwhile } from '../../../src/lib/moneySend';
import { richTextToPlain } from '../../../src/lib/richText';
import { FileLinks } from '../../../src/payments/FileLinks';
import { MarkPaidForm } from '../../../src/payments/MarkPaidForm';
import { KV, Problem, Warn } from '../../../src/payments/parts';
import { useMoneySend } from '../../../src/payments/useMoneySend';
import { usePaymentSaved } from '../../../src/payments/usePaymentSaved';
import { spacing } from '../../../src/theme';
import { Button, Chip, ErrorState, Screen, T } from '../../../src/ui';
import { ConfirmButton } from '../../../src/ui/ConfirmButton';
import { DetailSkeleton, ReasonBox, Section } from '../../../src/ui/kit';
import { showToast } from '../../../src/ui/toast';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { SUBSCRIPTIONS_KEY } from '../../../src/work/keys';

const openPayment = (id: string) => router.push({ pathname: '/payments/[id]', params: { id } });

export default function Subscription() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const refreshPayments = usePaymentSaved();
  const key = [...SUBSCRIPTIONS_KEY, 'one', id];
  const q = useQuery({ queryKey: key, queryFn: () => duesApi.get(id) });
  const [mode, setMode] = useState<null | 'paid' | 'reject'>(null);
  const [moved, setMoved] = useState('');
  const saved = async (s: Due) => {
    setMode(null); setMoved('');
    await Promise.all([qc.invalidateQueries({ queryKey: SUBSCRIPTIONS_KEY }), refreshPayments()]);
    if (s.archived) { showToast({ text: `${s.name} deleted from the list. Its history is kept.`, icon: 'checkmark-circle-outline', tone: 'ok' }); router.back(); }
  };
  // Someone else changed it: close the form and show the item as it is now, with the server's words above it.
  const refused = async (e: unknown) => {
    if (!changedMeanwhile(e)) return;
    await q.refetch();
    setMoved(errorMessage(e)); setMode(null);
  };
  const act = useMoneySend({ send: (v: { s: Due; action: 'verify' | 'reject' | 'archive'; reason: string }) => duesApi.act(v.s, v.action, v.reason), onSaved: saved, onRefused: refused });
  const pull = usePullRefresh(q.refetch);
  const s = q.data;
  if (!s) return <Screen><Stack.Screen options={{ title: 'Subscription' }} />{q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />}</Screen>;
  const c = s.current;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: s.name }} />
      {moved ? <Warn>{`${moved} This is how it is now.`}</Warn> : null}
      <Section title={s.number}>
        <T kind="h2">{dueBill(s)}{s.kind === 'monthly' ? ' a month' : s.kind === 'yearly' ? ' a year' : ''}</T>
        {s.approxInr ? <T kind="caption">About {moneyIn('INR', s.approxInr)}, a rough guide</T> : null}
        <T kind="small">{formatDay(s.dueDate)} · {dueIn(s.dueInDays)}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={s.statusLabel} tone={s.status === 'verified' ? 'ok' : s.status === 'rejected' ? 'bad' : 'warn'} /></View>
        {s.status === 'rejected' && s.rejectReason ? <Warn tone="bad">{`Rejected by accounts: ${s.rejectReason}${s.can.edit ? '. Edit and save to send it back.' : ''}`}</Warn> : null}
        {c ? (
          <>
            <T kind="small">{c.state === 'rejected' ? 'Payment rejected' : c.stateLabel}: {dueBill(c)}{c.alreadyPaid ? `, paid${c.paidViaLabel ? ` by ${c.paidViaLabel.toLowerCase()}` : ''} on ${formatDay(c.paidOn)}` : ', not paid yet'}. Marked by {c.paidByName}.</T>
            {c.state === 'rejected' && c.rejectReason ? <Warn tone="bad">{`${c.rejectReason}. Fix it and mark it paid again.`}</Warn> : null}
            {c.expense ? <Button label={`Open ${c.expense.number}`} icon="open-outline" onPress={() => openPayment(c.expense!.id)} /> : null}
          </>
        ) : null}
      </Section>
      <Section title="Details">
        <KV k="What for" v={s.purpose} />
        <KV k="Team" v={s.teamLabel} />
        <KV k="Paid by" v={paidWith(s.payment)} />
        <KV k="Notes" v={richTextToPlain(s.notes)} />
        <KV k="Added by" v={`${s.addedByName} · ${formatWhen(s.createdAt)}`} />
        <KV k="Verified by" v={s.status === 'verified' ? `${s.verifiedByName}${s.verifiedAt ? ` · ${formatWhen(s.verifiedAt)}` : ''}` : null} />
        {/^https:\/\//i.test(s.billingUrl) ? <Button label="Open the billing page" icon="open-outline" onPress={() => void Linking.openURL(s.billingUrl)} /> : null}
        <FileLinks files={s.files.map((f, i) => ({ id: f.id, path: duePaths.file(s.id, f.id), label: `Invoice${s.files.length > 1 ? ` ${i + 1}` : ''}`, name: f.name || `${s.number}.pdf`, contentType: f.contentType }))} />
      </Section>

      {mode === 'paid' ? <MarkPaidForm key={s.rev} s={s} onBack={() => setMode(null)} onSaved={saved} onRefused={refused} />
        : mode === 'reject' ? <ReasonBox label="Why is it rejected? (the team sees this and fixes it)" confirmLabel="Reject" busy={act.busy} onCancel={() => setMode(null)} onConfirm={(reason) => act.submit({ s, action: 'reject', reason })} />
        : (
          <View style={{ gap: spacing.sm }}>
            {s.can.markPaid ? <Button label="Mark paid" variant="primary" icon="checkmark-circle-outline" disabled={act.busy} onPress={() => { act.reset(); setMode('paid'); }} /> : null}
            {s.can.verify ? <ConfirmButton label="Verify" question={`Verify ${s.name}, ${dueBill(s)}, due ${formatDay(s.dueDate)}?`} confirmLabel="Yes, verify" loading={act.busy} onConfirm={() => act.submit({ s, action: 'verify', reason: '' })} /> : null}
            {s.can.reject ? <Button label="Reject" disabled={act.busy} onPress={() => { act.reset(); setMode('reject'); }} /> : null}
            {s.can.edit ? <Button label="Edit" icon="create-outline" disabled={act.busy} onPress={() => router.push({ pathname: '/payments/subscriptions/form', params: { id: s.id } })} /> : null}
            {s.can.delete ? <ConfirmButton label="Delete" variant="danger" question={`Delete ${s.name} from the list? The record and its history are kept.`} confirmLabel="Yes, delete" loading={act.busy} onConfirm={() => act.submit({ s, action: 'archive', reason: '' })} /> : null}
          </View>
        )}
      <Problem text={moved ? '' : act.error} />

      {s.cycles?.length ? (
        <Section title="Bills paid">
          {[...s.cycles].reverse().map((x) => (
            <View key={x.id} style={{ gap: 4 }}>
              <T kind="bodyBold">Due {formatDay(x.dueDate)}: {dueBill(x)}{x.currency !== 'INR' && x.rupees != null ? ` (${moneyIn('INR', x.rupees)})` : ''}</T>
              <T kind="caption">{x.stateLabel} · {x.paidByName}, {formatWhen(x.paidAt)}</T>
              {x.amountReason ? <T kind="caption">Differs from the plan: {x.amountReason}</T> : null}
              {x.state === 'rejected' && x.rejectReason ? <T kind="caption">Rejected: {x.rejectReason}</T> : null}
              {x.note ? <T kind="caption">{x.note}</T> : null}
              {x.expense ? <Button label={`Open ${x.expense.number}`} variant="ghost" onPress={() => openPayment(x.expense!.id)} /> : null}
              <FileLinks files={x.invoices.map((f, i) => ({ id: f.id, path: duePaths.file(s.id, f.id), label: `Invoice ${i + 1}`, name: f.name || `${s.number}.pdf`, contentType: f.contentType }))} />
            </View>
          ))}
        </Section>
      ) : null}
      {s.history?.length ? <Section title="History">{s.history.map((h, i) => <T key={i} kind="small">{h.action.charAt(0).toUpperCase() + h.action.slice(1)} by {h.byName}, {formatWhen(h.at)}{h.note ? `: ${h.note}` : ''}</T>)}</Section> : null}
    </Screen>
  );
}
