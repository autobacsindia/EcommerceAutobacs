/**
 * My orders — what was bought, what it cost, and where it is.
 *
 * Status wording mirrors the website so an email, the site and the app never
 * describe the same parcel three different ways.
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { fetchOrders, ORDERS_PAGE_SIZE, type Order } from '../src/api/account';
import { blockingError, joinPages, nextPageParam } from '../src/net/pages';
import { Photo } from '../src/components/ui';
import { colors, elevation, font, inr, radius, spacing, type, fs } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, StaggerIn, PremiumButton } from '../src/ui';
import { useApp } from '../src/store';
import { orderStatus, paymentLabel } from '../src/orders/orderStatus';
import { ORDER_SORTS, ORDER_STATUS_FILTERS, filterOrders, isFiltering, sortOrders, type OrderSort } from '../src/orders/orderSearch';
import { Pressable, Text } from '../src/ui/selectable';

/**
 * One order as a white card: photo of the first item, its name, the order number
 * and date, then status on the left and the amount on the right.
 * Amounts are the order's own stored total (a snapshot), never recomputed.
 */
function OrderRow({ order, onPress }: { order: Order; onPress?: () => void }) {
  const { status, tone } = orderStatus(order.status);
  const when = order.placedAt
    ? new Date(order.placedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const first = order.items[0];
  const more = order.items.length - 1;
  const paid = order.paymentStatus === 'paid';
  const tags = [order.parcelLabel, order.partCancelled ? 'Part cancelled' : '', order.business ? 'Business' : ''].filter(Boolean);

  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && onPress ? s.rowPressed : null]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityHint={onPress ? 'Opens this order' : undefined}
      accessibilityLabel={`Order ${order.code}, ${status.label}, ${inr(order.total)}${paid ? ' paid' : ''}, ${[when, ...tags].join(', ')}`}
    >
      <Photo uri={first?.image ?? ''} style={s.thumb} />
      <View style={s.rowBody}>
        <Text style={s.itemName} numberOfLines={2}>{first?.name ?? 'Order'}</Text>
        <Text style={s.sub} numberOfLines={1}>
          {first ? `Qty ${first.quantity}` : ''}
          {more > 0 ? ` · +${more} more ${more === 1 ? 'item' : 'items'}` : ''}
        </Text>
        <Text style={s.sub} numberOfLines={1}>{[order.code, when].filter(Boolean).join(' · ')}</Text>
        {tags.length ? (
          <View style={s.tags}>
            {tags.map((x) => (
              <View key={x} style={s.tag}>
                <Text style={[s.tagText, x === 'Part cancelled' && { color: colors.red }]}>{x}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={s.rowFoot}>
          <View style={[s.pill, { backgroundColor: tone.bg }]}>
            <View style={[s.pillDot, { backgroundColor: tone.fg }]} />
            <Text style={[s.pillText, { color: tone.fg }]}>{status.label}</Text>
          </View>
          <View style={s.money}>
            <Text style={s.total}>{inr(order.total)}</Text>
            {/* "Paid" only when the server says so. */}
            <Text style={s.paidNote}>{paymentLabel(order.paymentStatus)}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export default function OrdersScreen() {
  const router = useRouter();
  const { customer } = useApp();
  // Paged: a customer with more than one page of orders can scroll to the oldest
  // (it used to stop at the latest 30). Key stays ['orders'] so every existing
  // invalidation still refreshes this list.
  const pages = useInfiniteQuery({
    queryKey: ['orders'],
    queryFn: ({ pageParam, signal }) => fetchOrders(pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last, all) => nextPageParam(all.length, last.hasNext, last.orders.length, ORDERS_PAGE_SIZE),
    enabled: !!customer,
  });
  const orders = {
    ...pages,
    data: pages.data ? joinPages(pages.data.pages.map((p) => p.orders), (o) => o.id) : undefined,
  };
  // Search box + status filter, like the website: over the pages already loaded.
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<OrderSort>('date-desc');
  const all = orders.data;
  const shown = useMemo(() => (all ? sortOrders(filterOrders(all, status, query), sort) : []), [all, status, query, sort]);
  const filtering = isFiltering(status, query);

  if (!customer) {
    return (
      <View style={s.screen}>
        <EmptyState
          icon="receipt-outline"
          title="Sign in to see your orders"
          body="Your order history and tracking live in your account."
          action={{ label: 'Sign in', onPress: () => router.push('/login?next=/orders') }}
        />
      </View>
    );
  }

  if (orders.isLoading) {
    return (
      <View style={s.screen}>
        <ListSkeleton rows={4} thumb={56} />
      </View>
    );
  }

  if (blockingError(pages)) {
    return (
      <View style={s.screen}>
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      </View>
    );
  }

  if (!orders.data?.length) {
    return (
      <View style={s.screen}>
        <EmptyState
          icon="receipt-outline"
          title="No orders yet"
          body="When you place an order it will appear here."
          action={{ label: 'Start shopping', onPress: () => router.push('/(tabs)/shop') }}
        />
      </View>
    );
  }

  const header = (
    <View style={s.filters}>
      <View style={s.search}>
        <Ionicons name="search" size={16} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          style={s.searchInput}
          placeholder="Search by order number or item"
          placeholderTextColor={colors.muted}
          selectionColor={colors.green}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Search your orders"
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipRow} contentContainerStyle={s.chips} keyboardShouldPersistTaps="handled">
        {ORDER_STATUS_FILTERS.map((f) => {
          const on = status === f.value;
          return (
            <Pressable
              key={f.value}
              onPress={() => setStatus(f.value)}
              style={[s.chip, on && s.chipOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text style={[s.chipText, on && s.chipTextOn]}>{f.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chipRow} contentContainerStyle={s.chips} keyboardShouldPersistTaps="handled">
        {ORDER_SORTS.map((x) => {
          const on = sort === x.value;
          return (
            <Pressable
              key={x.value}
              onPress={() => setSort(x.value)}
              style={s.sort}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`Sort: ${x.label}`}
            >
              <Text style={[s.sortText, on && s.sortOn]}>{x.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {sort !== 'date-desc' && pages.hasNextPage ? <Text style={s.paidNote}>Sorting the orders loaded so far. Scroll down to load older ones.</Text> : null}
    </View>
  );

  return (
    <FlatList
      style={s.list}
      data={shown}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      ListEmptyComponent={
        filtering ? (
          <View style={s.noMatch}>
            <Text style={s.noMatchTitle}>No orders match</Text>
            <Text style={s.paidNote}>{pages.hasNextPage ? 'Scroll or clear the search to load older orders.' : 'Try another search or status.'}</Text>
            <Pressable onPress={() => { setQuery(''); setStatus('all'); }} accessibilityRole="button" hitSlop={8}>
              <Text style={s.clear}>Clear filters</Text>
            </Pressable>
          </View>
        ) : undefined
      }
      keyExtractor={(o) => o.id}
      contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}
      showsVerticalScrollIndicator={false}
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
      }}
      ListFooterComponent={pages.isFetchingNextPage ? <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} /> : pages.isFetchNextPageError ? <PremiumButton label="Could not load more. Try again" variant="ghost" onPress={() => pages.fetchNextPage()} /> : undefined}
      refreshControl={
        <RefreshControl refreshing={orders.isRefetching && !pages.isFetchingNextPage} onRefresh={() => { orders.refetch(); }} tintColor={colors.green} colors={[colors.green]} />
      }
      renderItem={({ item, index }) => (
        <StaggerIn index={index}>
          <OrderRow
            order={item}
            onPress={() => router.push({ pathname: '/order/[id]', params: { id: item.id } })}
          />
        </StaggerIn>
      )}
    />
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  list: { flex: 1, backgroundColor: colors.bg },
  row: {
    flexDirection: 'row', gap: spacing.md, padding: spacing.md, marginBottom: spacing.md, alignItems: 'flex-start',
    backgroundColor: colors.card, borderRadius: radius.xl, ...elevation.card,
  },
  rowPressed: { opacity: 0.6 },
  thumb: { width: 84, height: 84, borderRadius: radius.lg },
  rowBody: { flex: 1, gap: 2 },
  rowFoot: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.xs + 2 },
  // Pushed right even when a long status puts it on its own line.
  money: { alignItems: 'flex-end', marginLeft: 'auto' },
  itemName: { fontFamily: font.semibold, fontSize: fs(15), lineHeight: fs(20), color: colors.ink },
  sub: { ...type.small, color: colors.muted },
  total: { fontFamily: font.extrabold, fontSize: fs(17), letterSpacing: -0.3, color: colors.price },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: font.semibold, fontSize: fs(11.5) },
  paidNote: { ...type.caption, color: colors.muted },
  filters: { paddingTop: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 48, paddingHorizontal: spacing.lg,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
  },
  searchInput: { flex: 1, fontFamily: font.regular, fontSize: fs(14), color: colors.ink, paddingVertical: 0 },
  // Runs to the screen edges, so a cut-off chip reads as "swipe for more".
  chipRow: { marginHorizontal: -spacing.lg },
  chips: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  chip: {
    paddingHorizontal: spacing.md, minHeight: 34, justifyContent: 'center', borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
  },
  chipOn: { borderColor: colors.green, backgroundColor: colors.green },
  chipText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.ink2 },
  chipTextOn: { color: colors.white, fontFamily: font.semibold },
  sort: { minHeight: 32, justifyContent: 'center', paddingRight: spacing.sm },
  sortText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.muted },
  sortOn: { fontFamily: font.semibold, color: colors.green },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: 2 },
  tag: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line },
  tagText: { fontFamily: font.medium, fontSize: fs(11), color: colors.ink2 },
  noMatch: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xxl },
  noMatchTitle: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  clear: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.green },
});
