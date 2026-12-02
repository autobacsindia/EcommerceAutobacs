/**
 * Payments (GET /payment-requests) — every team, same list as RV web's
 * "Payments": what this person raised (accounts and heads see more — the server
 * decides). "Raise an expense" opens the form. A request still waiting for
 * accounts can be cancelled when the server says so (can.cancel); nothing else
 * about money happens here. Every amount is the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, teamsApi, type MyPayment, type MyPaymentTab } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T, type Tone } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';

const tone = (status: string): Tone =>
  status === 'paid' ? 'ok' : status === 'declined' || status === 'cancelled' ? 'bad' : status === 'on_hold' ? 'warn' : 'info';

function amountText(p: MyPayment): string {
  if (p.rupeesPending && p.foreignAmount != null) return `${p.currency ?? ''} ${p.foreignAmount.toLocaleString('en-IN')}`.trim();
  return rupees(p.amount);
}

function PaymentCard({ p }: { p: MyPayment }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.cancelPayment(p.id),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]),
    onSuccess: () => setAsking(false),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold" numberOfLines={1}>{p.kind === 'supplier' ? 'Supplier payment' : p.categoryLabel || 'Expense'}</T>
          <T kind="caption">{p.number} · {formatWhen(p.createdAt)}</T>
        </View>
        <T kind="h2">{amountText(p)}</T>
      </View>
      {p.payee?.name ? <T kind="small">To {p.payee.name}{p.order ? ` · order ${p.order.number}` : ''}</T> : null}
      {p.description ? <T kind="small" numberOfLines={3}>{p.description}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Chip label={p.statusLabel} tone={tone(p.status)} />
        {p.requestedBy ? <T kind="caption">Raised by {p.requestedBy}</T> : null}
      </View>
      {cancel.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancel.error)}</T> : null}
      {p.can?.cancel ? (
        asking ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">Cancel {p.number}? Accounts will no longer see it.</T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Keep it" onPress={() => setAsking(false)} style={{ flex: 1 }} disabled={cancel.isPending} />
              <Button label="Cancel request" variant="danger" onPress={() => cancel.mutate()} loading={cancel.isPending} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Button label="Cancel this request" variant="ghost" icon="close-circle-outline" onPress={() => setAsking(true)} />
        )
      ) : null}
    </Card>
  );
}

export default function Payments() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<MyPaymentTab>('open');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...MY_PAYMENTS_KEY, tab],
    queryFn: ({ pageParam }) => teamsApi.myPayments(tab, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Payments' }} />
      <Button label="Raise an expense" variant="primary" icon="add-circle-outline" onPress={() => router.push('/payments/new')} />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[{ value: 'open', label: 'Open' }, { value: 'paid', label: 'Paid' }, { value: 'declined', label: 'Declined' }, { value: 'all', label: 'All' }]}
      />
      <PagedList
        query={query}
        what="Payments"
        rowsOf={(p) => p.requests}
        empty={<Empty icon="wallet-outline" title={tab === 'open' ? 'Nothing waiting' : 'No payments here'} hint="Fuel, courier or a tool for work? Raise it as an expense." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((p) => <PaymentCard key={p.id} p={p} />)}</View>}
      />
      <T kind="caption" style={{ textAlign: 'center' }}>Supplier payments, fuel claims and foreign bills are raised on RV web.</T>
    </Screen>
  );
}
