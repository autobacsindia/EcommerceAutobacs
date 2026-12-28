/**
 * My products: the supplier's own listings, newest change first, cursor-paged
 * (infinite scroll), filterable by status, with the quick In/Low/Out toggle.
 */
import { useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage, type Listing, type ListingStatus, type StockFilter } from '../../src/api';
import { listingsKey } from '../../src/features/listingCache';
import { StatusChip } from '../../src/features/status';
import { StockToggle } from '../../src/features/StockToggle';
import { formatPaise } from '../../src/lib/money';
import { colors, elevation, radius, spacing, themed } from '../../src/theme';
import { Banner, Button, Chips, EmptyState, ErrorState, FadeIn, Field, Logo, SkeletonList, T } from '../../src/ui';
import { useFeatureFlags } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

type Filter = 'all' | ListingStatus;
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'submitted', label: 'Waiting' },
  { value: 'changes_requested', label: 'Needs a fix' },
  { value: 'draft', label: 'Drafts' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
];
const STOCK: { value: 'any' | StockFilter; label: string }[] = [
  { value: 'any', label: 'Any stock' },
  { value: 'low', label: 'Running low' },
  { value: 'out', label: 'None left' },
  { value: 'untracked', label: 'Not counted' },
];
const PAGE = 20;
const STOCK_PILL = {
  ok: { get bg() { return colors.greenSoft; }, get fg() { return colors.green; } },
  low: { get bg() { return colors.goldSoft; }, get fg() { return colors.gold; } },
  out: { get bg() { return colors.redSoft; }, get fg() { return colors.red; } },
} as const;

export default function Products() {
  // Feature switches (Developer head): Scan and Import buttons follow them. Unknown → shown.
  const flags = useFeatureFlags();
  const [filter, setFilter] = useState<Filter>('all');
  const [stockFilter, setStockFilter] = useState<'any' | StockFilter>('any');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  // Search after a short pause in typing, not on every key.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSearch = (v: string) => {
    setText(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSearch(v.trim().slice(0, 60)), 300);
  };
  const status = filter === 'all' ? undefined : filter;
  const stock = stockFilter === 'any' ? undefined : stockFilter;
  const narrowed = filter !== 'all' || !!stock || !!search;

  const q = useInfiniteQuery({
    queryKey: listingsKey(status, search, stock),
    queryFn: ({ pageParam }) => api.listListings({ status, cursor: pageParam, limit: PAGE, q: search || undefined, stock }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  // A refetch that failed while we already show data: keep the data, say it may be old.
  const staleError = q.isError && items.length > 0;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Logo size={34} />
        <View style={{ flex: 1 }} />
        {flags?.scan !== false ? (
          <Pressable onPress={() => router.push('/scan')} hitSlop={8} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Scan a barcode">
            <Ionicons name="barcode-outline" size={24} color={colors.green} />
          </Pressable>
        ) : null}
        {flags?.import !== false ? (
          <Pressable onPress={() => router.push('/import')} hitSlop={8} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Add or update many from a CSV file">
            <Ionicons name="document-text-outline" size={23} color={colors.green} />
          </Pressable>
        ) : null}
      </View>
      <View style={{ paddingHorizontal: spacing.lg }}>
        <T kind="display" style={{ fontSize: 26 }}>
          My products
        </T>
      </View>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <Field
          label="Search"
          value={text}
          onChangeText={onSearch}
          placeholder="Name, SKU, brand, part no. or barcode"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          containerStyle={{ marginBottom: spacing.sm }}
        />
      </View>
      <View style={{ paddingLeft: spacing.lg, gap: spacing.sm, paddingBottom: spacing.md }}>
        <Chips scroll options={FILTERS} value={filter} onChange={setFilter} />
        <Chips scroll options={STOCK} value={stockFilter} onChange={setStockFilter} />
      </View>

      {q.isPending ? (
        <SkeletonList thumb />
      ) : q.isError && !items.length ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(l) => l.id}
          renderItem={({ item, index }) => (
            <FadeIn index={index}>
              <Row listing={item} />
            </FadeIn>
          )}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 110, flexGrow: 1 }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          ListHeaderComponent={staleError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : undefined}
          refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage();
          }}
          ListFooterComponent={
            q.isFetchingNextPage ? (
              <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} />
            ) : q.isFetchNextPageError ? (
              <Button label="Load more" variant="ghost" onPress={() => void q.fetchNextPage()} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="cube-outline"
              title={narrowed ? 'Nothing here' : 'No products yet'}
              body={narrowed ? (search ? `Nothing matches "${search}".` : 'No products match these filters.') : 'Add your first product. Procurement checks it before it goes live.'}
              action={narrowed ? undefined : <Button label="Add a product" icon="add" onPress={() => router.push('/listing/new')} />}
            />
          }
        />
      )}

      <Pressable style={styles.fab} onPress={() => router.push('/listing/new')} accessibilityRole="button" accessibilityLabel="Add a product">
        <Ionicons name="add" size={22} color={colors.onPrimary} />
        <T kind="bodyBold" style={{ color: colors.onPrimary, marginLeft: 6 }}>
          Add product
        </T>
      </Pressable>
    </SafeAreaView>
  );
}

function Row({ listing }: { listing: Listing }) {
  const thumb = listing.images[0]?.url;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/listing/[id]', params: { id: listing.id } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
      accessibilityRole="button"
      accessibilityLabel={listing.title}
    >
      <View style={{ flexDirection: 'row' }}>
        <View style={styles.thumb}>
          {thumb ? (
            <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
          ) : (
            <Ionicons name="image-outline" size={24} color={colors.chrome} />
          )}
        </View>
        <View style={{ flex: 1, marginLeft: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
            <T kind="bodyBold" numberOfLines={2} style={{ flex: 1 }}>
              {listing.title}
            </T>
            {listing.status !== 'withdrawn' ? (
              <Pressable onPress={() => router.push({ pathname: '/quick-edit', params: { id: listing.id } })} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Change price or stock of ${listing.title}`}>
                <Ionicons name="create-outline" size={20} color={colors.green} />
              </Pressable>
            ) : null}
          </View>
          <T kind="small" numberOfLines={1}>
            {[listing.brand, listing.fits].filter(Boolean).join(' · ') || ' '}
          </T>
          <T kind="caption" style={{ color: colors.ink2, marginTop: 4 }}>
            You get {formatPaise(listing.costPaise)} + GST{listing.sku ? `  ·  ${listing.sku}` : ''}
          </T>
          <View style={{ marginTop: 6, flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            <StatusChip status={listing.status} />
            {listing.stock.tracked && listing.stock.state !== 'untracked' ? (
              <View style={[styles.qty, { backgroundColor: STOCK_PILL[listing.stock.state].bg }]}>
                <T kind="caption" style={{ color: STOCK_PILL[listing.stock.state].fg }}>{listing.stock.qty} in stock</T>
              </View>
            ) : null}
          </View>
        </View>
      </View>
      {listing.status === 'changes_requested' && listing.reviewNote ? (
        <T kind="small" style={{ color: colors.gold, marginTop: spacing.sm }} numberOfLines={2}>
          “{listing.reviewNote}”
        </T>
      ) : null}
      {listing.status !== 'rejected' ? (
        <View style={styles.stockRow}>
          <T kind="caption">{listing.status === 'live' ? 'On the website' : 'Website stock, once live'}</T>
          <StockToggle listing={listing} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center' },
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.greenSoft, marginLeft: spacing.sm },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, ...elevation.e1 },
  thumb: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.page, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  qty: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.green,
    borderRadius: radius.lg,
    paddingHorizontal: 18,
    height: 52,
    ...elevation.e2,
  },
}));
