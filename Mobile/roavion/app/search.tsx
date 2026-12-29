/**
 * Search and filtered listings — one screen for "find me something".
 *
 * It doubles as the results page for a brand, a vehicle or a saved garage,
 * because they are all the same question with a different filter, and the API
 * answers them all through /products.
 *
 * Premium look (2026-11-22): pill search field, product thumbnails in the
 * suggestions, departments as quick picks before typing, skeleton grid while
 * loading, sort/filter as bottom sheets, cards sized to the column.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, ScrollView, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { blockingError, joinPages, nextPageParam } from '../src/net/pages';
import { Ionicons } from '@expo/vector-icons';
import { SizedImage } from '../src/media/SizedImage';
import { fetchCategories, fetchFacets, fetchProducts, fetchSuggestions } from '../src/api/catalogue';
import {
  EMPTY_FILTERS,
  FilterSheet,
  ListingToolbar,
  SortSheet,
  toggleMyCar,
  type Filters,
} from '../src/components/ListingControls';
import { vehicleQuery } from '../src/components/listingRules';
import ProductCard from '../src/components/ProductCard';
import FitsMyCarBar from '../src/components/FitsMyCarBar';
import { GridSkeleton, useGrid } from '../src/components/ProductListing';
import { BrandIconButton } from '../src/components/AppHeader';
import { BrandBackdrop, useLightStatusBar } from '../src/ui/BrandBackdrop';
import { goBack } from '../src/net/leave';
import { useApp } from '../src/store';
import { carName } from '../src/garage/fitment';
import { alpha, colors, font, palette, radius, spacing, type, fs } from '../src/theme';
import { EmptyState, ErrorState, Overline, PressScale, PremiumButton } from '../src/ui';
import { Text } from '../src/ui/selectable';

/** Results per search page. */
const SEARCH_PAGE_SIZE = 40;

type SearchParams = { q?: string; brand?: string; vehicleMake?: string; vehicleModel?: string };

/** A link to another search while this page is already open starts it afresh, instead of keeping the old words. */
export default function SearchScreen() {
  const params = useLocalSearchParams<SearchParams>();
  return <SearchBody key={[params.q, params.brand, params.vehicleMake, params.vehicleModel].join('|')} params={params} />;
}

function SearchBody({ params }: { params: SearchParams }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { garage } = useApp();
  useLightStatusBar();

  const [text, setText] = useState(params.q ?? '');
  const [query, setQuery] = useState(params.q ?? '');
  // Suggestions are for while typing; pressing Search (or picking a term) shows the grid.
  const [typing, setTyping] = useState(!params.q);
  // The same controls the category screen uses: arriving here from the garage
  // or from a department must not present two different filter menus.
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sheet, setSheet] = useState<'none' | 'sort' | 'filter'>('none');
  const input = useRef<TextInputInstance>(null);

  // A filtered listing (brand/vehicle) opens straight to results; a bare search
  // opens with the keyboard up, because that is what the person came to do.
  const filtered = !!(params.brand || params.vehicleMake);
  useEffect(() => {
    if (!filtered && !params.q) setTimeout(() => input.current?.focus(), 350);
  }, [filtered, params.q]);

  // Debounce so a fast typist does not fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setQuery(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const suggestions = useQuery({
    queryKey: ['suggest', query],
    queryFn: () => fetchSuggestions(query),
    enabled: !filtered && query.trim().length >= 2,
  });

  /*
    One query object feeding both the grid and the facet counts, so the numbers
    in the filter always describe the results behind it. The route's own
    brand/vehicle params are the floor: a filter can narrow within them, never
    escape them — arriving from "all BMW parts" must keep showing BMW parts.
  */
  const query_ = useMemo(
    () => ({
      search: query.trim() || undefined,
      brand: filters.brands.length ? filters.brands : params.brand,
      category: filters.categories.length ? filters.categories.join(',') : undefined,
      ...vehicleQuery(filters, garage, { vehicleMake: params.vehicleMake, vehicleModel: params.vehicleModel }),
      sort: filters.sort || undefined,
      rating: filters.ratings.length ? filters.ratings : undefined,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      inStock: filters.inStock || undefined,
    }),
    [query, filters, params.brand, params.vehicleMake, params.vehicleModel, garage],
  );

  // Paged: scrolling to the end loads the next page (it used to stop at 40).
  const results = useInfiniteQuery({
    queryKey: ['search', query_],
    queryFn: ({ pageParam }) => fetchProducts({ ...query_, limit: SEARCH_PAGE_SIZE, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last, all) => nextPageParam(all.length, all.length < last.pages, last.products.length, SEARCH_PAGE_SIZE),
    enabled: filtered || query.trim().length >= 2,
  });

  // Only while the sheet is open — it is a second request per filter change.
  const facets = useQuery({
    queryKey: ['searchFacets', query_],
    queryFn: () => fetchFacets(query_),
    enabled: sheet === 'filter' && (filtered || query.trim().length >= 2),
    staleTime: 60_000,
  });

  // Quick picks before the customer types — real departments, cached from Home/Shop.
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => fetchCategories(), enabled: !filtered });
  const departments = (categories.data ?? []).filter((c) => !c.parentId).slice(0, 12);
  const { col, cols } = useGrid();

  const title = useMemo(() => {
    if (params.brand) return params.brand;
    if (params.vehicleMake) return `${params.vehicleMake}${params.vehicleModel ? ` ${params.vehicleModel}` : ''}`;
    return 'Search';
  }, [params.brand, params.vehicleMake, params.vehicleModel]);

  const showSuggestions = typing && !filtered && !!suggestions.data?.length && text.trim().length >= 2;
  // De-duplicated by id: a product can move across a page boundary between
  // requests (re-priced, restocked) and must not show twice.
  const products = useMemo(
    () => joinPages(results.data?.pages.map((p) => p.products) ?? [], (p) => p.id),
    [results.data],
  );
  const searching = filtered || query.trim().length >= 2;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={s.screen}>
        <View style={[s.header, { paddingTop: insets.top + spacing.sm }]}>
          <BrandBackdrop photo={filtered} />
          <View style={s.searchRow}>
            <BrandIconButton icon="chevron-back" label="Go back" onPress={() => goBack(router)} />
            {filtered ? (
              <View style={s.filterTitle}>
                <Text style={s.filterOver}>{params.brand ? 'Brand' : 'Parts that fit'}</Text>
                <Text style={s.filterTitleText} numberOfLines={1}>{title}</Text>
              </View>
            ) : (
              <View style={s.inputWrap}>
                <Ionicons name="search" size={18} color={colors.green} />
                <TextInput
                  ref={input}
                  value={text}
                  onChangeText={(t) => { setText(t); setTyping(true); }}
                  placeholder="Search parts, brands or your car"
                  placeholderTextColor={colors.muted}
                  style={s.input}
                  returnKeyType="search"
                  onSubmitEditing={() => { setQuery(text); setTyping(false); Keyboard.dismiss(); }}
                  accessibilityLabel="Search products"
                />
                {!!text && (
                  <PressScale onPress={() => setText('')} haptic="selection" hitSlop={8} accessibilityLabel="Clear search">
                    <Ionicons name="close-circle" size={18} color={colors.muted} />
                  </PressScale>
                )}
              </View>
            )}
          </View>
        </View>

        {/* Not on a "parts for <car>" page: that list is already one car's parts. */}
        {searching && !params.vehicleMake && !showSuggestions && (
          <FitsMyCarBar
            on={filters.fitsMyCar && !!garage}
            onToggle={() => setFilters(toggleMyCar)}
          />
        )}

        {searching && !results.isLoading && !results.error && !showSuggestions && (
          <ListingToolbar
            total={results.data?.pages[0]?.total ?? products.length}
            filters={filters}
            onToggleSort={() => setSheet((v) => (v === 'sort' ? 'none' : 'sort'))}
            onToggleFilter={() => setSheet((v) => (v === 'filter' ? 'none' : 'filter'))}
          />
        )}

        {showSuggestions ? (
          <FlatList
            data={suggestions.data ?? []}
            keyExtractor={(x) => x.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.suggestList}
            renderItem={({ item }) => (
              <PressScale
                onPress={() => {
                  Keyboard.dismiss();
                  if (item.type === 'product' && item.slug) router.push(`/product/${item.slug}`);
                  else { setText(item.text); setQuery(item.text); setTyping(false); }
                }}
                haptic="selection"
                scaleTo={0.99}
                style={s.suggestion}
              >
                <View style={s.suggestThumb}>
                  {item.imageUrl ? (
                    <SizedImage uri={item.imageUrl} size={64} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" />
                  ) : (
                    <Ionicons name={item.type === 'product' ? 'cube-outline' : 'search'} size={16} color={colors.green} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.suggestionText} numberOfLines={1}>{item.text}</Text>
                  {!!item.category && <Text style={s.suggestionSub} numberOfLines={1}>{item.category}</Text>}
                </View>
                <Ionicons name="arrow-forward" size={16} color={colors.chrome} />
              </PressScale>
            )}
          />
        ) : results.isLoading ? (
          <ScrollView scrollEnabled={false} contentContainerStyle={{ paddingTop: spacing.lg }}>
            <GridSkeleton />
          </ScrollView>
        ) : blockingError(results) ? (
          <ErrorState error={results.error} onRetry={() => results.refetch()} />
        ) : !searching ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.idle}>
            <Overline>Start here</Overline>
            <Text style={s.idleTitle}>What are you looking for?</Text>
            <Text style={s.idleBody}>Try a part name, a brand, or your car model.</Text>
            {departments.length > 0 && (
              <>
                <Text style={s.group}>Popular departments</Text>
                <View style={s.quick}>
                  {departments.map((c) => (
                    <PressScale key={c.id} onPress={() => router.push(`/category/${c.slug}`)} haptic="selection" style={s.quickChip}>
                      <Text style={s.quickText} numberOfLines={1}>{c.name}</Text>
                    </PressScale>
                  ))}
                </View>
              </>
            )}
          </ScrollView>
        ) : products.length === 0 && filters.fitsMyCar && garage ? (
          <EmptyState
            icon="car-sport-outline"
            title={`Nothing listed for your ${carName(garage)}`}
            body="Parts are matched to the cars they are listed for. Try another word, or see every part."
            action={{ label: 'Show all parts', onPress: () => setFilters((f) => ({ ...f, fitsMyCar: false })) }}
          />
        ) : products.length === 0 ? (
          <EmptyState
            icon="cube-outline"
            title="Nothing matched"
            body="Try a different spelling, or browse by department."
            action={{ label: 'Browse departments', onPress: () => router.push('/(tabs)/shop') }}
          />
        ) : (
          <FlatList
            data={products}
            keyExtractor={(p) => p.id}
            key={`grid-${cols}`}
            numColumns={cols}
            columnWrapperStyle={s.column}
            contentContainerStyle={s.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={6}
            windowSize={7}
            removeClippedSubviews
            renderItem={({ item }) => <ProductCard product={item} width={col} />}
            onEndReachedThreshold={0.6}
            onEndReached={() => {
              if (results.hasNextPage && !results.isFetchingNextPage) void results.fetchNextPage();
            }}
            ListFooterComponent={results.isFetchingNextPage ? <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} /> : results.isFetchNextPageError ? <PremiumButton label="Could not load more. Try again" variant="ghost" onPress={() => results.fetchNextPage()} /> : undefined}
          />
        )}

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
          carLabel={garage ? carName(garage) : null}
          hideVehicle={!!params.vehicleMake}
          onChange={setFilters}
          onClear={() => setFilters(EMPTY_FILTERS)}
          onClose={() => setSheet('none')}
        />
      </View>
    </>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
    marginBottom: spacing.xs,
    borderBottomLeftRadius: radius.xl,
    borderBottomRightRadius: radius.xl,
    overflow: 'hidden',
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    height: 48,
  },
  input: { flex: 1, fontFamily: font.regular, fontSize: fs(15), color: colors.ink, padding: 0 },
  filterTitle: { flex: 1, paddingLeft: spacing.xs },
  filterOver: { ...type.overline, color: alpha(palette.white, 0.82) },
  filterTitleText: { ...type.h1, fontSize: fs(20), lineHeight: fs(26), color: palette.white },

  column: { gap: spacing.md, paddingHorizontal: spacing.lg },
  content: { paddingBottom: spacing.xxl, gap: spacing.md },

  suggestList: { paddingVertical: spacing.sm },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
  },
  suggestThumb: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionText: { fontFamily: font.medium, fontSize: fs(14.5), color: colors.ink },
  suggestionSub: { ...type.caption, marginTop: 1 },

  idle: { padding: spacing.lg, paddingTop: spacing.xl },
  idleTitle: { ...type.display, fontSize: fs(24), lineHeight: fs(30), marginTop: spacing.xs },
  idleBody: { ...type.body, color: colors.muted, marginTop: spacing.xs },
  group: {
    fontFamily: font.bold,
    fontSize: fs(11),
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: colors.steel,
    marginTop: spacing.xxl,
    marginBottom: spacing.md,
  },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  quickChip: {
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  quickText: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink2 },
});
