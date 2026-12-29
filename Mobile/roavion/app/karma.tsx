/**
 * Account → Karma Points: the balance and every point earned or spent — the app
 * twin of the website profile's Karma card. Read-only: points are earned and
 * redeemed only inside the server's order pricing.
 */
import { useMemo } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchKarma, fetchKarmaHistory, type KarmaEntry } from '../src/api/loyalty';
import { karmaTypeLabel, karmaValue, signedPoints } from '../src/account/karmaRules';
import { shortDate } from '../src/account/format';
import { SignedIn, accountStyles } from '../src/account/AccountParts';
import { alpha, colors, font, fs, inr, palette, radius, spacing, type } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, StripeLoader } from '../src/ui';
import { BrandBackdrop } from '../src/ui/BrandBackdrop';
import { Text } from '../src/ui/selectable';

export default function KarmaScreen() {
  return (
    <SignedIn next="/karma" title="Sign in to see your Karma Points">
      {() => <KarmaBody />}
    </SignedIn>
  );
}

function KarmaBody() {
  const insets = useSafeAreaInsets();
  const balance = useQuery({ queryKey: ['karma'], queryFn: ({ signal }) => fetchKarma(signal) });
  const history = useInfiniteQuery({
    queryKey: ['karma-history'],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => fetchKarmaHistory(pageParam, signal),
    getNextPageParam: (last) => (last.hasNext ? last.page + 1 : undefined),
  });
  const entries: KarmaEntry[] = useMemo(() => history.data?.pages.flatMap((p) => p.entries) ?? [], [history.data]);

  if (balance.isPending) return <View style={accountStyles.page}><ListSkeleton /></View>;
  if (balance.isError) return <View style={accountStyles.page}><ErrorState error={balance.error} onRetry={() => balance.refetch()} /></View>;
  const k = balance.data;
  if (!k.enabled) {
    return (
      <View style={accountStyles.page}>
        <EmptyState icon="sparkles-outline" title="Karma Points are paused" body="The Karma Points programme is not running right now. Your balance is safe." />
      </View>
    );
  }

  const header = (
    <View>
      <View style={s.hero}>
        <BrandBackdrop photo={false} />
        <View style={s.badge}><Ionicons name="sparkles" size={24} color={colors.gold} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.overline}>KARMA POINTS</Text>
          <Text style={s.balance}>{k.balance.toLocaleString('en-IN')}</Text>
          {k.pointValue > 0 && <Text style={s.value}>≈ {inr(karmaValue(k.balance, k.pointValue))} to spend at checkout</Text>}
        </View>
      </View>
      {k.minRedeemPoints > 0 && (
        <Text style={s.hint}>
          Use them at checkout once you have {k.minRedeemPoints.toLocaleString('en-IN')} points
          {k.redeemMaxPercent > 0 ? `, for up to ${k.redeemMaxPercent}% of an order` : ''}. The final amount is worked out when you place the order.
        </Text>
      )}
      <Text style={s.section}>HISTORY</Text>
      {history.isError && !entries.length ? <ErrorState error={history.error} onRetry={() => history.refetch()} /> : null}
    </View>
  );

  return (
    <FlatList
      style={accountStyles.page}
      data={entries}
      keyExtractor={(e) => e.id}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl }}
      ListHeaderComponent={header}
      ListEmptyComponent={
        history.isPending ? <StripeLoader /> : history.isError ? undefined : <Text style={s.empty}>No Karma activity yet. You earn points on delivered orders.</Text>
      }
      ListFooterComponent={history.isFetchingNextPage ? <StripeLoader /> : undefined}
      onEndReached={() => history.hasNextPage && !history.isFetchingNextPage && history.fetchNextPage()}
      onEndReachedThreshold={0.5}
      refreshControl={
        <RefreshControl
          refreshing={(balance.isRefetching || history.isRefetching) && !history.isFetchingNextPage}
          onRefresh={() => { balance.refetch(); history.refetch(); }}
          tintColor={colors.green}
        />
      }
      renderItem={({ item, index }) => (
        <View style={[s.row, index === 0 && s.rowFirst, index === entries.length - 1 && s.rowLast]}>
          <View style={{ flex: 1 }}>
            <Text style={s.type}>{karmaTypeLabel(item.type)}</Text>
            {item.description ? <Text style={s.desc} numberOfLines={2}>{item.description}</Text> : null}
            <Text style={s.date}>{shortDate(item.at)}</Text>
          </View>
          <Text style={[s.points, { color: item.points >= 0 ? colors.green : colors.red }]}>{signedPoints(item.points)}</Text>
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, padding: spacing.xl, borderRadius: radius.xl, overflow: 'hidden' },
  badge: { width: 56, height: 56, borderRadius: 28, backgroundColor: alpha(palette.white, 0.12), alignItems: 'center', justifyContent: 'center' },
  overline: { ...type.overline, color: alpha(palette.white, 0.8) },
  balance: { fontFamily: font.extrabold, fontSize: fs(34), lineHeight: fs(40), color: palette.white },
  value: { ...type.small, color: alpha(palette.white, 0.86) },
  hint: { ...type.small, color: colors.muted, marginTop: spacing.md },
  section: { ...type.overline, color: colors.muted, marginTop: spacing.xl, marginBottom: spacing.sm, marginLeft: 4 },
  empty: { ...type.body, color: colors.muted, textAlign: 'center', marginTop: spacing.lg },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.card, padding: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line,
  },
  rowFirst: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  rowLast: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16, borderBottomWidth: 0 },
  type: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  desc: { ...type.small, color: colors.ink2, marginTop: 2 },
  date: { ...type.caption, color: colors.muted, marginTop: 2 },
  points: { fontFamily: font.bold, fontSize: fs(15) },
});
