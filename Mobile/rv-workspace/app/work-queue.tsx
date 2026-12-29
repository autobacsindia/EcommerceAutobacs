/**
 * Order work queues (GET /staff/work?queue=…) — the same lists as RV web:
 *   To do               procurement (stock check, supplier, ship)
 *   Deliveries          operations (procurement reads): parcels in transit, overdue first
 *   Customer decisions  GTM sellers: out-of-stock items waiting for the customer's answer
 *   Refunds             accounts: cancelled orders whose refund is due
 * Each person sees only their own queues (lib/roles.ts); a row opens the order,
 * where the line and parcel buttons the server allows are.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { queuesApi, type WorkQueue, type WorkRow } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { WORK_QUEUE_LABELS } from '../src/lib/roles';
import { WORK_QUEUE_KEY } from '../src/work/keys';
import { colors } from '../src/theme';
import { Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { InstallerChip } from '../src/orders/OrderInstaller';
import { PinButton } from '../src/orders/PinButton';
import { loadedCount } from '../src/lib/listResult';
import { listFilters } from '../src/lib/listFilters';
import { ListFilters, ResultLine, useListFilters } from '../src/ui/ListFilters';
import { Pressable } from '../src/ui/selectable';

const EMPTY: Record<WorkQueue, string> = {
  procurement: 'No orders waiting for procurement',
  deliveries: 'No parcels in transit',
  decisions: 'No customer decisions waiting',
  refunds: 'No refunds due',
};

function Row({ o, last }: { o: WorkRow; last: boolean }) {
  const e = o.eta;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.id, list: 'processing' } })}
      accessibilityRole="button"
      accessibilityLabel={`Order ${o.orderNumber}, ${o.customer.name}`}
    >
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T kind="bodyBold" style={{ flexShrink: 1 }} numberOfLines={1}>{o.orderNumber} · {o.customer.name}</T>
            <T kind="bodyBold">{rupees(o.totalAmount)}</T>
          </View>
          <T kind="small" numberOfLines={2}>{o.lines.map((l) => `${l.name}${l.quantity > 1 ? ` ×${l.quantity}` : ''}`).join(', ')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {o.summary ? <Chip label={o.summary} tone="info" /> : null}
            <InstallerChip status={o.installer} />
            {e?.overdue ? <Chip label={`${e.overdue} overdue${e.noReason ? ' · no reason' : ''}`} tone="bad" /> : null}
            {e?.dueToday ? <Chip label="Due today" tone="warn" /> : null}
            {e?.missing ? <Chip label="No delivery date" tone="warn" /> : null}
            <T kind="caption">{[o.city, o.soldBy, formatWhen(o.enteredAt ?? o.paidAt ?? o.createdAt)].filter(Boolean).join(' · ')}</T>
          </View>
        </View>
        <PinButton orderId={o.id} pinned={!!o.pinned} />
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

export default function WorkQueueScreen() {
  const access = useAccess();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ queue?: string }>();
  const queues = access.workQueues;
  const [picked, setPicked] = useState<WorkQueue | null>(queues.includes(params.queue as WorkQueue) ? (params.queue as WorkQueue) : null);
  const queue = picked && queues.includes(picked) ? picked : queues[0];
  const list = useListFilters(listFilters.workQueue(queue === 'deliveries'));
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...WORK_QUEUE_KEY, queue, list.query],
    queryFn: ({ pageParam }) => queuesApi.work(queue!, { cursor: pageParam, filters: list.query }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!queue,
    refetchInterval: 60_000,
  });
  if (!queue) return <Screen><Empty title="No order queues for your team" /></Screen>;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: queues.length > 1 ? 'Order work' : WORK_QUEUE_LABELS[queue] }} />
      {queues.length > 1 ? (
        <Segmented value={queue} onChange={setPicked} options={queues.map((v) => ({ value: v, label: WORK_QUEUE_LABELS[v] }))} />
      ) : null}
      <ListFilters list={list} placeholder="Order number, customer or phone" />
      <ResultLine summary={loadedCount(query.data?.pages, query.hasNextPage)} noun={['order', 'orders']} money={false} />
      <PagedList
        query={query}
        what={WORK_QUEUE_LABELS[queue]}
        rowsOf={(p) => p.orders}
        empty={<Empty icon="checkmark-done-outline" title={list.narrowed ? 'Nothing matches' : EMPTY[queue]} />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((o, i) => <Row key={o.id} o={o} last={i === rows.length - 1} />)}</Card>}
      />
    </Screen>
  );
}
