/** Every message that @mentions me, my team, or @all — newest first (GET /chat/mentions). */
import { useMemo } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { isUnreadMention } from '../../src/lib/activity';
import { api, errorMessage } from '../../src/api';
import { useChannels, usePeople } from '../../src/chat/hooks';
import { ResultRow } from '../../src/chat/ResultRow';
import { keys } from '../../src/state/keys';
import { colors, spacing } from '../../src/theme';
import { ErrorState, Loading, T } from '../../src/ui';

export default function Mentions() {
  const names = (usePeople().data ?? []).map((p) => p.name);
  const channels = useChannels().data ?? [];
  const q = useInfiniteQuery({
    queryKey: keys.mentions,
    queryFn: ({ pageParam }) => api.mentions(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.messages) ?? [], [q.data]);

  if (q.isPending) return <Loading />;
  if (q.isError) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  return (
    <FlatList
      data={rows}
      keyExtractor={(m) => m.id}
      renderItem={({ item }) => <ResultRow m={item} names={names} unread={isUnreadMention(item, channels)} />}
      extraData={channels}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
      ListEmptyComponent={<View style={{ padding: spacing.xl, alignItems: 'center' }}><T kind="small">When someone @mentions you, it shows here.</T></View>}
      style={{ backgroundColor: colors.white }}
    />
  );
}
