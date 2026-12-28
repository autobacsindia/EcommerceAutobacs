/** The Carkart shop: search, filter, open a product. Prices are this buyer's, from the server. */
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage } from '../../src/api';
import { formatPaise } from '../../src/lib/money';
import { shop, type ShopProduct } from '../../src/shop';
import { NO_FILTERS, retryShop, setFilters, shopKeys, useFilters } from '../../src/shop/hooks';
import { MoreFooter, Pill, RowCard, ShopProblem, Thumb } from '../../src/shop/parts';
import { SORTS, stockLabel } from '../../src/shop/words';
import { colors, spacing, themed } from '../../src/theme';
import { Banner, Button, EmptyState, Field, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

export default function Shop() {
  const qc = useQueryClient();
  const filters = useFilters();
  const [text, setText] = useState(filters.q);
  useEffect(() => {
    const t = setTimeout(() => { if (text.trim() !== filters.q) setFilters({ q: text.trim() }); }, 400);
    return () => clearTimeout(t);
  }, [text, filters.q]);
  const key = shopKeys.products(filters);
  const q = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => shop.products(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    retry: retryShop,
  });
  // The list moved on while it was open: start it again instead of showing an error.
  const badCursor = q.isFetchNextPageError && q.error instanceof ApiError && q.error.code === 'BAD_CURSOR';
  useEffect(() => {
    if (badCursor) void qc.resetQueries({ queryKey: shopKeys.products(filters) });
  }, [badCursor, qc, filters]);
  const seen = new Set<string>();
  const items = (q.data?.pages.flatMap((p) => p.products) ?? []).filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  const first = q.data?.pages[0];
  const filtered = !!(filters.q || filters.category || filters.brand || filters.vehicle || filters.inStock);
  const clear = () => { setText(''); setFilters(NO_FILTERS); };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <T kind="display" style={{ fontSize: 26, marginBottom: spacing.sm }}>Carkart shop</T>
        <Field label="Search" value={text} onChangeText={setText} placeholder="Product, brand or part number" maxLength={100} returnKeyType="search" autoCorrect={false} containerStyle={{ marginBottom: spacing.sm }} />
      </View>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
          <Pick label={filters.category?.label ?? 'Category'} on={!!filters.category} onPress={() => router.push({ pathname: '/shop-filter', params: { kind: 'category' } })} />
          <Pick label={filters.brand?.label ?? 'Brand'} on={!!filters.brand} onPress={() => router.push({ pathname: '/shop-filter', params: { kind: 'brand' } })} />
          <Pick label={filters.vehicle?.label ?? 'Vehicle'} on={!!filters.vehicle} onPress={() => router.push({ pathname: '/shop-filter', params: { kind: 'vehicle' } })} />
          <Pick label="In stock" on={filters.inStock} toggle onPress={() => setFilters({ inStock: !filters.inStock })} />
          <Pick label={SORTS.find((s) => s.value === filters.sort)?.label ?? 'Sort'} on={filters.sort !== 'relevance'} onPress={() => router.push({ pathname: '/shop-filter', params: { kind: 'sort' } })} />
        </ScrollView>
      </View>
      {q.isPending || badCursor ? (
        <SkeletonList thumb />
      ) : q.isError && !q.data ? (
        <ShopProblem error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(p) => p.id}
          renderItem={({ item }) => <Row p={item} />}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1, gap: spacing.md }}
          ListHeaderComponent={
            q.isRefetchError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner>
              : first?.closeMatches && items.length ? <Banner>No exact match. These are the closest products.</Banner>
                : undefined
          }
          refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage(); }}
          ListFooterComponent={<MoreFooter loading={q.isFetchingNextPage} failed={q.isFetchNextPageError} onMore={() => void q.fetchNextPage()} />}
          ListEmptyComponent={
            <EmptyState icon="search" title="No products found" body={filtered ? 'Try another word, or clear the filters.' : 'New products will show here.'}
              action={filtered ? <Button label="Clear search and filters" variant="outline" onPress={clear} /> : undefined} />
          }
        />
      )}
    </SafeAreaView>
  );
}

function Pick({ label, on, onPress, toggle }: { label: string; on: boolean; onPress: () => void; toggle?: boolean }) {
  return (
    <Pressable onPress={onPress} style={[styles.pick, on && styles.pickOn]} accessibilityRole={toggle ? 'switch' : 'button'} accessibilityState={toggle ? { checked: on } : undefined} accessibilityLabel={toggle ? label : `Filter: ${label}`}>
      <T kind="small" style={on ? { color: colors.green } : undefined} numberOfLines={1}>{label}</T>
      {toggle ? null : <Ionicons name="chevron-down" size={14} color={on ? colors.green : colors.muted} />}
    </Pressable>
  );
}

function Row({ p }: { p: ShopProduct }) {
  const price = p.askForPrice || p.fromPricePaise === null ? 'Ask for price' : `${p.models.length ? 'From ' : ''}${formatPaise(p.fromPricePaise)}`;
  return (
    <RowCard onPress={() => router.push({ pathname: '/shop-item/[id]', params: { id: p.id } })} label={`${p.name}, ${price}`} style={{ flexDirection: 'row', gap: spacing.md }}>
      <Thumb uri={p.image} />
      <View style={{ flex: 1, gap: 2 }}>
        <T kind="bodyBold" numberOfLines={2}>{p.name}</T>
        <T kind="caption">{[p.brand, p.models.length ? `${p.models.length} models` : p.sku].filter(Boolean).join(' · ')}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ color: colors.green }}>{price}</T>
          <Pill label={stockLabel(p.availability)} />
        </View>
      </View>
    </RowCard>
  );
}

const styles = themed(() => ({
  pick: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40, maxWidth: 200, borderRadius: 99, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: 14 },
  pickOn: { borderColor: colors.green, backgroundColor: colors.greenSoft },
}));
