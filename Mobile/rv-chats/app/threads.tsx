/**
 * My threads: every thread I started or replied in, latest activity first
 * (GET /chat/threads, cursor pages) — the same list as the website's Threads.
 * Tap one to open it; its unread count clears when read there.
 */
import { useCallback, useMemo } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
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
import { threadNote } from '../src/lib/format';

export default function Threads() {
  const names = (usePeople().data ?? []).map((p) => p.name);
  const q = useInfiniteQuery({
    queryKey: keys.threads,
    queryFn: ({ pageParam }) => api.threads(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  // Coming back from a thread: its unread count is now 0 on the server.
  const { refetch } = q;
  useFocusEffect(useCallback(() => void refetch(), [refetch]));
  const pull = usePullRefresh(q.refetch);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.threads) ?? [], [q.data]);

  if (q.isPending) return <RowsSkeleton label="Loading threads" />;
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  return (
    <FlatList
      data={rows}
      keyExtractor={(t) => t.root.id}
      renderItem={({ item }) => (
        <ResultRow
          m={{ ...item.root, channel: item.channel, channelName: item.channelName }}
          names={names}
          unread={item.unread > 0}
          note={threadNote(item.root.replyCount, item.unread)}
          onPress={() => router.push({ pathname: '/thread/[id]', params: { id: item.root.id, channel: item.channel } })}
        />
      )}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      refreshControl={<RefreshControl {...pull} tintColor={colors.green} colors={[colors.green]} />}
      ListEmptyComponent={<EmptyState icon="chatbubbles-outline" title="No threads yet" text="Long-press a message and tap Reply in thread to start one." />}
      style={{ backgroundColor: colors.surface }}
    />
  );
}
