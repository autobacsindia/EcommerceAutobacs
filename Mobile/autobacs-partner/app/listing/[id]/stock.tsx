/** Every stock change for one product, newest first (keyset pages). */
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../../../src/api';
import { MoveRow, stockMovesKey } from '../../../src/features/StockCard';
import { colors, spacing } from '../../../src/theme';
import { Card, EmptyState, ErrorState, Loading } from '../../../src/ui';

export default function StockHistory() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useInfiniteQuery({
    queryKey: stockMovesKey(id),
    queryFn: ({ pageParam }) => api.listStockMoves({ listingId: id, cursor: pageParam, limit: 30 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const items = q.data.pages.flatMap((p) => p.items);
  return (
    <FlatList
      data={items}
      keyExtractor={(m) => m.id}
      renderItem={({ item }) => <MoveRow m={item} />}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      contentContainerStyle={{ padding: spacing.lg, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage(); }}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} /> : undefined}
      ListEmptyComponent={<Card><EmptyState icon="file-tray-outline" title="No stock changes yet" body="Use Received, Sold or Count on the product to start counting." /></Card>}
    />
  );
}
