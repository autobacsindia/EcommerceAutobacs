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
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { fetchCategories, fetchOffers } from '../../src/api/catalogue';
import ProductCard from '../../src/components/ProductCard';
import ProductListing, { GridSkeleton, useGrid } from '../../src/components/ProductListing';
import { colors, spacing, type } from '../../src/theme';
import { EmptyState, ErrorState, Overline } from '../../src/ui';
import { blockingError } from '../../src/net/pages';
import { Text } from '../../src/ui/selectable';

/** Heading for the deals page, in the same shape as a department's. */
function DealsHead({ count }: { count?: number }) {
  return (
    <View style={s.head}>
      <Overline>Limited time</Overline>
      <Text style={type.h1}>Today&apos;s deals</Text>
      {count != null && <Text style={s.count}>{count} offers</Text>}
    </View>
  );
}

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

  if (deals) {
    const products = offers.data ?? [];
    return (
      <>
        {/* The page shows its own large title; the bar keeps only the back button. */}
        <Stack.Screen options={{ title: '' }} />
        {offers.isPending ? (
          <ScrollView style={s.screen} scrollEnabled={false}>
            <DealsHead />
            <GridSkeleton />
          </ScrollView>
        ) : blockingError(offers) ? (
          <ErrorState error={offers.error} onRetry={() => offers.refetch()} style={s.screen} />
        ) : products.length === 0 ? (
          <EmptyState
            icon="pricetag-outline"
            title="No deals right now"
            body="Check back soon — offers change often."
            action={{ label: 'Browse the shop', onPress: () => router.push('/(tabs)/shop') }}
            style={s.screen}
          />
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
            renderItem={({ item }) => <ProductCard product={item} width={col} />}
          />
        )}
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <ProductListing
        overline="Department"
        title={category?.name ?? 'Shop'}
        blurb={category?.description || undefined}
        categorySlug={String(slug)}
      />
    </>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.screen },
  head: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.lg, gap: 4 },
  count: { ...type.small },
  column: { gap: spacing.md, paddingHorizontal: spacing.lg },
  content: { paddingBottom: spacing.xxl, gap: spacing.md },
});
