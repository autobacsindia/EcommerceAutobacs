/**
 * Orders (RV web: /team/marketing/orders) — every order, to look at. The
 * marketing team and the admin (server: adminOrMarketing on /orders/admin/all).
 *   GET /orders/admin/all?search=&page=&limit=20&sortBy=listDate&sortOrder=desc
 * RV web's own table read with its default sort (newest paid first). The server
 * pages this list by number (it offers no cursor), so the phone asks for one
 * page of 20 at a time — "Show more" asks for the next.
 * Read only, and every amount is the server's figure (lib/marketingTables
 * orderAmount prints them, adds nothing). Order pages, status changes and the
 * export stay on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { marketingApi, type SiteOrderRow } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { formatWhen } from '../../src/lib/dates';
import { statusLabel } from '../../src/lib/format';
import { orderAmount, orderSource, PAYMENT_TONE } from '../../src/lib/marketingTables';
import { MARKETING_ORDERS_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Card, Chip, Field, Row, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { useDebounced } from '../../src/ui/useDebounced';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function OrderCard({ o }: { o: SiteOrderRow }) {
  const money = orderAmount(o);
  const items = o.items?.length ?? 0;
  return (
    <Card style={{ gap: 6 }}>
      <Row>
        <T kind="bodyBold">{o.orderNumber}</T>
        <T kind="bodyBold">{money.amount}</T>
      </Row>
      {money.notes.map((n) => <T key={n} kind="caption" style={{ textAlign: 'right' }}>{n}</T>)}
      <T kind="small">{[o.user?.name || 'No name', o.buyer?.type === 'enterprise' ? 'Business' : null, items ? `${items} item${items === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={statusLabel(o.status)} tone={o.status === 'cancelled' ? 'bad' : o.status === 'delivered' ? 'ok' : 'info'} />
        {o.paymentStatus ? <Chip label={`Payment: ${statusLabel(o.paymentStatus)}`} tone={PAYMENT_TONE[o.paymentStatus] ?? 'grey'} /> : null}
      </View>
      <T kind="caption">
        {[orderSource(o), `${o.paidAt ? 'paid' : 'created'} ${formatWhen(o.paidAt || o.createdAt)}`, o.status === 'cancelled' && o.cancelledBy ? `cancelled by ${o.cancelledBy}` : null].filter(Boolean).join(' · ')}
      </T>
    </Card>
  );
}

/** The list itself — also the marketing team's Orders tab ((tabs)/orders.tsx). */
export function MarketingOrdersList() {
  const qc = useQueryClient();
  // `q`: opened from the app-wide search with that order filled in.
  const [text, setText] = useState(String(useLocalSearchParams<{ q?: string }>().q ?? ''));
  const search = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...MARKETING_ORDERS_KEY, search],
    queryFn: ({ pageParam }) => marketingApi.orders({ page: pageParam, search }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: MARKETING_ORDERS_KEY }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <Field label="Search" placeholder="Order number, name, phone or email" value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      {typeof total === 'number' ? <T kind="caption">{total} order{total === 1 ? '' : 's'} · newest first · to look at only — open an order on RV web.</T> : null}
      <PagedList
        query={query}
        what="Orders"
        rowsOf={(p) => p.orders}
        empty={<Empty icon="receipt-outline" title={search ? 'No order matches' : 'No orders yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((o) => <OrderCard key={o._id} o={o} />)}</View>}
      />
    </Screen>
  );
}

export default function MarketingOrders() {
  return (
    <>
      <Stack.Screen options={{ title: 'Orders' }} />
      <MarketingOrdersList />
    </>
  );
}
