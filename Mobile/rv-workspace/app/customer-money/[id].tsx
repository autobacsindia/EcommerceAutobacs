/** One order's money (RV web OrderMoneyDetail): what came in, what went back and what happened. View only, Procurement head. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { customerMoneyApi, errorMessage } from '../../src/api';
import { customerMoneyPaths } from '../../src/api/customerMoney';
import { methodWord, moneyTone, moneyTotals, paymentStatusWord } from '../../src/lib/customerMoney';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { ALL_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { ProofFile } from '../../src/ui/ProofFile';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');

function Line({ title, amount, tone, status, lines, children }: { title: string; amount: string; tone?: string; status?: string; lines: string[]; children?: ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{title}</T>
        <T kind="bodyBold">{amount}</T>
      </View>
      {status ? <View style={{ flexDirection: 'row' }}><Chip label={status} tone={moneyTone(tone ?? '')} /></View> : null}
      {lines.filter(Boolean).map((l) => <T key={l} kind="caption">{l}</T>)}
      {children}
    </View>
  );
}

export default function OrderMoneyScreen() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const q = useQuery({ queryKey: [...ALL_PAYMENTS_KEY, 'order', id], queryFn: () => customerMoneyApi.order(id) });
  const pull = usePullRefresh(() => q.refetch());
  if (q.isPending) return <DetailSkeleton />;
  if (!q.data) return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  const o = q.data;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: o.orderNumber }} />
      <Card style={{ gap: spacing.sm }}>
        <T kind="h2">{joined(`Order ${o.orderNumber}`, o.customer)}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={o.statusLabel} tone={moneyTone(o.status)} /></View>
        {moneyTotals(o.money).map(([label, n]) => (
          <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><T kind="small">{label}</T><T kind="bodyBold">{rupees(n)}</T></View>
        ))}
        <T kind="caption">{joined(`Ordered ${formatWhen(o.placedAt)}`, o.paidAt && `Paid ${formatWhen(o.paidAt)}`, `Order is now ${o.orderStatusLabel}`)}</T>
        <T kind="caption">View only. Accounts and the admin confirm payments and send refunds.</T>
      </Card>
      <Section title="Paid by the customer">
        {!o.payments.length ? <T kind="small">{o.paidAt ? 'Marked paid, with no separate payment record.' : 'Nothing paid yet.'}</T> : null}
        {o.payments.map((p) => (
          <Line key={p.id} title={p.label} amount={rupees(p.amount)} tone={p.status} status={paymentStatusWord(p.status)} lines={[
            joined(methodWord(p.method), p.reference && `Ref ${p.reference}`, formatWhen(p.at)),
            p.recordedBy ? `Recorded by ${joined(p.recordedBy, p.recordedAt && formatWhen(p.recordedAt))}` : '',
            p.checkedBy ? `Checked by ${joined(p.checkedBy, p.checkedAt && formatWhen(p.checkedAt))}` : '',
            p.note ? `“${p.note}”` : '', p.refunded > 0 ? `${rupees(p.refunded)} of this was refunded` : '',
          ]}>
            {(p.files ?? []).map((f) => <ProofFile key={f.id} url={customerMoneyPaths.file(p.id, f.id)} file={f} />)}
          </Line>
        ))}
        {o.attempts.map((a, i) => (
          <Line key={`a${i}`} title="Payment did not go through" amount={a.amount === null ? '' : rupees(a.amount)} tone="failed" status="Failed" lines={[joined(formatWhen(a.at), methodWord(a.method), a.why)]} />
        ))}
      </Section>
      {o.extras.length ? (
        <Section title="Extra charges">{o.extras.map((e) => <Line key={e.id} title={`Extra ${e.sequence}`} amount={rupees(e.amount)} lines={[joined(e.statusLabel, e.reason)]} />)}</Section>
      ) : null}
      {o.refunds.length ? (
        <Section title="Refunds to the customer">
          {o.refunds.map((r, i) => (
            <Line key={i} title={r.label} amount={rupees(r.amount)} tone={r.status} status={r.statusLabel}
              lines={[joined(r.method, r.reference && `Ref ${r.reference}`, r.paidAt && formatWhen(r.paidAt), r.by && `by ${r.by}`), r.problem, r.undoneAt ? `An earlier refund record was taken back on ${formatWhen(r.undoneAt)}` : '']} />
          ))}
        </Section>
      ) : null}
      {o.moved.length ? (
        <Section title="Moved between orders">
          {o.moved.map((m, i) => (
            <Line key={i} title={m.way === 'out' ? `Moved to order ${m.orderNumber}` : `Came from order ${m.orderNumber}`} amount={rupees(m.amount)}
              lines={[joined(formatWhen(m.at), m.by, m.reason), m.undoneAt ? `Undone on ${formatWhen(m.undoneAt)}` : '']} />
          ))}
        </Section>
      ) : null}
      <Section title="History">
        {o.timeline.map((e, i) => (
          <View key={i} style={{ gap: 2 }}>
            <T kind="small" style={{ color: colors.ink }}>{joined(e.what, e.who)}</T>
            <T kind="caption">{formatWhen(e.at)}{e.note ? ` · “${e.note}”` : ''}</T>
          </View>
        ))}
      </Section>
    </Screen>
  );
}
