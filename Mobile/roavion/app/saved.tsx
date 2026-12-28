/**
 * Account → Saved items: every product the customer hearted on a product page.
 *
 * Signed in, this is the account's wishlist — the same list as the website's
 * /wishlist page; signed out, the hearts live on this phone
 * (src/product/useSaved.ts). The products are
 * fetched live, a page at a time, so the price and stock shown are always the
 * server's current ones. A product that was removed from the shop drops out of
 * the list on its own.
 */
import { useEffect, useMemo } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import ProductCard from '../src/components/ProductCard';
import { fetchProductsByIds, type Product } from '../src/api/catalogue';
import { useSavedIds } from '../src/product/useSaved';
import { colors, font, spacing, fs } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PressScale, StripeLoader } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Text } from '../src/ui/selectable';

const PAGE = 8;

function SavedItemsScreenContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { ids, account, error, retry, remove, prune } = useSavedIds();
  const key = useMemo(() => (ids ?? []).join(','), [ids]);

  const q = useInfiniteQuery({
    queryKey: ['saved-products', key],
    enabled: ids !== null && ids.length > 0,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fetchProductsByIds((ids ?? []).slice(pageParam, pageParam + PAGE), signal),
    getNextPageParam: (_last, pages) => {
      const next = pages.length * PAGE;
      return next < (ids?.length ?? 0) ? next : undefined;
    },
  });

  const products: Product[] = useMemo(() => q.data?.pages.flatMap((p) => p.products) ?? [], [q.data]);
  const gone = useMemo(() => q.data?.pages.flatMap((p) => p.gone) ?? [], [q.data]);
  useEffect(() => {
    if (gone.length) prune(gone);
  }, [gone, prune]);

  if (error) {
    return <View style={s.screen}><ErrorState error={error} onRetry={() => { void retry(); }} /></View>;
  }
  if (ids === null || (ids.length > 0 && q.isPending)) {
    return <View style={s.screen}><ListSkeleton /></View>;
  }
  if (ids.length === 0) {
    return (
      <View style={s.screen}>
        <EmptyState
          icon="heart-outline"
          title="Nothing saved yet"
          body={account
            ? 'Tap the heart on any product to keep it here. Your saved items also show on the website when you sign in there.'
            : 'Tap the heart on any product to keep it here for later. Sign in to keep them with your account.'}
          action={{ label: 'Browse the shop', onPress: () => router.push('/shop') }}
        />
      </View>
    );
  }
  if (q.isError && !products.length) {
    return <View style={s.screen}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;
  }

  return (
    <FlatList
      style={s.screen}
      data={products}
      keyExtractor={(p) => p.id}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, gap: spacing.md }}
      refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => { q.refetch(); }} tintColor={colors.green} />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={
        <Text style={s.count}>
          {ids.length} saved {ids.length === 1 ? 'item' : 'items'}{account ? ' · with your account' : ' · on this phone'}
        </Text>
      }
      ListFooterComponent={q.isFetchingNextPage ? <StripeLoader /> : undefined}
      renderItem={({ item }) => (
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <ProductCard product={item} variant="row" />
          </View>
          <PressScale
            onPress={() => remove(item.id)}
            haptic="selection"
            hitSlop={8}
            style={s.remove}
            accessibilityLabel={`Remove ${item.name} from saved items`}
          >
            <Ionicons name="heart-dislike-outline" size={18} color={colors.muted} />
          </PressScale>
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  count: { fontFamily: font.semibold, fontSize: fs(13), color: colors.muted, marginBottom: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  remove: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
});

/** Feature switch "Saved items" (Developer head, staff panel → Feature switches). */
export default function SavedItemsScreen() {
  return <FeatureScreen feature="saved" name="Saved items"><SavedItemsScreenContent /></FeatureScreen>;
}
