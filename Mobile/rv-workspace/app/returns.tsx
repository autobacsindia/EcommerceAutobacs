/**
 * Returns (GET /staff/returns?queue=…) — the same tabs RV web gives each team:
 * operations review / pickup / inspect, procurement the supplier side, accounts
 * the refunds due, sellers their own, the marketing head website orders. A row
 * opens the return (app/return/[id].tsx) where the server's `can` flags decide
 * the step this person may take; accounts' "Refund due" rows open the refund
 * screen. Amounts are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type ReturnQueue, type ReturnRow } from '../src/api';
import { useAccess } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { rupees, statusLabel } from '../src/lib/format';
import { RETURN_QUEUE_LABELS } from '../src/lib/roles';
import { RETURNS_KEY } from '../src/work/keys';
import { Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { listFilters } from '../src/lib/listFilters';
import { ListFilters, ResultLine, useListFilters } from '../src/ui/ListFilters';
import { SuppliersOwe } from '../src/work/SuppliersOwe';
import { PressScale } from '../src/ui/premium';

function Row({ r, last, toRefund }: { r: ReturnRow; last: boolean; toRefund: boolean }) {
  return (
    <PressScale
      accessibilityLabel={`Return ${r.ref}, ${r.customer || 'customer'}`}
      onPress={() => router.push({ pathname: toRefund ? '/return-refund/[id]' : '/return/[id]', params: { id: r.id } })}
    >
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
    </PressScale>
  );
}

export default function Returns() {
  const access = useAccess();
  const qc = useQueryClient();
  const queues = access.returnQueues;
  const [picked, setPicked] = useState<ReturnQueue | 'owed' | null>(null);
  // Accounts, procurement and the admin: the same people who see supplier credit.
  const owed = access.supplierCredit && picked === 'owed';
  const queue = picked && picked !== 'owed' && queues.includes(picked) ? picked : queues[0];
  const list = useListFilters(listFilters.returns());
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...RETURNS_KEY, queue, list.query],
    queryFn: ({ pageParam }) => queuesApi.returns(queue!, pageParam, list.query),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!queue && !owed,
  });
  if (!queue) return <Screen><Empty title="No returns for your team" /></Screen>;
  const tabs: { value: ReturnQueue | 'owed'; label: string }[] = [
    ...queues.map((v) => ({ value: v, label: RETURN_QUEUE_LABELS[v] })),
    ...(access.supplierCredit ? [{ value: 'owed' as const, label: 'Suppliers owe us' }] : []),
  ];
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: RETURNS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Returns' }} />
      {tabs.length > 1 ? <Segmented<ReturnQueue | 'owed'> value={owed ? 'owed' : queue} onChange={setPicked} options={tabs} /> : null}
      {owed ? <SuppliersOwe /> : <>
      <ListFilters list={list} placeholder="Return no., order no., customer or product" />
      <ResultLine summary={query.data?.pages[0]?.summary} noun={['return', 'returns']} money={false} />
      <PagedList
        query={query}
        what="Returns"
        rowsOf={(p) => p.returns}
        empty={<Empty icon="return-down-back-outline" title={list.narrowed ? 'No returns match' : 'No returns here'} />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((r, i) => <Row key={r.id} r={r} last={i === rows.length - 1} toRefund={queue === 'refund' && access.refunds} />)}</Card>}
      />
      </>}
    </Screen>
  );
}
