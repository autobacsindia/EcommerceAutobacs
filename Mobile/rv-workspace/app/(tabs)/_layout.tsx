/**
 * Bottom tabs, per role (lib/roles.ts — the same rules as RV web's menu):
 *   Home    everyone (today's numbers + every section this person has)
 *   Tasks   everyone (my tasks + jobs)
 *   Orders  sellers, accounts, procurement, operations, GTM head, marketing team (every order, read only), admin
 *   Leads   GTM (website + Meta), marketing head (Meta), admin
 *   Me      everyone (profile, sign out, version)
 * A hidden tab also blocks navigating to it (href null).
 */
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccess } from '../../src/auth/session';
import { colors, font, shadow } from '../../src/theme';
import { Logo, type IconName } from '../../src/ui';
import { Bell, MeButton, SettingsButton } from '../../src/ui/Hero';
import { MenuButton } from '../../src/ui/MenuDrawer';
import { haptic } from '../../src/ui/haptics';
import { useFeatureFlags } from '../../src/featureFlags';
import { UpdateBanner } from '../../src/updates/UpdateBanner';
import { Pressable, Text } from '../../src/ui/selectable';

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];
type TabName = 'index' | 'tasks' | 'orders' | 'leads' | 'me';
const TABS: { name: TabName; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Home', icon: 'home-outline' },
  { name: 'tasks', title: 'Tasks', icon: 'checkbox-outline' },
  { name: 'orders', title: 'Orders', icon: 'receipt-outline' },
  { name: 'leads', title: 'Leads', icon: 'call-outline' },
  { name: 'me', title: 'Me', icon: 'person-circle-outline' },
];

/** The plain top bar on every tab except Home (Home has the green hero instead). */
function Header() {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        paddingTop: insets.top + 8, paddingHorizontal: 18, paddingBottom: 10, backgroundColor: colors.bg,
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <MenuButton />
        <Logo size={34} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Bell />
        <SettingsButton />
        <MeButton />
      </View>
    </View>
  );
}

/**
 * The floating pill tab bar. It sits in the normal layout (not over the page),
 * so no screen has to leave room for it; the page colour around it makes it
 * look afloat. The active tab is a soft green pill.
 */
function PillTabBar({ state, navigateToTab, shown }: BottomTabBarProps & { shown: Record<TabName, boolean> }) {
  const insets = useSafeAreaInsets();
  const routes = state.routes.filter((r) => shown[r.name as TabName]);
  return (
    <View style={{ backgroundColor: colors.bg, paddingHorizontal: 14, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 10) }}>
      <View style={{ flexDirection: 'row', backgroundColor: colors.card, borderRadius: 26, padding: 6, ...shadow.card, shadowOpacity: 0.12 }} accessibilityRole="tablist">
        {routes.map((route) => {
          const tab = TABS.find((t) => t.name === route.name);
          if (!tab) return null;
          const on = state.routes[state.index]?.key === route.key;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={tab.title}
              onPress={() => {
                if (!on) haptic.light();
                navigateToTab(route.key);
              }}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 8, borderRadius: 20, backgroundColor: on ? colors.greenSoft : 'transparent' }}
            >
              <Ionicons name={on ? (tab.icon.replace('-outline', '') as IconName) : tab.icon} size={23} color={on ? colors.green : colors.muted} />
              <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 11.5, color: on ? colors.green : colors.muted }} maxFontSizeMultiplier={1} numberOfLines={1}>{tab.title}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const access = useAccess();
  // Feature switches (Developer head): Tasks and Leads leave the bar when switched off.
  const flags = useFeatureFlags();
  const shown: Record<TabName, boolean> = {
    index: true,
    tasks: access.tasks && flags?.tasks !== false,
    orders: access.orderLists.length > 0 || access.marketing,
    leads: (access.websiteLeads || access.metaLeads) && flags?.leads !== false,
    me: true,
  };
  return (
    <Tabs
      tabBar={(props) => (
        <View style={{ backgroundColor: colors.bg }}>
          <UpdateBanner />
          <PillTabBar {...props} shown={shown} />
        </View>
      )}
      screenOptions={{
        header: () => <Header />,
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
            // Home draws its own green hero (logo, bell, avatar) instead of the plain bar.
            ...(t.name === 'index' ? { headerShown: false } : null),
          }}
        />
      ))}
    </Tabs>
  );
}
