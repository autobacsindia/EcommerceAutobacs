/**
 * The product grid, with its filters, paging and header. One implementation,
 * used by the Shop tab and by every department page.
 *
 * ── Why it is shared ────────────────────────────────────────────────────────
 * Shop and a department show the same thing — a filtered grid of products —
 * and the only differences are which category is pinned and whether the
 * department chips are offered. Keeping two copies is how the sort menu ends
 * up in one place and not the other, which is exactly what happened before:
 * search had sort, the department page had nothing, and the two drifted for
 * weeks without anyone noticing.
 *
 * ── The header ──────────────────────────────────────────────────────────────
 * It mirrors the website's listing page at 375dp: the department name as a
 * Montserrat h1, one line of description, the department chips, then the
 * controls. The app used to open straight onto a toolbar on grey, which told
 * the customer nothing about where they had landed.
 *
 * ── Premium look (2026-11-22) ────────────────────────────────────────────────
 * Optional pinned `stickyTop` (Shop's search bar stays put while the grid
 * scrolls), skeleton grid on first load instead of a spinner, sort/filter as
 * bottom sheets, ink department chips, cards sized to the column exactly.
 *
 * Everything shown is a value the server sent. This component never computes a
 * price, a discount or a count of its own.
 */
import { useMemo, useRef, useState } from 'react';
import { Animated, FlatList, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  fetchFacets,
  fetchProducts,
  type Category,
  type Product,
} from '../api/catalogue';
import ProductCard from './ProductCard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusScrim } from '../ui/BrandBackdrop';
import { PageHeader } from './PageHeader';
import FitsMyCarBar from './FitsMyCarBar';
import ScrollTopButton from './ScrollTopButton';
import {
  EMPTY_FILTERS,
  FilterSheet,
  ListingToolbar,
  SortSheet,
  activeFilterCount,
  toggleMyCar,
  type Filters,
} from './ListingControls';
import { vehicleQuery } from './listingRules';
import { useHeaderScroll, useScrollToTop } from './useHeaderScroll';
import { useApp } from '../store';
import { colors, font, spacing, type, fs } from '../theme';
import { EmptyState, ErrorState, Overline, PressScale, ProductCardSkeleton, Shimmer, StripeLoader } from '../ui';
import { blockingError, joinPages } from '../net/pages';
import { useZeroDelivery } from '../product/useProductExtras';
import { Pressable, Text } from '../ui/selectable';

const PAGE_SIZE = 20;

const GAP = spacing.md;

/** Columns for a product grid: 2 on phones, 3 on small tablets, 4 on large ones. */
export function gridColumnsFor(width: number): number {
  return width >= 900 ? 4 : width >= 600 ? 3 : 2;
}

/** Column count and the width of one column at the current window size. */
export function useGrid() {
  const { width } = useWindowDimensions();
  const cols = gridColumnsFor(width);
  return { cols, col: Math.floor((width - spacing.lg * 2 - GAP * (cols - 1)) / cols) };
}

/** Width of one grid column at the current window size. */
export function useGridColumn() {
  return useGrid().col;
}

/** First-load placeholder: two columns of card skeletons. */
export function GridSkeleton({ count = 6 }: { count?: number }) {
  const col = useGridColumn();
  return (
    <View style={s.skelGrid}>
      {Array.from({ length: count }, (_, i) => (
        <ProductCardSkeleton key={i} width={col} />
      ))}
    </View>
  );
}

export default function ProductListing({
  stickyTop,
  overline,
  topSlot,
  title,
  blurb,
  categorySlug,
  categoryId,
  brandName,
  chips,
  onPickChip,
  hero = false,
}: {
  /** Pinned above the list (does not scroll) — Shop's search bar. */
  stickyTop?: React.ReactNode;
  /** Small caps line above the title ("Department"). */
  overline?: string;
  /**
   * Rendered above the page title, INSIDE the scroll view — so a screen can
   * put the app header here and have it scroll away with the content, exactly
   * as the website's does, instead of pinning it over the grid.
   */
  topSlot?: React.ReactNode;
  title: string;
  blurb?: string;
  /** Pins the listing to one department. Undefined means the whole catalogue. */
  categorySlug?: string;
  /** The same department's id, once known: the filter then offers its sub-departments. */
  categoryId?: string;
  /** Pins the listing to one brand (the brand page). */
  brandName?: string;
  /** Department chips, when the screen offers switching. */
  chips?: Category[];
  onPickChip?: (slug: string | null) => void;
  /** The full photo header (department and brand pages); `topSlot` then sits under it. */
  hero?: boolean;
}) {
  const router = useRouter();
  const { garage } = useApp();
  const insets = useSafeAreaInsets();

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sheet, setSheet] = useState<'none' | 'sort' | 'filter'>('none');

  const { col, cols } = useGrid();
  const grid = useRef<FlatList<Product>>(null);
  const { onScroll, showTop } = useHeaderScroll(0);
  const scrollToTop = useScrollToTop(grid);

  const carLabel = garage ? `${garage.make}${garage.model ? ` ${garage.model}` : ''}` : null;

  /*
    ONE query object for both requests. /products/facets takes the same
    parameters as /products, so building it once is what guarantees the counts
    in the filter describe the grid behind it rather than some other result set.
  */
  const query = useMemo(
    () => ({
      // A picked sub-department takes the page's department's place (it is inside it).
      category: filters.categories.length ? filters.categories.join(',') : categorySlug,
      sort: filters.sort || undefined,
      brand: brandName ? [brandName] : filters.brands.length ? filters.brands : undefined,
      rating: filters.ratings.length ? filters.ratings : undefined,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      inStock: filters.inStock || undefined,
      ...vehicleQuery(filters, garage),
    }),
    [categorySlug, brandName, filters, garage],
  );

  // Only fetched while the sheet is open: it is a second request per filter
  // change, and nobody needs counts they cannot see.
  const facets = useQuery({
    queryKey: ['facets', query],
    queryFn: () => fetchFacets(query),
    enabled: sheet === 'filter',
    staleTime: 60_000,
  });

  const listing = useInfiniteQuery({
    // The filters are part of the key: changing one starts a new list rather
    // than appending filtered pages onto unfiltered ones.
    queryKey: ['listing', query],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => fetchProducts({ ...query, page: pageParam, limit: PAGE_SIZE }),
    // `pages` is authoritative. Stopping on a short page would end the list
    // early whenever a filter happens to return a partial final page.
    getNextPageParam: (last, all) => (all.length < (last.pages ?? 1) ? all.length + 1 : undefined),
    // A filter/sort change keeps the current grid on screen (dimmed) until the
    // new results land, instead of unmounting the list and jumping to the top.
    placeholderData: keepPreviousData,
  });
  const refreshing = listing.isPlaceholderData;
  const loadMore = listing.fetchNextPage;
  const moreFailed = listing.isFetchNextPageError;
  /** Pull-to-refresh in progress (separate from the dimmed filter-change state). */
  const [pulling, setPulling] = useState(false);
  const onPull = async () => {
    setPulling(true);
    try {
      await listing.refetch();
    } finally {
      setPulling(false);
    }
  };

  // De-duplicated by id: on page-number paging a product that changes between
  // two page loads (re-priced, restocked) can appear on both pages. One copy.
  const products = useMemo(
    () => joinPages((listing.data?.pages ?? []).map((p) => p.products), (p) => p.id),
    [listing.data],
  );
  const total = listing.data?.pages?.[0]?.total ?? products.length;
  // ₹0-delivery ribbons: one request for the loaded grid, none outside the offer.
  const productIds = useMemo(() => products.map((p) => p.id), [products]);
  const zeroDelivery = useZeroDelivery(productIds);
  const filtered = activeFilterCount(filters) > 0 || !!filters.sort;

  /** Another department: sub-departments picked in the old one no longer apply. */
  const pickChip = (slug: string | null) => {
    setFilters((f) => (f.categories.length ? { ...f, categories: [] } : f));
    onPickChip?.(slug);
  };

  const fitsBar = (
    <FitsMyCarBar
      on={filters.fitsMyCar && !!garage}
      onToggle={() => setFilters(toggleMyCar)}
      style={hero && s.overlap}
    />
  );
  /** Title block: the photo band with the car card riding its edge, or a plain heading (Shop). */
  const top = hero ? (
    <>
      <PageHeader overline={overline} title={title} subtitle={blurb} overlap />
      {fitsBar}
      {topSlot}
    </>
  ) : (
    <>
      {topSlot}
      <View style={s.pageHead}>
        {!!overline && <Overline>{overline}</Overline>}
        <Text style={s.pageTitle}>{title}</Text>
        {!!blurb && <Text style={s.pageBlurb} numberOfLines={2}>{blurb}</Text>}
      </View>
    </>
  );

  // The whole header scrolls with the grid, so the products get the screen.
  const header = (
    <View>
      {top}

      {!!chips?.length && (
        <Animated.ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.chipRow}
        >
          <PressScale
            onPress={() => pickChip(null)}
            haptic="selection"
            style={[s.chip, !categorySlug && s.chipOn]}
            accessibilityState={{ selected: !categorySlug }}
          >
            <Text style={[s.chipText, !categorySlug && s.chipTextOn]}>All</Text>
          </PressScale>
          {chips.map((c) => {
            const on = c.slug === categorySlug;
            return (
              <PressScale
                key={c.id}
                onPress={() => pickChip(c.slug)}
                haptic="selection"
                style={[s.chip, on && s.chipOn]}
                accessibilityState={{ selected: on }}
              >
                <Text style={[s.chipText, on && s.chipTextOn]}>{c.name}</Text>
              </PressScale>
            );
          })}
        </Animated.ScrollView>
      )}

      {hero ? null : fitsBar}

      {refreshing && (
        <View style={s.updating}>
          <StripeLoader size="sm" label="Updating results" />
        </View>
      )}
      <ListingToolbar
        total={total}
        filters={filters}
        onToggleSort={() => setSheet((v) => (v === 'sort' ? 'none' : 'sort'))}
        onToggleFilter={() => setSheet((v) => (v === 'filter' ? 'none' : 'filter'))}
      />

    </View>
  );

  // Modals: rendered once, outside the list, so opening one never shifts the grid.
  const sheets = (
    <>
      <SortSheet
        visible={sheet === 'sort'}
        sort={filters.sort}
        onPick={(key) => { setFilters((f) => ({ ...f, sort: key })); setSheet('none'); }}
        onClose={() => setSheet('none')}
      />
      <FilterSheet
        visible={sheet === 'filter'}
        filters={filters}
        facets={facets.data ?? null}
        carLabel={carLabel}
        scopeCategoryId={categoryId}
        onChange={setFilters}
        onClear={() => setFilters(EMPTY_FILTERS)}
        onClose={() => setSheet('none')}
      />
    </>
  );

  // Only the FIRST load shows skeletons. A filter change keeps the grid on
  // screen and swaps it when the new page lands, so the screen never flashes
  // empty under the customer's thumb.
  if (listing.isPending || blockingError(listing)) {
    return (
      <View style={s.screen}>
        {stickyTop}
        <Animated.ScrollView showsVerticalScrollIndicator={false} scrollEnabled={!listing.isPending}>
          {top}
          {listing.isPending ? (
            <>
              <View style={s.skelBar}>
                <Shimmer width={90} height={12} />
                <Shimmer width={150} height={36} radius={18} />
              </View>
              <GridSkeleton />
            </>
          ) : (
            <ErrorState error={listing.error} onRetry={() => listing.refetch()} />
          )}
        </Animated.ScrollView>
      </View>
    );
  }

  return (
    <View style={s.screen}>
      {stickyTop}
      <Animated.FlatList
        ref={grid}
        style={refreshing && s.dim}
        onScroll={onScroll}
        scrollEventThrottle={16}
        data={products}
        keyExtractor={(p: Product) => p.id}
        key={`grid-${cols}`}
        numColumns={cols}
        columnWrapperStyle={s.column}
        contentContainerStyle={s.content}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={7}
        removeClippedSubviews
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.green} colors={[colors.green]} />}
        ListHeaderComponent={header}
        ListEmptyComponent={
          filters.fitsMyCar && carLabel ? (
            <EmptyState
              icon="car-sport-outline"
              title={`Nothing listed for your ${carLabel} here`}
              body="Parts are matched to the cars they are listed for. Try another department, or see every part."
              action={{ label: 'Show all parts', onPress: () => setFilters((f) => ({ ...f, fitsMyCar: false })) }}
            />
          ) : (
          <EmptyState
            icon="cube-outline"
            title={filtered ? 'Nothing matches those filters' : 'Nothing here yet'}
            body={
              filtered
                ? 'Try a wider price range, or clear the filters.'
                : 'There are no products here at the moment.'
            }
            action={
              filtered
                ? { label: 'Clear filters', onPress: () => setFilters(EMPTY_FILTERS) }
                : { label: 'Browse departments', onPress: () => router.push('/(tabs)/shop') }
            }
          />
          )
        }
        // Half a screen early, so the next page is usually already there.
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (listing.hasNextPage && !listing.isFetchingNextPage) listing.fetchNextPage();
        }}
        ListFooterComponent={
          listing.isFetchingNextPage ? (
            <View style={s.footer}><StripeLoader /></View>
          ) : moreFailed ? (
            // A failed next page used to just stop the list with no word.
            <Pressable
              style={s.footer}
              onPress={() => loadMore()}
              accessibilityRole="button"
              accessibilityLabel="Could not load more products. Tap to try again."
            >
              <Text style={s.end}>Couldn&apos;t load more · <Text style={s.retryMore}>Try again</Text></Text>
            </Pressable>
          ) : products.length >= total && total > PAGE_SIZE ? (
            <Text style={s.end}>That&apos;s all {total} products</Text>
          ) : undefined
        }
        renderItem={({ item }: { item: Product }) => <ProductCard product={item} width={col} zeroDelivery={zeroDelivery.has(item.id)} />}
        extraData={zeroDelivery}
      />

      {sheets}

      <ScrollTopButton visible={showTop} onPress={scrollToTop} />
      {hero ? <StatusScrim height={insets.top} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  overlap: { marginTop: -34 },

  pageHead: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, gap: 4 },
  column: { gap: GAP, paddingHorizontal: spacing.lg },
  content: { paddingBottom: spacing.xxl, gap: GAP },
  skelGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: spacing.lg },
  skelBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  // Montserrat 700 at 23/28 with -0.23 tracking — the site's own page h1.
  pageTitle: { ...type.h1 },
  pageBlurb: { ...type.body, fontSize: fs(14), lineHeight: fs(20) },

  chipRow: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm },
  chip: {
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  // WhatsApp-style selected chip: soft green tint, green bold label.
  chipOn: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  chipText: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink2 },
  chipTextOn: { fontFamily: font.bold, color: colors.green },

  footer: { paddingVertical: spacing.xl },
  retryMore: { color: colors.green, fontFamily: font.bold },
  dim: { opacity: 0.55 },
  updating: { alignItems: 'center', paddingTop: spacing.md },
  end: {
    textAlign: 'center',
    paddingVertical: spacing.xl,
    fontFamily: font.regular,
    fontSize: fs(13),
    color: colors.muted,
  },
});
