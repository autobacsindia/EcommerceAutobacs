import { useEffect, useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { router, Tabs, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMe } from '../../src/auth/session';
import { useCallHistory, useChannels } from '../../src/chat/hooks';
import { newMissedCalls, unreadMentionTotal } from '../../src/lib/activity';
import { useCallsSeen } from '../../src/lib/chatPrefs';
import { useLiveState } from '../../src/live/LiveContext';
import { totalUnread } from '../../src/lib/timeline';
import { setAppBadge } from '../../src/push/push';
import { unreadLabel } from '../../src/lib/format';
import { colors, font } from '../../src/theme';
import { Logo, type IconName } from '../../src/ui';
import { TabPage, TabPager } from '../../src/ui/TabPager';
import { useFeatureFlags } from '../../src/featureFlags';
import { UpdateBanner } from '../../src/updates/UpdateBanner';
import { Pressable, Text } from '../../src/ui/selectable';

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Chats', icon: 'chatbubbles-outline' },
  { name: 'calls', title: 'Calls', icon: 'call-outline' },
  { name: 'mentions', title: 'Mentions', icon: 'at-outline' },
  { name: 'search', title: 'Search', icon: 'search-outline' },
  { name: 'me', title: 'Me', icon: 'person-circle-outline' },
];
/** The other tabs are drawn this long after the chats are in, so a swipe finds its page ready without slowing the start. */
const WARM_UP_MS = 600;

const openTab = (name: string) => router.navigate((name === 'index' ? '/' : `/${name}`) as '/');

function Header() {
  const insets = useSafeAreaInsets();
  const live = useLiveState();
  return (
    <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 18, paddingBottom: 8, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Logo />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          onPress={() => router.push('/settings')}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          hitSlop={6}
          style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="settings-outline" size={22} color={colors.ink2} />
        </Pressable>
        <Pressable
          onPress={() => router.push('/new')}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="create-outline" size={19} color={colors.white} />
        </Pressable>
        </View>
      </View>
      {live === 'live' ? null : (
        <Text style={{ fontFamily: font.medium, fontSize: 12, color: colors.warn, marginTop: 4 }} accessibilityLiveRegion="polite">
          {live === 'connecting' ? 'Connecting…' : 'Offline — new messages will arrive when you are back online.'}
        </Text>
      )}
    </View>
  );
}

export default function TabsLayout() {
  const channels = useChannels().data;
  const unread = totalUnread(channels ?? []);
  const me = useMe();
  // In-app notification counts: unread @mentions, and calls I missed since I last looked.
  const mentions = unreadMentionTotal(channels ?? []);
  const callsSeen = useCallsSeen(me.userId);
  const callPages = useCallHistory().data?.pages;
  const missed = newMissedCalls(callPages?.[0]?.calls ?? [], callsSeen);
  const badges: Record<string, number> = { index: unread, mentions, calls: missed };
  // Feature switches (Developer head): Calls and Mentions leave the bar when switched off.
  const flags = useFeatureFlags();
  const switchedOff = (name: string) => (name === 'calls' || name === 'mentions') && flags?.[name] === false;
  // The app icon shows the same number as the Chats tab (only once the list has loaded).
  useEffect(() => {
    if (channels) setAppBadge(unread);
  }, [channels, unread]);

  const callsOff = switchedOff('calls');
  const mentionsOff = switchedOff('mentions');
  const names = useMemo(
    () => TABS.map((t) => t.name).filter((n) => !(n === 'calls' && callsOff) && !(n === 'mentions' && mentionsOff)),
    [callsOff, mentionsOff],
  );
  // The open tab. Under a pushed screen (a chat, settings) the tabs stay on the one they were on.
  const segments = useSegments() as string[];
  const here = segments[0] === '(tabs)' ? (segments[1] ?? 'index') : null;
  const [open, setOpen] = useState(here ?? 'index');
  if (here && here !== open) setOpen(here);

  const loaded = !!channels;
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    if (!loaded) return undefined;
    const t = setTimeout(() => setWarm(true), WARM_UP_MS);
    return () => clearTimeout(t);
  }, [loaded]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
    {/* One header above the pages: it stays still while they slide. */}
    <Header />
    <UpdateBanner />
    <TabPager names={names} index={Math.max(0, names.indexOf(open))} onSwipe={openTab}>
    <Tabs
      detachInactiveScreens={false}
      screenLayout={({ route, children }) => <TabPage name={route.name}>{children}</TabPage>}
      screenOptions={{
        headerShown: false,
        lazy: !warm,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.line,
          ...(Platform.OS === 'web' ? { height: 62, paddingBottom: 8 } : null),
        },
        tabBarLabelStyle: { fontFamily: font.medium, fontSize: 11 },
        // Scaled labels truncate on 320-pt phones; the icons carry the meaning.
        tabBarAllowFontScaling: false,
        // See-through: each page brings its own background (TabPage), so its neighbour shows beside it.
        sceneStyle: { backgroundColor: 'transparent' },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            ...(switchedOff(t.name) ? { href: null } : null),
            tabBarIcon: ({ color, size }) => <Ionicons name={t.icon} size={size - 2} color={color as string} />,
            ...(badges[t.name] > 0
              ? {
                  tabBarBadge: unreadLabel(badges[t.name]),
                  // A missed call is red, like WhatsApp; chats and mentions are Roavion green.
                  tabBarBadgeStyle: { backgroundColor: t.name === 'calls' ? colors.bad : colors.green, fontFamily: font.bold, fontSize: 11 },
                }
              : null),
          }}
        />
      ))}
    </Tabs>
    </TabPager>
    </View>
  );
}
