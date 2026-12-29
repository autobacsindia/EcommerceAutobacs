/**
 * Refunds (RV web /team/refunds) — accounts' one page for money going back to
 * customers, in the same two lists:
 *   Cancelled orders  GET /staff/work?queue=refunds      out of stock, the customer chose a refund.
 *                     A row opens the order, where Approve refund / Send back /
 *                     Send refund are (src/orders/RefundParts.tsx).
 *   Returned items    GET /staff/returns?queue=refund    the return passed inspection.
 *                     A row opens the return's refund screen (app/return-refund/[id].tsx).
 * Cursor pages, newest work first as the server sorts it. Amounts are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { queuesApi, type ReturnRow, type WorkRow } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { REFUNDS_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { listFilters } from '../src/lib/listFilters';
import { ListFilters, useListFilters } from '../src/ui/ListFilters';
import { PressScale } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

type Tab = 'cancelled' | 'returns';

function OrderRow({ o }: { o: WorkRow }) {
  return (
    <PressScale
      onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.id, list: 'processing' } })}
      accessibilityLabel={`Order ${o.orderNumber}, ${o.customer.name}`}
    >
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={1}>{o.orderNumber} · {o.customer.name}</T>
          <T kind="caption">Order {rupees(o.totalAmount)}</T>
        </View>
        <T kind="small" numberOfLines={2}>{o.lines.map((l) => `${l.name}${l.quantity > 1 ? ` ×${l.quantity}` : ''}`).join(', ')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {o.summary ? <Chip label={o.summary} tone="info" /> : null}
          <T kind="caption">{[o.city, o.soldBy, formatWhen(o.enteredAt ?? o.paidAt ?? o.createdAt)].filter(Boolean).join(' · ')}</T>
        </View>
      </Card>
    </PressScale>
  );
}

function ReturnRowCard({ r }: { r: ReturnRow }) {
  return (
    <PressScale
      onPress={() => router.push({ pathname: '/return-refund/[id]', params: { id: r.id } })}
      accessibilityLabel={`Return ${r.ref}, ${r.customer}`}
    >
      <Card style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={1}>{r.ref} · {r.customer}</T>
          {r.refund?.amount ? <T kind="bodyBold">{rupees(r.refund.amount)}</T> : null}
        </View>
        <T kind="small" numberOfLines={2}>{r.items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''} (${i.reasonLabel})`).join(', ')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {r.stage ? <Chip label={r.stage} tone="info" /> : null}
          <T kind="caption">{[r.orderNumber ? `order ${r.orderNumber}` : '', formatWhen(r.createdAt)].filter(Boolean).join(' · ')}</T>
        </View>
      </Card>
    </PressScale>
  );
}

export default function Refunds() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'returns' ? 'returns' : 'cancelled');
  const orders = useListFilters(listFilters.workQueue(false));
  const returns = useListFilters(listFilters.returns());
  const cancelled = useInfiniteQuery({
    queryKey: [...REFUNDS_KEY, 'cancelled', orders.query],
    queryFn: ({ pageParam }) => queuesApi.work('refunds', { cursor: pageParam, filters: orders.query }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 60_000,
  });
  const returned = useInfiniteQuery({
    queryKey: [...REFUNDS_KEY, 'returns', returns.query],
    queryFn: ({ pageParam }) => queuesApi.returns('refund', pageParam, returns.query),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: 60_000,
  });
  const pull = usePullRefresh(() => cancelled.refetch(), () => returned.refetch());
  const nR = returned.data?.pages[0]?.summary?.count;

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Refunds' }} />
      <Segmented
        value={tab}
        onChange={setTab}
        options={[{ value: 'cancelled', label: 'Cancelled orders' }, { value: 'returns', label: nR != null ? `Returned items (${nR})` : 'Returned items' }]}
      />
      {tab === 'cancelled' ? (
        <>
          <T kind="small">
            Items out of stock where the customer chose a refund. Approving cancels the item and sends the refund to the customer straight away.
            Anyone in accounts can approve, whatever the amount.
          </T>
          <ListFilters list={orders} placeholder="Order number, customer or phone" />
          <PagedList
            query={cancelled}
            what="Refunds"
            rowsOf={(p) => p.orders}
            empty={<Empty title={orders.narrowed ? 'Nothing matches' : 'No refunds due'} hint="Cancelled items waiting for a refund show here." />}
            render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((o) => <OrderRow key={o.id} o={o} />)}</View>}
          />
        </>
      ) : (
        <>
          <T kind="small">
            Returns that passed inspection. The amount is worked out by the system from what the customer paid — send it once.
            Bank-transfer and cash orders: enter the customer’s bank details and send it to the admin, who pays it and records the UTR.
          </T>
          <ListFilters list={returns} placeholder="Return no., order no., customer or product" />
          <PagedList
            query={returned}
            what="Return refunds"
            rowsOf={(p) => p.returns}
            empty={<Empty title={returns.narrowed ? 'Nothing matches' : 'No return refunds due'} hint="Returned items that passed inspection show here." />}
            render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <ReturnRowCard key={r.id} r={r} />)}</View>}
          />
        </>
      )}
    </Screen>
  );
}
