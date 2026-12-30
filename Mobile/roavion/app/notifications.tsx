/**
 * Updates — the in-app list of order updates and back-in-stock alerts.
 *
 * Every notification the server sends is also saved here (even when push is
 * off or not set up yet), so the customer can always scroll back. Rows are
 * grouped Today / Yesterday / Earlier, unread rows carry a green dot, and a tap
 * opens the order or product it is about (same allow-list as a tapped push).
 *
 * "Read" only changes on screen after the server confirmed it.
 */
import { useMemo } from 'react';
import { RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { Stack, useRouter, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, font, palette, radius, spacing, type, fs } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, StaggerIn, StripeLoader, haptic, useToast } from '../src/ui';
import { useApp } from '../src/store';
import { useInbox } from '../src/notifications/useInbox';
import { dayBucket, relativeTime, routeForInboxItem, type InboxItem } from '../src/notifications/inboxRules';
import { Pressable, Text } from '../src/ui/selectable';

function UpdateRow({ item, onPress }: { item: InboxItem; onPress: () => void }) {
  const isOrder = item.type === 'order';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${item.read ? '' : 'Unread. '}${item.title}. ${item.body}`}
      accessibilityHint={isOrder ? 'Opens this order' : 'Opens this product'}
    >
      <View style={[s.icon, isOrder ? s.iconOrder : s.iconProduct]}>
        <Ionicons name={isOrder ? 'cube-outline' : 'pricetag-outline'} size={22} color={colors.green} />
      </View>
      <View style={s.body}>
        <View style={s.top}>
          <Text style={[s.title, !item.read && s.titleUnread]} numberOfLines={1}>{item.title}</Text>
          <Text style={[s.when, !item.read && s.whenUnread]}>{relativeTime(item.createdAt)}</Text>
        </View>
        <View style={s.top}>
          <Text style={s.text} numberOfLines={2}>{item.body}</Text>
          {!item.read && <View style={s.dot} accessibilityElementsHidden />}
        </View>
      </View>
    </Pressable>
  );
}

export default function NotificationsScreen() {
  const router = useRouter();
  const toast = useToast();
  const { customer } = useApp();
  const inbox = useInbox();

  const sections = useMemo(() => {
    const groups: Record<string, InboxItem[]> = {};
    const order: string[] = [];
    for (const it of inbox.items) {
      const b = dayBucket(it.createdAt);
      if (!groups[b]) { groups[b] = []; order.push(b); }
      groups[b].push(it);
    }
    return order.map((title) => ({ title, data: groups[title] }));
  }, [inbox.items]);

  const open = (item: InboxItem) => {
    haptic.selection();
    if (!item.read) inbox.markRead([item.id]).catch(() => {}); // the dot clears once the server agrees
    const route = routeForInboxItem(item);
    if (route) router.push(route as Href);
  };

  const markAll = async () => {
    try {
      await inbox.markRead('all');
      haptic.success();
    } catch {
      toast.show({ message: 'Could not mark as read. Please try again.', tone: 'error' });
    }
  };

  const header = (
    <Stack.Screen
      options={{
        title: 'Updates',
        headerRight: inbox.unread > 0
          ? () => (
              <Pressable onPress={markAll} hitSlop={8} style={s.markAllBtn} accessibilityRole="button" accessibilityLabel="Mark all as read">
                <Text style={s.markAll}>Mark all read</Text>
              </Pressable>
            )
          : undefined,
      }}
    />
  );

  if (customer === null) {
    return (
      <View style={s.screen}>
        {header}
        <EmptyState
          icon="notifications-outline"
          title="Sign in to see your updates"
          body="Order updates and back-in-stock alerts appear here."
          action={{ label: 'Sign in', onPress: () => router.push('/login?next=/notifications') }}
        />
      </View>
    );
  }

  if (inbox.isLoading || customer === undefined) {
    return <View style={s.screen}>{header}<ListSkeleton rows={6} thumb={48} /></View>;
  }

  if (inbox.error && !inbox.items.length) {
    return <View style={s.screen}>{header}<ErrorState error={inbox.error} onRetry={() => inbox.refetch()} /></View>;
  }

  if (!inbox.items.length) {
    return (
      <View style={s.screen}>
        {header}
        <EmptyState
          icon="notifications-outline"
          title="You're all caught up"
          body="When your order ships or an item you asked about is back in stock, you'll see it here."
          action={{ label: 'Start shopping', onPress: () => router.push('/(tabs)/shop') }}
        />
      </View>
    );
  }

  return (
    <View style={s.list}>
      {header}
      <SectionList
        sections={sections}
        keyExtractor={(it) => it.id}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: spacing.xxl }}
        renderSectionHeader={({ section }) => <Text style={s.section}>{section.title}</Text>}
        renderItem={({ item, index }) => (
          <StaggerIn index={index}>
            <UpdateRow item={item} onPress={() => open(item)} />
          </StaggerIn>
        )}
        ItemSeparatorComponent={() => <View style={s.sep} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (inbox.hasNextPage && !inbox.isFetchingNextPage) inbox.fetchNextPage().catch(() => {});
        }}
        ListFooterComponent={inbox.isFetchingNextPage ? <StripeLoader size="sm" style={s.footer} /> : undefined}
        refreshControl={
          <RefreshControl
            refreshing={inbox.isRefetching && !inbox.isFetchingNextPage}
            onRefresh={() => { inbox.refetch(); }}
            tintColor={colors.green}
            colors={[colors.green]}
          />
        }
      />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  list: { flex: 1, backgroundColor: colors.bg },
  section: {
    ...type.overline,
    color: colors.muted,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
  },
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  rowPressed: { backgroundColor: colors.greenFaint },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: spacing.lg + 48 + spacing.md, marginRight: spacing.lg },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  iconOrder: { backgroundColor: colors.greenSoft },
  iconProduct: { backgroundColor: colors.greenFaint, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.greenSoft },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { flex: 1, fontFamily: font.medium, fontSize: fs(15), color: colors.ink },
  titleUnread: { fontFamily: font.bold },
  when: { ...type.caption, color: colors.muted },
  whenUnread: { color: colors.green, fontFamily: font.semibold },
  text: { flex: 1, ...type.small, color: colors.muted },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.green },
  // Sits on the green header, so white on glass like the header's round buttons.
  markAllBtn: {
    height: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.pill,
    backgroundColor: alpha(palette.void, 0.5), borderWidth: 1, borderColor: alpha(palette.white, 0.32),
  },
  markAll: { fontFamily: font.semibold, fontSize: fs(13), color: palette.white },
  footer: { alignSelf: 'center', marginVertical: spacing.lg },
});
