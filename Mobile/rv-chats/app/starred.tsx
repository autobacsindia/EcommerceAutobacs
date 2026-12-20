/** My starred messages across chats, newest star first (GET /chat/starred). Stars are private to me. */
import { useMemo } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { usePeople } from '../src/chat/hooks';
import { ResultRow } from '../src/chat/ResultRow';
import { keys } from '../src/state/keys';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { colors, spacing } from '../src/theme';
import { ErrorState } from '../src/ui';
import { EmptyState } from '../src/ui/EmptyState';
import { RowsSkeleton } from '../src/ui/Skeleton';
import { FeatureScreen } from '../src/featureFlags';

function StarredContent() {
  const names = (usePeople().data ?? []).map((p) => p.name);
  const q = useInfiniteQuery({
    queryKey: keys.starred,
    queryFn: ({ pageParam }) => api.starred(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const pull = usePullRefresh(q.refetch);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.messages) ?? [], [q.data]);

  if (q.isPending) return <RowsSkeleton label="Loading starred messages" />;
  // A failed NEXT page keeps the rows already shown (the footer can try again).
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  return (
    <FlatList
      data={rows}
      keyExtractor={(m) => m.id}
      renderItem={({ item }) => <ResultRow m={item} names={names} />}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      refreshControl={<RefreshControl {...pull} tintColor={colors.green} colors={[colors.green]} />}
      ListEmptyComponent={<EmptyState icon="star-outline" title="No starred messages" text="Long-press any message and tap Star to keep it here." />}
      style={{ backgroundColor: colors.surface }}
    />
  );
}

/** Feature switch "Starred messages" (Developer head, staff panel → Feature switches). */
export default function Starred() {
  return <FeatureScreen feature="starred" name="Starred messages"><StarredContent /></FeatureScreen>;
}
