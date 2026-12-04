/**
 * Notifications (the bell): every alert HR's system sent you — including ones
 * your phone never showed (alerts off, no push on this build). Newest first,
 * grouped Today / Yesterday / Earlier, keyset-paged from GET /hr/me/notifications.
 *
 * Tapping a row marks it read and opens the screen it is about (same allow-list
 * as a push tap, src/push/routes.ts). "Mark all read" clears the badge.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Animated, Platform, Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, type AppNotification } from '../src/api';
import { notificationLook, sectionsByDay, timeAgo } from '../src/notifications/inbox';
import { useMarkRead, useNotificationList } from '../src/notifications/useInbox';
import { pushTarget } from '../src/push/routes';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, ComingSoon, EmptyState, ErrorState, haptic, SkeletonList, T, toneColors, usePullRefresh } from '../src/ui';

export default function Notifications() {
  const q = useNotificationList();
  const mark = useMarkRead();
  const pull = usePullRefresh(() => q.refetch());
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const sections = useMemo(() => sectionsByDay(items), [items]);
  const anyUnread = items.some((n) => !n.read);
  const fetchNext = q.fetchNextPage;

  const open = (n: AppNotification) => {
    haptic.light();
    if (!n.read) mark.mutate([n.id]);
    const to = pushTarget({ path: n.path });
    if (to) router.push(to);
  };

  const header = (
    <Stack.Screen
      options={{
        headerRight: () =>
          anyUnread ? (
            <Pressable
              onPress={() => {
                haptic.light();
                mark.mutate(null);
              }}
              accessibilityRole="button"
              hitSlop={10}
              // Native headers pad headerRight; the web header does not.
              style={{ paddingHorizontal: Platform.OS === 'web' ? spacing.lg : 0 }}
            >
              <Text style={{ fontFamily: font.bold, fontSize: 14, color: colors.green }}>Mark all read</Text>
            </Pressable>
          ) : null,
      }}
    />
  );

  if (q.isPending) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg }}>
        {header}
        <SkeletonList rows={6} />
      </View>
    );
  }
  if (q.error) {
    const notAvailable = (q.error as { notAvailable?: boolean }).notAvailable;
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, padding: spacing.lg }}>
        {header}
        {notAvailable ? (
          <ComingSoon what="Your notifications" />
        ) : (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )}
      </View>
    );
  }

  return (
    <>
      {header}
      <SectionList
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
        sections={sections}
        keyExtractor={(n) => n.id}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={colors.green} />}
        renderSectionHeader={({ section }) => (
          <T kind="caption" style={{ textTransform: 'uppercase', letterSpacing: 0.8, marginTop: spacing.md, marginBottom: spacing.sm }}>
            {section.title}
          </T>
        )}
        renderItem={({ item, index }) => <Row n={item} index={index} onPress={() => open(item)} />}
        ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
        ListEmptyComponent={
          <EmptyState
            icon="notifications-outline"
            title="You're all caught up"
            message="Leave and overtime decisions, payslips and clock-in reminders will show here."
          />
        }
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
            // onEndReached does not fire when the first page is shorter than the screen.
            <Button label="Show older" variant="ghost" onPress={() => void fetchNext()} style={{ marginTop: spacing.sm }} />
          ) : undefined
        }
      />
    </>
  );
}

/** One notification. Fades/slides in on first mount (staggered for the first screenful). */
function Row({ n, index, onPress }: { n: AppNotification; index: number; onPress: () => void }) {
  const look = notificationLook(n.type, n.title);
  const tone = toneColors(look.tone);
  const [enter] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 260, delay: Math.min(index, 8) * 35, useNativeDriver: true }).start();
  }, [enter, index]);

  return (
    <Animated.View style={{ opacity: enter, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.body}`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          gap: spacing.md,
          padding: 14,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: n.read ? colors.line : colors.greenSoft,
          backgroundColor: n.read ? colors.card : colors.greenTint,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        })}
      >
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: tone.bg, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={look.icon} size={20} color={tone.fg} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text
              numberOfLines={1}
              style={{ flex: 1, fontFamily: n.read ? font.medium : font.bold, fontSize: 15, color: colors.ink }}
            >
              {n.title}
            </Text>
            <T kind="caption">{timeAgo(n.createdAt)}</T>
            {n.read ? null : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green }} />}
          </View>
          <T kind="small" numberOfLines={2}>{n.body}</T>
        </View>
      </Pressable>
    </Animated.View>
  );
}
