/**
 * Orders (RV web: /team/marketing/orders) — every order, to look at. The
 * marketing team and the admin (server: adminOrMarketing on /orders/admin/all).
 *   GET /orders/admin/all?search=&page=&limit=20&sortBy=listDate&sortOrder=desc
 * RV web's own table read with its default sort (newest paid first). The server
 * pages this list by number (it offers no cursor), so the phone asks for one
 * page of 20 at a time — "Show more" asks for the next.
 * Read only, and every amount is the server's figure (lib/marketingTables
 * orderAmount prints them, adds nothing). Export: src/marketing/ExportOrders.
 *
 * Opening an order: the app's order screen reads GET /staff/work/orders/:id,
 * which the server answers for the admin but not for an ordinary marketing
 * person, so only the admin's rows open. Marketing's order page is on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { marketingApi, siteOrdersApi, type SiteOrderRow } from '../../src/api';
import { nextPageOf } from '../../src/api/marketing';
import { useMe } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { statusLabel } from '../../src/lib/format';
import { orderAmount, orderSource, PAYMENT_TONE } from '../../src/lib/marketingTables';
import { refundBadge } from '../../src/lib/refundBadge';
import { ExportOrders } from '../../src/marketing/ExportOrders';
import { MARKETING_ORDERS_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, Row, Screen, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { listFilters } from '../../src/lib/listFilters';
import { ListFilters, useListFilters } from '../../src/ui/ListFilters';

function OrderCard({ o, opens }: { o: SiteOrderRow; opens: boolean }) {
  const refund = refundBadge(o);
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
        {refund ? <Chip label={refund.label} tone={refund.tone} /> : null}
      </View>
      <T kind="caption">
        {[orderSource(o), `${o.paidAt ? 'paid' : 'created'} ${formatWhen(o.paidAt || o.createdAt)}`, o.status === 'cancelled' && o.cancelledBy ? `cancelled by ${o.cancelledBy}` : null].filter(Boolean).join(' · ')}
      </T>
      {opens ? <Button label="Open order" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o._id } })} /> : null}
    </Card>
  );
}

/** The list itself — also the marketing team's Orders tab ((tabs)/orders.tsx). */
export function MarketingOrdersList() {
  const qc = useQueryClient();
  const isAdmin = useMe()?.role === 'admin';
  const [exporting, setExporting] = useState(false);
  // No names (still loading, or refused): the filter keeps "Website orders".
  const sellers = useQuery({ queryKey: [...MARKETING_ORDERS_KEY, 'sellers'], queryFn: siteOrdersApi.sellers });
  // `q`: opened from the app-wide search with that order filled in.
  const list = useListFilters(listFilters.siteOrders(sellers.data), String(useLocalSearchParams<{ q?: string }>().q ?? ''));
  const search = list.query.q ?? '';
  const query = useInfiniteQuery({
    queryKey: [...MARKETING_ORDERS_KEY, 'list', list.query],
    queryFn: ({ pageParam }) => marketingApi.orders({ page: pageParam, search, filters: list.query }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: MARKETING_ORDERS_KEY }));
  const total = query.data?.pages[0]?.total;
  return (
    <Screen {...pull}>
      <ListFilters list={list} placeholder="Order number, name, phone or email" />
{exporting ? <ExportOrders onClose={() => setExporting(false)} /> : <Button label="Export to Excel" icon="download-outline" onPress={() => setExporting(true)} />}
      {typeof total === 'number' ? <T kind="caption">{total} order{total === 1 ? '' : 's'}{isAdmin ? '' : ' · to look at only. Open an order on RV web.'}</T> : null}
      <PagedList
        query={query}
        what="Orders"
        rowsOf={(p) => p.orders}
        empty={<Empty icon="receipt-outline" title={list.narrowed ? 'No order matches' : 'No orders yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((o) => <OrderCard key={o._id} o={o} opens={isAdmin} />)}</View>}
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
