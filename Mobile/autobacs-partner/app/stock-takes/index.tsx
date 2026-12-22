/**
 * Stock takes: count a godown over an hour or a few days, then see what was short.
 * One open take per godown, shared by every phone on the account.
 */
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { shortDate } from '../../src/features/enquiry';
import { MAIN } from '../../src/features/godowns';
import { takesRoot } from '../../src/features/listingCache';
import { takeSummary } from '../../src/features/stockTake';
import { GodownChips } from '../../src/features/StockPickers';
import { FeatureScreen } from '../../src/featureFlags';
import { colors, spacing } from '../../src/theme';
import { Banner, Button, Card, EmptyState, ErrorState, SkeletonList, T } from '../../src/ui';
import { PressableScale } from '../../src/ui/motion';

const openTake = (id: string) => router.push({ pathname: '/stock-takes/[id]', params: { id } });

function StockTakes() {
  const qc = useQueryClient();
  const [godown, setGodown] = useState(MAIN);
  const q = useInfiniteQuery({
    queryKey: [...takesRoot, 'list'],
    queryFn: ({ pageParam }) => api.listStockTakes({ cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const start = useMutation({
    mutationFn: () => api.startStockTake(godown),
    onSuccess: (t) => { void qc.invalidateQueries({ queryKey: takesRoot }); openTake(t.id); },
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const open = items.find((t) => t.status === 'open' && t.godownId === godown);
  return (
    <FlatList
      data={items}
      keyExtractor={(t) => t.id}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      ListHeaderComponent={
        <Card style={{ gap: spacing.sm }}>
          <T kind="small">Walk the shelves and count. Each count corrects your stock at once. At the end you see what was short or over.</T>
          <GodownChips label="Godown" value={godown} onChange={setGodown} />
          {start.isError ? <Banner tone="error">{errorMessage(start.error)}</Banner> : null}
          <Button label={open ? 'Carry on with the open one' : 'Start a stock take'} icon="clipboard-outline" loading={start.isPending} onPress={() => start.mutate()} />
        </Card>
      }
      renderItem={({ item: t }) => (
        <PressableScale onPress={() => openTake(t.id)} accessibilityRole="button" accessibilityLabel={`Stock take at ${t.godownName}`}>
          <Card style={{ gap: 2 }}>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <T kind="bodyBold" style={{ flex: 1 }}>{t.godownName}</T>
              <T kind="caption" style={{ color: t.status === 'open' ? colors.gold : colors.green }}>{t.status === 'open' ? 'Open' : 'Finished'}</T>
            </View>
            <T kind="caption">
              {t.startedAt ? shortDate(t.startedAt) : ''}{t.totals ? ` · ${t.totals.products} counted · ${takeSummary(t.totals)}` : ` · ${t.counts} count${t.counts === 1 ? '' : 's'} so far`}
            </T>
          </Card>
        </PressableScale>
      )}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage(); }}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={colors.green} /> : undefined}
      ListEmptyComponent={q.isPending ? <SkeletonList rows={3} style={{ paddingHorizontal: 0 }} /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="clipboard-outline" title="No stock takes yet" />}
    />
  );
}

export default function Screen() {
  return <FeatureScreen feature="stock-count" name="Stock count"><StockTakes /></FeatureScreen>;
}
