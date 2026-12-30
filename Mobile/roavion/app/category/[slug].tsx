/**
 * One department's products.
 *
 * The grid, its filters and its paging live in ProductListing, shared with the
 * Shop tab — the two show the same thing and must not drift. This screen only
 * resolves the slug to a department and hands over its name and blurb.
 *
 * "offers" is the one special case: Today's Deals is a curated list from
 * /products/offers rather than a category, so it keeps its own simple grid
 * (same premium cards, skeletons while loading).
 */
import { useMemo } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { fetchCategories, fetchOffers } from '../../src/api/catalogue';
import ProductCard from '../../src/components/ProductCard';
import ProductListing, { GridSkeleton, useGrid } from '../../src/components/ProductListing';
import { colors, spacing } from '../../src/theme';
import { EmptyState, ErrorState } from '../../src/ui';
import { blockingError } from '../../src/net/pages';
import { PageHeader } from '../../src/components/PageHeader';
import { useZeroDelivery } from '../../src/product/useProductExtras';

/** Heading for the deals page, in the same shape as a department's. */
function DealsHead({ count }: { count?: number }) {
  return (
    <View style={s.head}>
      <PageHeader overline="Offers" title="Today's deals" subtitle={count != null ? `${count} parts with money off right now` : undefined} />
    </View>
  );
}

/** The department's name while its details load: "roof-top" → "Roof Top". */
const titleFromSlug = (slug: string) => slug.split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Shop';

export default function CategoryScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const deals = slug === 'offers';
  const { col, cols } = useGrid();

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => fetchCategories(),
    enabled: !deals,
  });
  const category = useMemo(
    () => (categories.data ?? []).find((c) => c.slug === slug),
    [categories.data, slug],
  );

  const offers = useQuery({
    queryKey: ['offers', 40],
    queryFn: () => fetchOffers(40),
    enabled: deals,
  });

  const dealIds = useMemo(() => (offers.data ?? []).map((p) => p.id), [offers.data]);
  const zeroDelivery = useZeroDelivery(dealIds);

  if (deals) {
    const products = offers.data ?? [];
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        {offers.isPending ? (
          <ScrollView style={s.screen} scrollEnabled={false}>
            <DealsHead />
            <GridSkeleton />
          </ScrollView>
        ) : blockingError(offers) ? (
          <View style={s.screen}><DealsHead /><ErrorState error={offers.error} onRetry={() => offers.refetch()} /></View>
        ) : products.length === 0 ? (
          <View style={s.screen}><DealsHead /><EmptyState
            icon="pricetag-outline"
            title="No deals right now"
            body="Check back soon — offers change often."
            action={{ label: 'Browse the shop', onPress: () => router.push('/(tabs)/shop') }}
          /></View>
        ) : (
          <FlatList
            style={s.screen}
            data={products}
            keyExtractor={(p) => p.id}
            key={`grid-${cols}`}
            numColumns={cols}
            ListHeaderComponent={<DealsHead count={products.length} />}
            columnWrapperStyle={s.column}
            contentContainerStyle={s.content}
            showsVerticalScrollIndicator={false}
            initialNumToRender={6}
            windowSize={7}
            removeClippedSubviews
            refreshControl={<RefreshControl refreshing={offers.isRefetching} onRefresh={() => void offers.refetch()} tintColor={colors.green} colors={[colors.green]} />}
            extraData={zeroDelivery}
            renderItem={({ item }) => <ProductCard product={item} width={col} zeroDelivery={zeroDelivery.has(item.id)} />}
          />
        )}
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ProductListing
        hero
        overline="Department"
        title={category?.name ?? titleFromSlug(String(slug))}
        blurb={category?.description || undefined}
        categorySlug={String(slug)}
        categoryId={category?.id}
      />
    </>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  head: { paddingBottom: spacing.lg },
  column: { gap: spacing.md, paddingHorizontal: spacing.lg },
  content: { paddingBottom: spacing.xxl, gap: spacing.md },
});
