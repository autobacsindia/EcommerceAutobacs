/** Quotes our sales team is working on, and the orders made from them. Newest first, cursor-paged. */
import { FlatList, RefreshControl, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '../../src/api';
import { formatPaise } from '../../src/lib/money';
import type { OrderSummary, QuoteSummary } from '../../src/shop';
import { useOrders, useQuotes } from '../../src/shop/hooks';
import { MoreFooter, Pill, RowCard, ShopProblem } from '../../src/shop/parts';
import { dayLabel, orderLabel, quoteLabel, type Label } from '../../src/shop/words';
import { colors, spacing } from '../../src/theme';
import { Banner, Chips, EmptyState, SkeletonList, T } from '../../src/ui';

const SHOW = [{ value: 'orders' as const, label: 'Orders' }, { value: 'quotes' as const, label: 'Quotes' }];

export default function Orders() {
  const show = useLocalSearchParams<{ show?: string }>().show === 'quotes' ? 'quotes' : 'orders';
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.md }}>
        <T kind="display" style={{ fontSize: 26 }}>Orders</T>
        <Chips options={SHOW} value={show} onChange={(v) => router.setParams({ show: v })} />
      </View>
      {show === 'quotes' ? <Quotes /> : <OrderList />}
    </SafeAreaView>
  );
}

function Quotes() {
  const q = useQuotes();
  return <List q={q} items={q.data?.pages.flatMap((p) => p.quotes)} empty="When you send an order from your cart, our quote for it shows here."
    row={(x: QuoteSummary) => <Row number={x.number} label={quoteLabel(x.state)} first={x.firstLine} count={x.lineCount} at={x.requestedAt} total={`${x.isEstimate ? 'About ' : ''}${formatPaise(x.totalPaise)}`} onPress={() => router.push({ pathname: '/quote/[id]', params: { id: x.id } })} />} />;
}
function OrderList() {
  const q = useOrders();
  return <List q={q} items={q.data?.pages.flatMap((p) => p.orders)} empty="Orders show here after you accept a quote."
    row={(x: OrderSummary) => <Row number={x.number} label={orderLabel(x.status)} first={x.firstLine} count={x.lineCount} at={x.placedAt} total={formatPaise(x.totalPaise)} onPress={() => router.push({ pathname: '/order/[id]', params: { id: x.id } })} />} />;
}

type Listed = Pick<ReturnType<typeof useOrders>, 'isPending' | 'isError' | 'error' | 'isRefetching' | 'isFetchingNextPage' | 'isFetchNextPageError' | 'hasNextPage'> & { refetch: () => unknown; fetchNextPage: () => unknown };

function List<X extends { id: string }>({ q, items, row, empty }: { q: Listed; items: X[] | undefined; row: (x: X) => React.ReactElement; empty: string }) {
  if (q.isPending) return <SkeletonList />;
  if (!items) return <ShopProblem error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <FlatList
      data={items}
      keyExtractor={(x) => x.id}
      renderItem={({ item }) => row(item)}
      contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1, gap: spacing.md }}
      ListHeaderComponent={q.isError && !q.isFetchNextPageError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : undefined}
      refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage(); }}
      ListFooterComponent={<MoreFooter loading={q.isFetchingNextPage} failed={q.isFetchNextPageError} onMore={() => void q.fetchNextPage()} />}
      ListEmptyComponent={<EmptyState icon="receipt-outline" title="Nothing here yet" body={empty} />}
    />
  );
}

function Row({ number, label, first, count, at, total, onPress }: { number: string; label: Label; first: string; count: number; at: string; total: string; onPress: () => void }) {
  return (
    <RowCard onPress={onPress} label={`${number}, ${label.text}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm }}>
        <T kind="bodyBold">{number}</T>
        <Pill label={label} />
      </View>
      <T numberOfLines={1}>{`${first}${count > 1 ? ` and ${count - 1} more` : ''}`}</T>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T kind="small">{dayLabel(at)}</T>
        <T kind="bodyBold">{total}</T>
      </View>
    </RowCard>
  );
}
