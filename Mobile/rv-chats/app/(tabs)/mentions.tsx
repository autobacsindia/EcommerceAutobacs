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
import { ErrorState } from '../../src/ui';
import { EmptyState } from '../../src/ui/EmptyState';
import { RowsSkeleton } from '../../src/ui/Skeleton';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../src/featureFlags';

function MentionsContent() {
  const names = (usePeople().data ?? []).map((p) => p.name);
  const channels = useChannels().data ?? [];
  const q = useInfiniteQuery({
    queryKey: keys.mentions,
    queryFn: ({ pageParam }) => api.mentions(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const pull = usePullRefresh(q.refetch);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.messages) ?? [], [q.data]);

  if (q.isPending) return <RowsSkeleton label="Loading mentions" />;
  // A failed NEXT page keeps the rows already shown (the footer can try again).
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  return (
    <FlatList
      data={rows}
      keyExtractor={(m) => m.id}
      renderItem={({ item }) => <ResultRow m={item} names={names} unread={isUnreadMention(item, channels)} />}
      extraData={channels}
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: colors.line }} />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      refreshControl={<RefreshControl {...pull} tintColor={colors.green} colors={[colors.green]} />}
      ListEmptyComponent={<EmptyState icon="at" title="No mentions yet" text="When someone @mentions you, your team or everyone, it shows here — even in chats you have muted." />}
      style={{ backgroundColor: colors.surface }}
    />
  );
}

/** Feature switch "Mentions" (Developer head, staff panel → Feature switches). */
export default function Mentions() {
  return <FeatureScreen feature="mentions" name="Mentions"><MentionsContent /></FeatureScreen>;
}
