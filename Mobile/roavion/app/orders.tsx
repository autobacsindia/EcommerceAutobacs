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
import { colors, font, inr, radius, spacing, type, fs } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, StaggerIn, PremiumButton } from '../src/ui';
import { useApp } from '../src/store';
import { orderStatus, paymentLabel } from '../src/orders/orderStatus';
import { ORDER_STATUS_FILTERS, filterOrders, isFiltering } from '../src/orders/orderSearch';
import { Pressable, Text } from '../src/ui/selectable';

/**
 * One order as a WhatsApp-style chat row: round photo of the first item, the
 * item name, grey order number + status, and the date / amount on the right.
 * Amounts are the order's own stored total (a snapshot), never recomputed.
 */
function OrderRow({ order, last, onPress }: { order: Order; last: boolean; onPress?: () => void }) {
  const { status, tone } = orderStatus(order.status);
  const when = order.placedAt
    ? new Date(order.placedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '';
  const first = order.items[0];
  const more = order.items.length - 1;
  const paid = order.paymentStatus === 'paid';

  return (
    <Pressable
      style={({ pressed }) => [s.row, !last && s.rowDivider, pressed && onPress ? s.rowPressed : null]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityHint={onPress ? 'Opens this order' : undefined}
      accessibilityLabel={`Order ${order.code}, ${status.label}, ${inr(order.total)}${paid ? ' paid' : ''}, ${when}`}
    >
      <Photo uri={first?.image ?? ''} style={s.thumb} />
      <View style={s.rowBody}>
        <View style={s.rowTop}>
          <Text style={s.itemName} numberOfLines={1}>{first?.name ?? 'Order'}</Text>
          <Text style={s.when}>{when}</Text>
        </View>
        <View style={s.rowTop}>
          <Text style={s.sub} numberOfLines={1}>
            {order.code}
            {more > 0 ? ` · +${more} more` : ''}
            {first ? ` · Qty ${first.quantity}` : ''}
          </Text>
          <Text style={s.total}>{inr(order.total)}</Text>
        </View>
        <View style={s.rowTop}>
          <View style={[s.pill, { backgroundColor: tone.bg }]}>
            <View style={[s.pillDot, { backgroundColor: tone.fg }]} />
            <Text style={[s.pillText, { color: tone.fg }]}>{status.label}</Text>
          </View>
          {/* "Paid" only when the server says so. */}
          <Text style={s.paidNote}>{paymentLabel(order.paymentStatus)}</Text>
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
  const all = orders.data;
  const shown = useMemo(() => (all ? filterOrders(all, status, query) : []), [all, status, query]);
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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips} keyboardShouldPersistTaps="handled">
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
            last={index === shown.length - 1}
            onPress={() => router.push({ pathname: '/order/[id]', params: { id: item.id } })}
          />
        </StaggerIn>
      )}
    />
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  list: { flex: 1, backgroundColor: colors.card },
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md, alignItems: 'flex-start' },
  rowPressed: { opacity: 0.6 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  thumb: { width: 52, height: 52, borderRadius: 26, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  rowBody: { flex: 1, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  itemName: { flex: 1, fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  when: { ...type.caption, color: colors.muted },
  sub: { flex: 1, ...type.small, color: colors.muted },
  total: { fontFamily: font.heading, fontSize: fs(15), color: colors.ink },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: font.semibold, fontSize: fs(11.5) },
  paidNote: { ...type.caption, color: colors.muted },
  filters: { paddingTop: spacing.md, paddingBottom: spacing.sm, gap: spacing.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, height: 44, paddingHorizontal: spacing.md,
    borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
  },
  searchInput: { flex: 1, fontFamily: font.regular, fontSize: fs(14), color: colors.ink, paddingVertical: 0 },
  chips: { gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md, minHeight: 34, justifyContent: 'center', borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
  },
  chipOn: { borderColor: colors.green, backgroundColor: colors.greenFaint },
  chipText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.ink2 },
  chipTextOn: { color: colors.green, fontFamily: font.semibold },
  noMatch: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xxl },
  noMatchTitle: { fontFamily: font.semibold, fontSize: fs(15), color: colors.ink },
  clear: { fontFamily: font.semibold, fontSize: fs(13.5), color: colors.green },
});
