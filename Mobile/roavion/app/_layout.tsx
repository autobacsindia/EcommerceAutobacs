/**
 * App root: fonts, providers and the navigation stack.
 *
 * Nothing renders until both fonts are loaded, so text never flashes in the
 * system font and then jump when the brand font arrives.
 */
import { useCallback } from 'react';
import { setStatusBarStyle } from 'expo-status-bar';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import {
  useFonts,
  Montserrat_400Regular,
  Montserrat_500Medium,
  Montserrat_600SemiBold,
  Montserrat_700Bold,
  Montserrat_800ExtraBold,
} from '@expo-google-fonts/montserrat';
import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_700Bold,
} from '@expo-google-fonts/dm-sans';
import { retryOnce } from '../src/net/connectivity';
import { AppProvider } from '../src/store';
import { FeatureFlagsSync } from '../src/featureFlags';
import { StackHeader } from '../src/components/PageHeader';
import { colors, isDark } from '../src/theme';
import { ErrorState, LaunchIntro, OfflineBanner, ToastProvider } from '../src/ui';
import { AppState, Platform, View } from 'react-native';
import type { ErrorBoundaryProps } from 'expo-router';
import { useNotificationTaps } from '../src/notifications/useNotificationTaps';
import { useInboxBadgeSync, useRefreshOnNotification } from '../src/notifications/useInbox';
import { wireAppFocus } from '../src/net/appFocus';
import { installCrashReports, useCrashReport } from '../src/lib/crashReports';

installCrashReports('roavion');
// Coming back to the app refreshes what is on screen (the web has its own signal).
if (Platform.OS !== 'web') wireAppFocus(focusManager, AppState);
SplashScreen.preventAutoHideAsync().catch(() => {});

// White clock and battery: every page starts with the dark green header except the
// product page, which has black. Android takes it from `statusBarStyle` on each screen;
// the iPhone from the hooks in ui/BrandBackdrop. A mounted <StatusBar> would outrank
// both, so pages must never use the component.
if (Platform.OS !== 'android') setStatusBarStyle('light');
const clock = (style: 'light' | 'dark') => (Platform.OS === 'android' ? { statusBarStyle: style } : {});

// Catalogue data changes slowly; one minute of freshness keeps screens instant
// when moving back and forth without serving anything stale enough to mislead.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: retryOnce },
  },
});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    // DM Sans for body text, Montserrat for headings — the website's exact
    // pairing. The app previously set Montserrat on everything, which is the
    // single biggest reason it did not read like the site: Montserrat is a
    // display face, and at 13-15px in a product card it looks heavier and more
    // cramped than the DM Sans the website actually ships.
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_700Bold,
    Montserrat_400Regular,
    Montserrat_500Medium,
    Montserrat_600SemiBold,
    Montserrat_700Bold,
    Montserrat_800ExtraBold,
  });

  // The native splash (void + AB badge) hides only once the animated intro has
  // laid out on top of it, so the hand-off has no flash of the app underneath.
  const hideSplash = useCallback(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  if (!fontsLoaded) return null;

  return (
    <SafeAreaProvider>
      {/* Feeds the keyboard's live height to forms and sheets, so the box being typed in stays above it. */}
      <KeyboardProvider>
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <ToastProvider>
          <View style={{ flex: 1 }}>
          <Stack
            screenOptions={{
              // The green photo band of every page (words per screen: headerCopy.ts).
              header: (props) => <StackHeader {...props} />,
              contentStyle: { backgroundColor: colors.bg },
              animation: 'slide_from_right',
              ...clock('light'),
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="product/[slug]" options={{ headerShown: false, ...clock(isDark ? 'light' : 'dark') }} />
            <Stack.Screen name="category/[slug]" options={{ headerShown: false }} />
            <Stack.Screen name="brand/[name]" options={{ headerShown: false }} />
            <Stack.Screen name="search" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen name="register" options={{ headerShown: false }} />
            <Stack.Screen name="checkout" options={{ title: 'Checkout' }} />
            <Stack.Screen name="orders" options={{ title: 'My orders' }} />
            <Stack.Screen name="profile" options={{ title: 'Edit profile' }} />
            <Stack.Screen name="addresses" options={{ title: 'My addresses' }} />
            <Stack.Screen name="saved" options={{ title: 'Saved items' }} />
            <Stack.Screen name="karma" options={{ title: 'Karma Points' }} />
            <Stack.Screen name="my-reviews" options={{ title: 'My reviews' }} />
            <Stack.Screen name="support/index" options={{ title: 'Help and support' }} />
            <Stack.Screen name="support/new" options={{ title: 'Send us a message' }} />
            <Stack.Screen name="support/[reference]" options={{ title: 'Support request' }} />
            <Stack.Screen name="consultation" options={{ title: 'Book a consultation' }} />
            <Stack.Screen name="affiliate" options={{ title: 'Affiliate programme' }} />
            <Stack.Screen name="business" options={{ title: 'Business account' }} />
            <Stack.Screen name="track" options={{ title: 'Track a parcel' }} />
            <Stack.Screen name="installers/index" options={{ title: 'Find an installer' }} />
            <Stack.Screen name="installers/[slug]" options={{ title: 'Installer' }} />
            <Stack.Screen name="order/[id]" options={{ title: 'Order' }} />
            <Stack.Screen name="notifications" options={{ title: 'Updates' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="garage" options={{ headerShown: false }} />
            <Stack.Screen name="showroom" options={{ headerShown: false }} />
            <Stack.Screen name="reels/new" options={{ title: 'Post a reel', presentation: 'modal' }} />
            <Stack.Screen name="reels/mine" options={{ title: 'My reels' }} />
            <Stack.Screen name="reels/saved" options={{ title: 'Saved reels' }} />
          </Stack>
          </View>
          <OfflineBanner />
          <FeatureFlagsSync />
          <NotificationTaps />
          <LaunchIntro onReady={hideSplash} />
          </ToastProvider>
        </AppProvider>
      </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

/**
 * Tapping an order or back-in-stock notification opens that order / product;
 * the app-icon badge follows the Updates unread count; a push that arrives
 * while the app is open refreshes the Updates list and orders.
 */
function NotificationTaps() {
  useNotificationTaps();
  useInboxBadgeSync();
  useRefreshOnNotification();
  return null;
}

/**
 * Last line of defence: if any screen throws while rendering, show a branded
 * "Something went wrong · Try again" instead of a blank white screen (or, in a
 * release build, the app closing). expo-router renders this in place of the
 * route that crashed; `retry` re-mounts it.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useCrashReport(error);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ErrorState message="This screen hit a problem. Please try again." onRetry={retry} />
    </View>
  );
}
