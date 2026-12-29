/**
 * Extra charges on paid orders (GET /staff/extra-charges?tab=…) — same as RV
 * web: GTM sellers follow what they asked for; accounts approve or send back
 * (POST /:id/approve|reject) only when the server says so (can.decide — never
 * your own request). Editing, voiding, the receipt and "show as the product's new
 * price" are src/orders/ExtraActions.tsx. Payment links, bank transfers and refunds
 * stay on RV web.
 * Every amount is the server's; nothing changes on screen until it answered.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, queuesApi, type ExtraCharge, type ExtraTab } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { EXTRAS_KEY, HOME_KEY } from '../src/work/keys';
import { ExtraActions, ExtraFacts } from '../src/orders/ExtraActions';
import { Choices } from '../src/orders/moneyParts';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, T } from '../src/ui';
import { Empty, PagedList, ReasonBox } from '../src/ui/kit';

function ExtraCard({ x }: { x: ExtraCharge }) {
  const qc = useQueryClient();
  const [step, setStep] = useState<null | 'approve' | 'reject'>(null);
  const decide = useMutation({
    meta: { haptic: true },
    mutationFn: (v: { decision: 'approve' | 'reject'; note: string }) => queuesApi.decideExtra(x.id, v.decision, v.note),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: EXTRAS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{x.orderNumber} · {x.customer.name}</T>
          <T kind="caption">{[x.customer.city, x.salesPerson, formatWhen(x.requestedAt)].filter(Boolean).join(' · ')}</T>
        </View>
        <T kind="h2">{rupees(x.amount)}</T>
      </View>
      <T kind="small">{x.reason}</T>
      <Chip label={x.statusLabel} tone={x.status === 'paid' ? 'ok' : x.status.includes('reject') || x.status === 'cancelled' ? 'bad' : 'info'} />
      {decide.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(decide.error)}</T> : null}
      {x.can?.decide ? (
        step === 'reject' ? (
          <ReasonBox
            label="Why is it sent back? (the salesperson sees this)"
            confirmLabel="Send back"
            busy={decide.isPending}
            onCancel={() => setStep(null)}
            onConfirm={(note) => decide.mutate({ decision: 'reject', note })}
          />
        ) : step === 'approve' ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">Approve {rupees(x.amount)} extra on {x.orderNumber}? The salesperson can then collect it.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Back" onPress={() => setStep(null)} style={{ flex: 1 }} disabled={decide.isPending} />
              <Button label="Approve" variant="primary" onPress={() => decide.mutate({ decision: 'approve', note: '' })} loading={decide.isPending} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Send back" variant="danger" onPress={() => setStep('reject')} style={{ flex: 1 }} />
            <Button label="Approve" variant="primary" icon="checkmark" onPress={() => setStep('approve')} style={{ flex: 1 }} />
          </View>
        )
      ) : null}
      <ExtraFacts x={x} />
      {step ? null : <ExtraActions x={x} records={EXTRAS_KEY} />}
    </Card>
  );
}

const TABS: { value: ExtraTab; label: string }[] = [
  { value: 'awaiting_accounts', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'paid', label: 'Paid' },
  { value: 'refund_due', label: 'Refund due' }, { value: 'closed', label: 'Closed' },
];

export default function ExtraCharges() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<ExtraTab>('awaiting_accounts');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...EXTRAS_KEY, tab],
    queryFn: ({ pageParam }) => queuesApi.extras(tab, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: EXTRAS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Extra charges' }} />
      <Choices options={TABS} value={tab} onChange={(v) => setTab(v as ExtraTab)} />
      <PagedList
        query={query}
        what="Extra charges"
        rowsOf={(p) => p.extras}
        empty={<Empty icon="cash-outline" title="Nothing here" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((x) => <ExtraCard key={x.id} x={x} />)}</View>}
      />
      <T kind="caption" style={{ textAlign: 'center' }}>Asking for an extra charge, cancelling one, payment links and refunds: RV web.</T>
    </Screen>
  );
}
