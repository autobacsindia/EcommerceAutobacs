/**
 * Orders tab — the lists this person has on RV web (lib/roles.ts):
 *   sellers        My orders (GTM head: Team orders) · On hold
 *   paid teams     Processing · Delivered (accounts, procurement, operations, GTM head)
 *   marketing team Every order, read only (the Marketing panel's Orders list —
 *                  the server's adminOrMarketing on /orders/admin/all)
 * Every amount is the server's own number. Cursor pages ("Show more"), newest
 * paid first, searchable by order number / customer like the panel.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, filterChoices, ordersApi, type OrderList, type OrderRow } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { buyerTag, itemCount, paymentChip, stageTone } from '../../src/lib/orders';
import { orderListLabel } from '../../src/lib/roles';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, ErrorState, Li, Screen, Segmented, T } from '../../src/ui';
import { ListSkeleton } from '../../src/ui/kit';
import { listFilters, type ListQuery } from '../../src/lib/listFilters';
import { ListFilters, ResultLine, useListFilters } from '../../src/ui/ListFilters';
import { InstallerChip } from '../../src/orders/OrderInstaller';
import { PinButton } from '../../src/orders/PinButton';
import { MarketingOrdersList } from '../marketing/orders';
import { loaded } from '../../src/lib/queryState';
import { Pressable } from '../../src/ui/selectable';

const ordersKey = (list: OrderList, filters: ListQuery) => ['orders', list, filters] as const;

function OrderLine({ o, list, last }: { o: OrderRow; list: OrderList; last: boolean }) {
  const pay = paymentChip(o);
  const buyer = buyerTag(o);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.id, list } })}
      accessibilityRole="button"
      accessibilityLabel={`Order ${o.orderNumber}, ${o.customer.name}`}
    >
      <Li last={last}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
            <T kind="bodyBold" numberOfLines={1} style={{ flexShrink: 1 }}>{o.customer.name || 'Customer'}</T>
            <T kind="bodyBold">{rupees(o.totalAmount)}</T>
          </View>
          <T kind="caption">
            {[o.orderNumber, itemCount(o.items), o.shippingAddress?.city, formatWhen(o.paidAt || o.createdAt)].filter(Boolean).join(' · ')}
          </T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {o.paymentStatus !== 'paid' || o.bankTransferPending ? <Chip label={pay.label} tone={pay.tone} /> : null}
            {o.workflowSummary ? <Chip label={o.workflowSummary} tone={stageTone(o.workflowStage)} /> : null}
            <InstallerChip status={o.installer} />
            {o.source === 'website' ? <Chip label="Website" tone="grey" /> : null}
            {buyer ? <Chip label={buyer} tone="grey" /> : null}
          </View>
        </View>
        <PinButton orderId={o.id} pinned={!!o.pinned} />
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Li>
    </Pressable>
  );
}

function OrderListView({ list, filters, narrowed }: { list: OrderList; filters: ListQuery; narrowed: boolean }) {
  const query = useInfiniteQuery({
    queryKey: ordersKey(list, filters),
    queryFn: ({ pageParam }) => ordersApi.list(list, { cursor: pageParam, filters }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Payments land from the customer's phone — keep it fresh while open (like the panel).
    refetchInterval: 60_000,
  });
  // A failed background refresh keeps the loaded list (it refreshes every minute).
  const v = loaded(query);
  if (v.kind === 'loading') return <ListSkeleton />;
  if (v.kind === 'failed') {
    return (v.error as { notAvailable?: boolean }).notAvailable ? <ComingSoon what="Orders" /> : (
      <ErrorState message={errorMessage(v.error)} onRetry={() => void query.refetch()} />
    );
  }
  const rows = v.data.pages.flatMap((p) => p.orders);
  const found = <ResultLine summary={v.data.pages[0]?.summary} noun={['order', 'orders']} owedOnly={filters.payment === 'pay_later'} />;
  if (!rows.length) {
    return <Card><T kind="small">{narrowed ? 'No orders match. Try fewer words or clear the filters.' : 'Nothing here right now.'}</T></Card>;
  }
  return (
    <>
      {found}
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((o, i) => <OrderLine key={o.id} o={o} list={list} last={i === rows.length - 1} />)}
      </Card>
      {query.hasNextPage ? <Button label="Show more" onPress={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} /> : null}
    </>
  );
}

export default function OrdersTab() {
  const { orderLists, marketing } = useAccess();
  // The marketing team has no working order list; its tab is the read-only list of every order.
  if (orderLists.length === 0 && marketing) return <MarketingOrdersList />;
  return <WorkingOrders />;
}

function WorkingOrders() {
  const me = useMe();
  const { orderLists, payLater } = useAccess();
  const [list, setList] = useState<OrderList>(orderLists[0] ?? 'processing');
  const paidList = list === 'processing' || list === 'delivered';
  const choices = useQuery({ queryKey: ['filter-choices', 'sales'], queryFn: () => filterChoices('sales'), staleTime: 5 * 60_000, enabled: !paidList });
  const filters = useListFilters(paidList ? listFilters.paidOrders(payLater) : listFilters.salesOrders(choices.data));
  // Those who follow pay-later orders see them here too, as on RV web; the server leaves them out unless asked.
  const query: ListQuery = paidList && payLater ? { payment: 'all', ...filters.query } : filters.query;
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await qc.invalidateQueries({ queryKey: ['orders', list] });
        } finally {
          setRefreshing(false);
        }
      }}
    >
      <T kind="h1">Orders</T>
      {orderLists.length > 1 ? (
        <Segmented value={list} onChange={setList} options={orderLists.map((l) => ({ value: l, label: orderListLabel(l, me) }))} />
      ) : null}
      <ListFilters list={filters} placeholder="Order number, name or phone" />
      <OrderListView list={list} filters={query} narrowed={filters.narrowed} />
    </Screen>
  );
}
