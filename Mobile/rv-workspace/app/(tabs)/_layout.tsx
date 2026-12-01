/**
 * Bottom tabs, per role (lib/roles.ts — the same rules as RV web's menu):
 *   Home    everyone (today's numbers + every section this person has)
 *   Tasks   everyone (my tasks + jobs)
 *   Orders  sellers, accounts, procurement, operations, GTM head, admin
 *   Leads   GTM (website + Meta), marketing head (Meta), admin
 *   Me      everyone (profile, sign out, version)
 * A hidden tab also blocks navigating to it (href null).
 */
import { Platform, Pressable, Text, View } from 'react-native';
import { router, Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { workApi } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { SUMMARY_KEY } from '../../src/work/keys';
import { colors, font } from '../../src/theme';
import { Logo, type IconName } from '../../src/ui';

type TabName = 'index' | 'tasks' | 'orders' | 'leads' | 'me';
const TABS: { name: TabName; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Home', icon: 'home-outline' },
  { name: 'tasks', title: 'Tasks', icon: 'checkbox-outline' },
  { name: 'orders', title: 'Orders', icon: 'receipt-outline' },
  { name: 'leads', title: 'Leads', icon: 'call-outline' },
  { name: 'me', title: 'Me', icon: 'person-circle-outline' },
];

/** Notifications bell with the server's unread count (same query as Home's tiles). */
function Bell() {
  const summary = useQuery({ queryKey: SUMMARY_KEY, queryFn: () => workApi.taskSummary(), refetchInterval: 120_000 });
  const n = summary.data?.inbox ?? 0;
  return (
    <Pressable
      onPress={() => router.push('/inbox')}
      accessibilityRole="button"
      accessibilityLabel={n ? `Notifications, ${n} unread` : 'Notifications'}
      hitSlop={8}
      style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name="notifications-outline" size={22} color={colors.ink} />
      {n ? (
        <View style={{ position: 'absolute', top: 2, right: 0, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: font.bold, fontSize: 9.5, color: colors.onPrimary }}>{n > 99 ? '99+' : n}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Header() {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const initials = me.name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <View
      style={{
        paddingTop: insets.top + 6, paddingHorizontal: 18, paddingBottom: 10, backgroundColor: colors.bg,
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      }}
    >
      <Logo />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Bell />
      <Pressable
        onPress={() => router.navigate('/me')}
        accessibilityRole="button"
        accessibilityLabel={`${me.name}. My profile`}
        style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ fontFamily: font.bold, fontSize: 12, color: colors.green }}>{initials || '•'}</Text>
      </Pressable>
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const access = useAccess();
  const shown: Record<TabName, boolean> = {
    index: true,
    tasks: access.tasks,
    orders: access.orderLists.length > 0,
    leads: access.websiteLeads || access.metaLeads,
    me: true,
  };
  return (
    <Tabs
      screenOptions={{
        header: () => <Header />,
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
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            ...(shown[t.name] ? null : { href: null }),
            tabBarIcon: ({ color, size }) => <Ionicons name={t.icon} size={size - 2} color={color as string} />,
          }}
        />
      ))}
    </Tabs>
  );
}
