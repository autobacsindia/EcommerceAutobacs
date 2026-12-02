/**
 * B2B / B2C · Pay later (GET /staff/pay-later?view=due|paid) — read only, for
 * accounts and the GTM head: orders the admin let ship before payment, what is
 * owed and how late. Totals are the server's. Recording payments and B2B/B2C
 * checks stay on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { queuesApi, type PayLaterRow } from '../src/api';
import { formatDay } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { PAY_LATER_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Card, Chip, Li, Screen, Segmented, T } from '../src/ui';
import { ContactButtons } from '../src/ui/Contact';
import { Empty, PagedList, StatTile } from '../src/ui/kit';

function Row({ o, last, due }: { o: PayLaterRow; last: boolean; due: boolean }) {
  const late = o.payLater?.overdueDays ?? 0;
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T kind="bodyBold" style={{ flexShrink: 1 }} numberOfLines={1}>{o.orderNumber} · {o.customer.name}</T>
          <T kind="bodyBold">{rupees(o.amount)}</T>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {due && late > 0 ? <Chip label={`${late} days late`} tone="bad" /> : null}
          {o.payLater?.label ? <Chip label={o.payLater.label} tone={due ? 'warn' : 'ok'} /> : null}
          <T kind="caption">{[o.customer.city, o.salesPerson, o.payLater?.dueAt ? `due ${formatDay(o.payLater.dueAt.slice(0, 10))}` : null].filter(Boolean).join(' · ')}</T>
        </View>
        {due ? <ContactButtons phone={o.customer.phone} /> : null}
      </View>
    </Li>
  );
}

export default function PayLater() {
  const qc = useQueryClient();
  const [view, setView] = useState<'due' | 'paid'>('due');
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: [...PAY_LATER_KEY, view],
    queryFn: ({ pageParam }) => queuesApi.payLater(view, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const s = query.data?.pages[0]?.summary;
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: PAY_LATER_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Pay later' }} />
      {view === 'due' ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <StatTile label="Owed to us" value={s ? rupees(s.owed) : null} icon="hourglass-outline" loading={query.isPending} />
          <StatTile label="Orders" value={s?.count} icon="receipt-outline" loading={query.isPending} />
          <StatTile label="Late" value={s?.overdue} tone={s?.overdue ? 'bad' : 'ink'} icon="alert-circle-outline" loading={query.isPending} />
        </View>
      ) : null}
      <Segmented value={view} onChange={setView} options={[{ value: 'due', label: 'Still owed' }, { value: 'paid', label: 'Paid' }]} />
      <PagedList
        query={query}
        what="Pay later"
        rowsOf={(p) => p.orders}
        empty={<Empty icon="hourglass-outline" title={view === 'due' ? 'Nobody owes us' : 'None paid yet'} />}
        render={(rows) => <Card style={{ paddingVertical: 4 }}>{rows.map((o, i) => <Row key={o.id} o={o} last={i === rows.length - 1} due={view === 'due'} />)}</Card>}
      />
    </Screen>
  );
}
