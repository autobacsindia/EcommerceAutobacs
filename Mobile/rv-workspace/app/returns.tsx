/**
 * Returns (GET /staff/returns?queue=…) — read only, the same tabs RV web gives
 * each team: operations review / pickup / inspect, procurement the supplier
 * side, accounts the refunds due, sellers their own. Pickups, inspections with
 * photos and customer refunds are done on RV web. Amounts are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type ReturnQueue, type ReturnRow } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { rupees, statusLabel } from '../src/lib/format';
import { RETURN_QUEUE_LABELS } from '../src/lib/roles';
import { RETURNS_KEY } from '../src/work/keys';
import { Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';

function Row({ r, last }: { r: ReturnRow; last: boolean }) {
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: 4 }}>
        <T kind="bodyBold" numberOfLines={1}>{r.ref}{r.orderNumber ? ` · ${r.orderNumber}` : ''} · {r.customer || 'Customer'}</T>
        <T kind="small" numberOfLines={2}>{r.items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''} (${i.reasonLabel})`).join(', ')}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Chip label={statusLabel(r.stage || r.status)} tone="info" />
          {r.refund && r.refund.amount ? <Chip label={`Refund ${rupees(r.refund.amount)} · ${statusLabel(r.refund.status)}`} tone={r.refund.status === 'sent' ? 'ok' : 'warn'} /> : null}
          <T kind="caption">{[r.supplierName, formatWhen(r.createdAt)].filter(Boolean).join(' · ')}</T>
        </View>
      </View>
    </Li>
  );
}

export default function Returns() {
  const access = useAccess();
  const qc = useQueryClient();
  const queues = access.returnQueues;
  const [picked, setPicked] = useState<ReturnQueue | null>(null);
  const queue = picked && queues.includes(picked) ? picked : queues[0];
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...RETURNS_KEY, queue],
    queryFn: ({ pageParam }) => queuesApi.returns(queue!, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!queue,
  });
  if (!queue) return <Screen><Empty title="No returns for your team" /></Screen>;
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: RETURNS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Returns' }} />
      {queues.length > 1 ? (
        <Segmented value={queue} onChange={setPicked} options={queues.map((v) => ({ value: v, label: RETURN_QUEUE_LABELS[v] }))} />
      ) : null}
      <PagedList
        query={query}
        what="Returns"
        rowsOf={(p) => p.returns}
        empty={<Empty icon="return-down-back-outline" title="No returns here" />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((r, i) => <Row key={r.id} r={r} last={i === rows.length - 1} />)}</Card>}
      />
      <T kind="caption" style={{ textAlign: 'center' }}>Pickups, inspections and refunds are done on RV web.</T>
    </Screen>
  );
}
