/**
 * Account → Saved reels: every reel this customer bookmarked, newest save first,
 * as a two-column poster grid. Tapping one opens the full-screen viewer on the
 * SAVED list (`source=saved`), so swiping moves through saved reels only.
 *
 * Saves are private and live on the server, so they follow the account across
 * phones. A saved reel that was later taken down simply drops out of the list.
 */
import { useCallback } from 'react';
import { FlatList, RefreshControl, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SizedImage } from '../../src/media/SizedImage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import type { Reel } from '../../src/api/reels';
import { ApiError } from '../../src/api/client';
import { useReelFeed } from '../../src/reels/useReels';
import { useApp } from '../../src/store';
import { alpha, colors, elevation, font, palette, radius, spacing, type, fs } from '../../src/theme';
import { EmptyState, ErrorState, Shimmer, StripeLoader } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';
import { columnsFor } from '../../src/ui/columns';

const GAP = spacing.md;
const REEL_GRID = { min: 2, ideal: 170, gap: GAP, pad: spacing.lg };

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

function Tile({ reel, width, onOpen }: { reel: Reel; width: number; onOpen: () => void }) {
  const poster = reel.posterUrl || reel.product?.image || null;
  // Display only: the server's live price. The cart recomputes everything.
  const price = reel.product ? reel.product.festivalPrice ?? reel.product.price : null;
  return (
    <Pressable
      style={{ width }}
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Play saved reel${reel.product ? `: ${reel.product.title}` : ''}`}
    >
      <View style={[s.thumb, { height: Math.round(width * (16 / 9)) }]}>
        {poster ? (
          <SizedImage uri={poster} size={200} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} cachePolicy="memory-disk" recyclingKey={reel.id} />
        ) : null}
        <LinearGradient colors={[alpha(palette.black, 0), alpha(palette.black, 0.6)]} locations={[0.5, 1]} style={StyleSheet.absoluteFill} />
        <View style={s.thumbTop}>
          <Ionicons name="bookmark" size={16} color={colors.gold} />
        </View>
        <View style={s.thumbBottom}>
          <Ionicons name="play" size={13} color={colors.white} />
          <Text style={s.thumbStat} numberOfLines={1}>{reel.creator.name}</Text>
        </View>
      </View>
      {!!reel.product && <Text style={s.product} numberOfLines={1}>{reel.product.title}</Text>}
      {price != null && <Text style={s.price}>{reel.product?.hasVariants ? `From ${rupees(price)}` : rupees(price)}</Text>}
    </Pressable>
  );
}

function GridSkeleton({ tileWidth }: { tileWidth: number }) {
  return (
    <View style={s.grid}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={{ width: tileWidth, gap: spacing.sm }}>
          <Shimmer width={tileWidth} height={Math.round(tileWidth * (16 / 9))} radius={radius.lg} />
          <Shimmer width="80%" height={12} />
        </View>
      ))}
    </View>
  );
}

function SavedReelsScreenContent() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { customer } = useApp();
  const q = useReelFeed('saved', !!customer);
  const { cols, tile: tileWidth } = columnsFor(width, REEL_GRID);

  // A save or unsave made in the viewer marks this list stale; refresh on return.
  const { refetch, isStale } = q;
  useFocusEffect(
    useCallback(() => {
      if (customer && isStale) void refetch();
    }, [customer, isStale, refetch]),
  );

  if (!customer) {
    return (
      <EmptyState
        icon="bookmark-outline"
        title="Sign in to see your saved reels"
        body="Save any reel with the bookmark button and find it here later."
        action={{ label: 'Sign in', onPress: () => router.push('/login?next=/reels/saved') }}
        style={s.screen}
      />
    );
  }
  if (q.isPending) {
    return (
      <View style={[s.screen, { padding: spacing.lg }]}>
        <GridSkeleton tileWidth={tileWidth} />
      </View>
    );
  }
  if (q.isError && !q.reels.length) {
    return (
      <ErrorState
        error={q.error}
        message={q.error instanceof ApiError ? q.error.message : 'Could not load your saved reels.'}
        onRetry={() => q.refetch()}
        style={s.screen}
      />
    );
  }

  return (
    <FlatList
      style={s.screen}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, flexGrow: 1 }}
      data={q.reels}
      keyExtractor={(r) => r.id}
      // FlatList cannot change its column count in place: a new key when the screen turns or unfolds.
      key={`grid-${cols}`}
      numColumns={cols}
      columnWrapperStyle={{ gap: GAP }}
      ItemSeparatorComponent={() => <View style={{ height: spacing.xl }} />}
      renderItem={({ item }) => (
        <Tile
          reel={item}
          width={tileWidth}
          onOpen={() => router.push({ pathname: '/reels/watch', params: { source: 'saved', start: item.id } })}
        />
      )}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
      onEndReachedThreshold={0.4}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} colors={[colors.green]} />}
      ListEmptyComponent={
        <EmptyState
          icon="bookmark-outline"
          title="No saved reels yet"
          body="Tap the bookmark on any reel to keep it here for later."
          action={{ label: 'Watch reels', onPress: () => router.push('/(tabs)/reels') }}
          style={{ flex: 0, paddingTop: spacing.xxxl }}
        />
      }
      ListFooterComponent={
        q.isFetchingNextPage ? (
          <StripeLoader style={{ marginTop: spacing.xl }} label="Loading more" />
        ) : q.isFetchNextPageError ? (
          <Pressable onPress={() => q.fetchNextPage()} style={{ padding: spacing.lg }} accessibilityRole="button">
            <Text style={[type.small, { textAlign: 'center', color: colors.green }]}>Couldn&apos;t load more. Tap to retry.</Text>
          </Pressable>
        ) : undefined
      }
    />
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, rowGap: spacing.xl },
  thumb: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.carbon, ...elevation.e1 },
  thumbTop: { position: 'absolute', top: spacing.sm, right: spacing.sm },
  thumbBottom: { position: 'absolute', left: spacing.sm, right: spacing.sm, bottom: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: 4 },
  thumbStat: { flex: 1, fontFamily: font.bold, fontSize: fs(12), color: colors.white },
  product: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.sm },
  price: { fontFamily: font.bold, fontSize: fs(13), color: colors.ink, marginTop: 2 },
});

/** Feature switch "Reels" (Developer head, staff panel → Feature switches). */
export default function SavedReelsScreen() {
  return <FeatureScreen feature="reels" name="Reels"><SavedReelsScreenContent /></FeatureScreen>;
}
