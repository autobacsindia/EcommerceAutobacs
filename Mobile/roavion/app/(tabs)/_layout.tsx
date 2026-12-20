/**
 * The five places a customer lives: Home, Shop, Reels, Garage, Account.
 *
 * Garage took the Cart's place in the bar (owner, 2026-11-28). The cart is still
 * a tab screen, so every existing link to it works and it keeps the bar under
 * it; it is reached from the cart icon in the headers instead.
 *
 * WhatsApp-style bar (owner, 2026-11-22): white, hairline top border, the
 * active tab in a soft green pill — see src/ui/FloatingTabBar.tsx for the
 * safe-area handling (iOS home indicator, Android gesture and 3-button nav).
 * While the 3D garage is switched off (src/features.ts, owner 2026-12-11) the
 * Cart is back in the bar and the Garage button is hidden.
 *
 * The Reels tab is a white hub now; the full-screen player is the stack
 * route /reels/watch, which has no tab bar, so no tab needs a dark surround.
 */
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { ColorValue } from 'react-native';
import { FloatingTabBar } from '../../src/ui';
import { useApp } from '../../src/store';
import { useFeature, useGarage3d } from '../../src/featureFlags';

type IconName = keyof typeof Ionicons.glyphMap;
function icon(off: IconName, on: IconName) {
  return function TabIcon({ focused, color, size }: { focused: boolean; color: ColorValue; size: number }) {
    return <Ionicons name={focused ? on : off} size={size} color={color as string} />;
  };
}

// Ionicons, like every other tab: a second icon font (MaterialCommunityIcons, 1.3 MB)
// failed to download in Expo Go ("Font file … is empty") and was used only here.
const GarageIcon = icon('car-sport-outline', 'car-sport');


export default function TabsLayout() {
  const router = useRouter();
  const { cart } = useApp();
  // Screens that stay in the tab navigator but have no button in the bar. The garage
  // and reels follow their feature switches (Developer head, staff panel).
  const garage3d = useGarage3d();
  const reelsOn = useFeature('reels');
  const HIDDEN = [...(garage3d ? ['cart'] : ['garage3d']), ...(reelsOn ? [] : ['reels'])];

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} hiddenRoutes={HIDDEN} />}
      screenOptions={{ headerShown: false }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="shop" options={{ title: 'Shop', tabBarIcon: icon('grid-outline', 'grid') }} />
      <Tabs.Screen name="reels" options={{ title: 'Reels', tabBarIcon: icon('play-circle-outline', 'play-circle') }} />
      <Tabs.Screen
        name="garage3d"
        options={{ title: 'Garage', tabBarIcon: GarageIcon, tabBarAccessibilityLabel: 'Garage, opens the 3D garage' }}
        listeners={{
          // The 3D garage is a full-screen page of its own, so open it on top
          // rather than switching to an (empty) tab.
          tabPress: (e) => {
            e.preventDefault();
            router.push('/showroom');
          },
        }}
      />
      <Tabs.Screen
        name="cart"
        // The count is display-only (the cart badge may be optimistic per CLAUDE.md).
        options={{ title: 'Cart', tabBarIcon: icon('cart-outline', 'cart'), tabBarBadge: cart.totalItems || undefined }}
      />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: icon('person-outline', 'person') }} />
    </Tabs>
  );
}
