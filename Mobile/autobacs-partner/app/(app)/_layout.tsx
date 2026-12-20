import { useEffect } from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../src/api';
import { updatesKey } from '../../src/features/updates';
import { setAppBadge } from '../../src/push/push';
import { haptic } from '../../src/ui/haptics';
import { HIDDEN_TAB_BUTTON } from '../../src/features/tabs';
import { rolesOf } from '../../src/features/roles';
import { useSession } from '../../src/auth/session';
import { colors, font } from '../../src/theme';

export default function AppTabs() {
  // The unread badge. The feed is a few small indexed reads; every 2 minutes while open is plenty.
  const updates = useQuery({ queryKey: updatesKey, queryFn: () => api.updates(), refetchInterval: 120_000 });
  const unread = updates.data?.unread ?? 0;
  // The app-icon number follows the tab badge (cleared when the Updates tab is read).
  const known = updates.data !== undefined;
  // Warehouse tabs only for warehouse partners. Hide the button, never `href: null`
  // (features/tabs.ts): a push or deep link to the screen must still land.
  const { account } = useSession();
  const warehouseOnly = rolesOf(account).warehouse ? {} : HIDDEN_TAB_BUTTON;
  useEffect(() => {
    if (known) void setAppBadge(unread);
  }, [known, unread]);
  return (
    <Tabs
      // A light tick when switching tabs, like the system apps.
      screenListeners={{ tabPress: () => haptic.light() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.green,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontFamily: font.bold, fontSize: 12 },
        // Five tabs on a 320-pt phone: scaled labels would truncate to "Enq…".
        tabBarAllowFontScaling: false,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{ title: 'Home', tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'home' : 'home-outline'} size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="products"
        options={{ ...warehouseOnly, title: 'Products', tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'cube' : 'cube-outline'} size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="enquiries"
        options={{ ...warehouseOnly, title: 'Enquiries', tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'chatbubbles' : 'chatbubbles-outline'} size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="payments"
        options={{ ...warehouseOnly, title: 'Payments', tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'wallet' : 'wallet-outline'} size={24} color={color as string} /> }}
      />
      <Tabs.Screen
        name="updates"
        options={{
          title: 'Updates',
          tabBarBadge: unread > 0 ? (unread > 9 ? '9+' : unread) : undefined,
          tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'notifications' : 'notifications-outline'} size={24} color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        // Five tabs fit a phone's tab bar; Profile opens from the button on Home.
        // Hide only its button: `href: null` would make the screen unreachable (features/tabs.ts).
        options={{ ...HIDDEN_TAB_BUTTON, title: 'Profile', tabBarIcon: ({ color, focused }) => <Ionicons name={focused ? 'business' : 'business-outline'} size={24} color={color as string} /> }}
      />
    </Tabs>
  );
}
