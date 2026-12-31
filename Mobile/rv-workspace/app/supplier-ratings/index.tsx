/** Supplier ratings (RV web /team and /admin supplier-ratings): past orders to rate, and every supplier with its rating. */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { supplierFeedbackApi } from '../../src/api';
import { problemsText, type OrderView, type PastOrder, type RatedSupplier } from '../../src/api/supplierFeedback';
import { useAccess } from '../../src/auth/session';
import { formatDay, istDate } from '../../src/lib/dates';
import { listFilters } from '../../src/lib/listFilters';
import { RatingChip } from '../../src/suppliers/RatingChip';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../../src/ui';
import { FilterSelect } from '../../src/ui/FilterSelect';
import { Empty, PagedList } from '../../src/ui/kit';
import { ListFilters, useListFilters } from '../../src/ui/ListFilters';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { SUPPLIER_FEEDBACK_KEY } from '../../src/work/keys';

type Tab = 'orders' | 'suppliers';
const VIEWS: { value: OrderView; label: string }[] = [
  { value: 'done', label: 'Feedback given' }, { value: 'unlinked', label: 'Supplier not in list' }, { value: 'all', label: 'All orders' },
];
const EMPTY: Record<OrderView, string> = { waiting: 'No finished order is waiting for feedback', done: 'No feedback given yet', unlinked: 'Every supplier on past orders is in the list', all: 'No past orders with a supplier' };

function OrderCard({ o }: { o: PastOrder }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Order {o.orderNumber}</T>
      <T kind="caption">{formatDay(istDate(new Date(o.date)))}</T>
      {o.suppliers.map((s) => (
        <View key={s.supplierId} style={{ gap: 2 }}>
          <T>{s.name}</T>
          <T kind="caption">{s.items.map((i) => i.what || i.name).join(', ')}</T>
          <Chip label={s.feedback ? `Rated ${s.feedback.score.toFixed(1)} by ${s.feedback.byName}` : s.ready ? 'Waiting for feedback' : 'Not finished yet'} tone={s.feedback ? 'ok' : s.ready ? 'warn' : 'grey'} />
        </View>
      ))}
      {o.unlinked.map((u) => <T key={u.name} kind="small">{u.name} · not in the supplier list, so it cannot be rated yet</T>)}
      {o.suppliers.length ? <Button label="Open" onPress={() => router.push({ pathname: '/supplier-ratings/order/[id]', params: { id: o.id } })} /> : null}
    </Card>
  );
}

function Orders() {
  const [picked, setPicked] = useState('');
  const view = (picked || 'waiting') as OrderView;
  const list = useListFilters(listFilters.supplierOrders());
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIER_FEEDBACK_KEY, 'orders', view, list.query],
    queryFn: ({ pageParam }) => supplierFeedbackApi.orders(view, list.query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  return (
    <>
      <FilterSelect label="Show" allLabel="Waiting for feedback" value={picked} onChange={setPicked} options={VIEWS} />
      <ListFilters list={list} placeholder="Order number" />
      <PagedList query={query} what="Supplier ratings" rowsOf={(p) => p.orders} empty={<Empty icon="star-outline" title={list.narrowed ? 'No order matches' : EMPTY[view]} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((o) => <OrderCard key={o.id} o={o} />)}</View>} />
    </>
  );
}

function SupplierCard({ s }: { s: RatedSupplier }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{s.name}</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <RatingChip rating={s.rating} />
        {s.rating.count ? <Chip label={s.rating.bandLabel} tone="grey" /> : null}
        {!s.active ? <Chip label="Inactive" tone="grey" /> : null}
      </View>
      {s.rating.count ? <T kind="caption">{problemsText(s.rating)}</T> : null}
      <Button label="See history" onPress={() => router.push({ pathname: '/supplier-ratings/[id]', params: { id: s.id } })} />
    </Card>
  );
}

function Suppliers() {
  const list = useListFilters(listFilters.supplierRatings());
  const query = useInfiniteQuery({
    queryKey: [...SUPPLIER_FEEDBACK_KEY, 'suppliers', list.query],
    queryFn: ({ pageParam }) => supplierFeedbackApi.suppliers(list.query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextAfter,
  });
  return (
    <>
      <ListFilters list={list} placeholder="Supplier name" />
      <PagedList query={query} what="Supplier ratings" rowsOf={(p) => p.suppliers} empty={<Empty icon="business-outline" title={list.narrowed ? 'No supplier matches' : 'No suppliers saved yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((s) => <SupplierCard key={s.id} s={s} />)}</View>} />
    </>
  );
}

export default function SupplierRatings() {
  const qc = useQueryClient();
  // Procurement comes to rate orders; the admin comes to read the ratings.
  const [tab, setTab] = useState<Tab>(useAccess().supplierRate ? 'orders' : 'suppliers');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: SUPPLIER_FEEDBACK_KEY }));
  return (
    <Screen {...pull}>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'orders', label: 'Past orders' }, { value: 'suppliers', label: 'Suppliers' }]} />
      {tab === 'orders' ? <Orders /> : <Suppliers />}
      <T kind="caption">Suppliers and customers never see these ratings.</T>
    </Screen>
  );
}
