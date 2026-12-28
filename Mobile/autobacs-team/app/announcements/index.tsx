/**
 * Announcements: notices from HR aimed at me (the server decides who sees what).
 * Pinned first, then newest; keyset-paged from GET /hr/me/announcements. An
 * unread notice has a green dot until it is opened.
 */
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, type Announcement } from '../../src/api';
import { flattenPages, postedLabel } from '../../src/announcements/pages';
import { useAnnouncementList } from '../../src/announcements/useAnnouncements';
import { colors, font, radius, spacing } from '../../src/theme';
import { Button, ComingSoon, EmptyState, ErrorState, FadeIn, haptic, SkeletonList, T, usePullRefresh } from '../../src/ui';
import { Pressable, Text } from '../../src/ui/selectable';

export default function Announcements() {
  const q = useAnnouncementList();
  const pull = usePullRefresh(() => q.refetch());
  const items = useMemo(() => flattenPages(q.data?.pages ?? []), [q.data]);
  const fetchNext = q.fetchNextPage;

  if (q.isPending) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg }}>
        <SkeletonList rows={5} />
      </View>
    );
  }
  if (q.error) {
    const notAvailable = (q.error as { notAvailable?: boolean }).notAvailable;
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg }}>
        {notAvailable ? <ComingSoon what="Announcements" /> : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}
      </View>
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
      data={items}
      keyExtractor={(a) => a.id}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.green} />}
      renderItem={({ item, index }) => (
        <Row
          a={item}
          index={index}
          onPress={() => {
            haptic.light();
            router.push(`/announcements/${item.id}`);
          }}
        />
      )}
      ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
      ListEmptyComponent={<EmptyState icon="megaphone-outline" title="No announcements" message="Notices from HR will show here." />}
      onEndReachedThreshold={0.4}
      onEndReached={() => {
        if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
      }}
      ListFooterComponent={
        q.isFetchingNextPage ? (
          <ActivityIndicator color={colors.green} style={{ marginTop: spacing.lg }} />
        ) : q.isFetchNextPageError ? (
          <Pressable onPress={() => void fetchNext()} accessibilityRole="button" style={{ marginTop: spacing.lg }}>
            <T kind="small" style={{ textAlign: 'center', color: colors.bad }}>Could not load more. Tap to try again.</T>
          </Pressable>
        ) : q.hasNextPage ? (
          <Button label="Show older" variant="ghost" onPress={() => void fetchNext()} style={{ marginTop: spacing.sm }} />
        ) : undefined
      }
    />
  );
}

function Row({ a, index, onPress }: { a: Announcement; index: number; onPress: () => void }) {
  return (
    <FadeIn delay={Math.min(index, 8) * 35}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${a.seen ? '' : 'New. '}${a.pinned ? 'Pinned. ' : ''}${a.title}`}
        style={({ pressed }) => ({
          padding: 14,
          gap: 4,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: a.seen ? colors.line : colors.greenSoft,
          backgroundColor: a.seen ? colors.card : colors.greenTint,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          {a.pinned ? <Ionicons name="pin" size={15} color={colors.green} accessibilityLabel="Pinned" /> : null}
          <Text numberOfLines={2} style={{ flex: 1, fontFamily: a.seen ? font.medium : font.bold, fontSize: 15, color: colors.ink }}>
            {a.title}
          </Text>
          {a.seen ? null : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green }} />}
        </View>
        <T kind="small" numberOfLines={2}>{a.body}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <T kind="caption">{postedLabel(a.publishedAt)}</T>
          {a.attachment ? <Ionicons name="attach" size={14} color={colors.muted} accessibilityLabel="Has a file" /> : null}
        </View>
      </Pressable>
    </FadeIn>
  );
}
