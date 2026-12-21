/** One product's serial numbers by status (keyset pages). Tap one for its history. */
import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../../../src/api';
import type { SerialStatus } from '../../../src/api/types';
import { serialsRoot } from '../../../src/features/listingCache';
import { shortDate } from '../../../src/features/enquiry';
import { colors, spacing } from '../../../src/theme';
import { Card, Chips, EmptyState, ErrorState, Loading, T } from '../../../src/ui';
import { FeatureScreen } from '../../../src/featureFlags';

const TABS: { value: SerialStatus; label: string }[] = [
  { value: 'in_stock', label: 'In stock' }, { value: 'sold', label: 'Sold' }, { value: 'missing', label: 'Missing' }, { value: 'damaged', label: 'Damaged' },
];

function ProductSerialsContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [status, setStatus] = useState<SerialStatus>('in_stock');
  const q = useInfiniteQuery({
    queryKey: [...serialsRoot, id, status, 'pages'],
    queryFn: ({ pageParam }) => api.listSerials(id, { status, cursor: pageParam, limit: 50 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <FlatList
      data={items}
      keyExtractor={(s) => s.id}
      ListHeaderComponent={<View style={{ marginBottom: spacing.md }}><Chips scroll value={status} onChange={setStatus} options={TABS} /></View>}
      renderItem={({ item }) => (
        <Pressable style={styles.row} accessibilityRole="button" accessibilityLabel={`Serial ${item.serial}`}
          onPress={() => router.push({ pathname: '/serials', params: { q: item.serial } })}>
          <View style={{ flex: 1 }}>
            <T kind="bodyBold">{item.serial}</T>
            <T kind="caption">{[item.variantName, item.godownName].filter(Boolean).join(' · ')}</T>
          </View>
          <T kind="caption">{status === 'sold' && item.soldAt ? `sold ${shortDate(item.soldAt)}` : item.receivedAt ? `in ${shortDate(item.receivedAt)}` : ''}</T>
        </Pressable>
      )}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      contentContainerStyle={{ padding: spacing.lg, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      onEndReachedThreshold={0.4}
      onEndReached={() => { if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage(); }}
      ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} /> : undefined}
      ListEmptyComponent={q.isPending ? <Loading /> : q.isError
        ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        : <Card><EmptyState icon="pricetags-outline" title="None here" body="Serials appear when you receive, sell or count this product." /></Card>}
    />
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm } });

/** Feature switch "Serials" (Developer head, staff panel → Feature switches). */
export default function ProductSerials() {
  return <FeatureScreen feature="serials" name="Serials"><ProductSerialsContent /></FeatureScreen>;
}
