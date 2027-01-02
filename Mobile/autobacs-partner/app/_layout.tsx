/**
 * App root: fonts, providers, and WHICH screens exist for the current supplier.
 *
 * Access is decided only from the server's account status (GET /partner/me):
 *   signed out                          → welcome / sign-up / sign-in / forgot
 *   email_unverified (signed in)        → email code
 *   draft · changes_requested · in_review · rejected · suspended → onboarding (form or status)
 *   approved                            → products, profile, add/edit product
 *   approved + mustChangePassword       → choose your own password (login made by procurement)
 * `Stack.Protected` removes the other screens entirely, so a deep link cannot
 * reach a screen the supplier's status does not allow.
 */
import { useCallback, useEffect, useRef } from 'react';
import { router, Stack, usePathname, type ErrorBoundaryProps, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { AppState, Platform, View } from 'react-native';
import { focusManager, MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { retryOnce } from '../src/net/connectivity';
import { wireAppFocus } from '../src/net/appFocus';
import { AppLock } from '../src/settings/AppLock';
import { installCrashReports, useCrashReport } from '../src/lib/crashReports';
import { isLookSafeRoute } from '../src/settings/settings';
import { useFonts, Montserrat_700Bold, Montserrat_800ExtraBold } from '@expo-google-fonts/montserrat';
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import { ME_KEY, SessionProvider, useSession } from '../src/auth/session';
import { openTarget, updatesKey } from '../src/features/updates';
import { registerForPush, setForegroundHandler, usePush } from '../src/push/push';
import { ApiError, errorMessage, IS_MOCK } from '../src/api';
import { colors, currentLook, font } from '../src/theme';
import { getSettings, SettingsProvider, takeReturnPath, usePushSettingsChange, useSettings } from '../src/settings/SettingsProvider';
import { Button, EmptyState, ErrorState, haptic, Logo, OfflineBanner, Screen } from '../src/ui';
import { Text } from '../src/ui/selectable';

installCrashReports('autobacs-partner');
SplashScreen.preventAutoHideAsync().catch(() => {});
// Phones: refetch on "focus" = the app coming back to the foreground (web already has window focus).
if (Platform.OS !== 'web') wireAppFocus(focusManager, AppState);
setForegroundHandler(getSettings);

// The server says "set your own password first" (e.g. procurement reset it while
// the app was open): reload /me so the gate shows the set-password screen. The same
// when procurement switched buying or selling off: the tabs follow the new roles.
const onApiError = (err: unknown) => {
  if (err instanceof ApiError && (err.code === 'PASSWORD_CHANGE_REQUIRED' || err.code === 'SUPPLIER_ROLE')) void queryClient.invalidateQueries({ queryKey: ME_KEY });
};

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  // Haptics for writes, in one place: a failed write buzzes (unless the screen
  // marked it background with meta.haptic === false); a write the screen marked
  // meta.haptic === true ticks once the SERVER confirms — never before.
  mutationCache: new MutationCache({
    onError: (err, _v, _r, mutation) => {
      onApiError(err);
      if (mutation.options.meta?.haptic !== false) haptic.error();
    },
    onSuccess: (_d, _v, _r, mutation) => {
      if (mutation.options.meta?.haptic === true) haptic.success();
    },
  }),
  defaultOptions: {
    // Supplier data is the supplier's own and changes when procurement acts:
    // short freshness, refetch on focus so a status change shows up promptly.
    queries: { staleTime: 15_000, gcTime: 5 * 60_000, retry: retryOnce },
    // Never retry a write automatically — the user decides to try again.
    mutations: { retry: 0 },
  },
});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ DMSans_400Regular, DMSans_500Medium, DMSans_700Bold, Montserrat_700Bold, Montserrat_800ExtraBold });
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      {/* Feeds the keyboard's live height to every Screen, so the box being typed in stays above it. */}
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <SettingsProvider>
            <SessionProvider>
              <Gate />
            </SessionProvider>
          </SettingsProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

const ONBOARDING = new Set(['draft', 'changes_requested', 'in_review', 'rejected', 'suspended']);

function Gate() {
  const { phase, account, accountError, retryAccount, signOut } = useSession();
  const { lookKey, setLookHold } = useSettings();
  const pathname = usePathname();
  // A form is open: hold look changes the phone makes (automatic dark mode).
  useEffect(() => setLookHold(!isLookSafeRoute(pathname)), [pathname, setLookHold]);
  // After a look change re-mounted the screens, open the screen the supplier was
  // on again (Settings, or a list for a phone-made change), on top of the start
  // screen so Back still works.
  const shownKey = useRef(lookKey);
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (shownKey.current === lookKey) return;
    shownKey.current = lookKey;
    const to = takeReturnPath() ?? lastPath.current;
    if (to && to !== '/' && pathname !== to) router.push(to as Href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookKey]);
  // Declared after the effect above, so there it still holds the pre-re-mount path.
  useEffect(() => {
    lastPath.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [phase]);

  // Pushes: register on every launch once signed in (any status — a supplier
  // waiting for review is told when procurement decides). Fails soft.
  const accountId = account?.id;
  useEffect(() => {
    if (accountId) void registerForPush(getSettings());
  }, [accountId]);
  // Settings → Notifications changed: tell the server now (on or off, muted kinds).
  usePushSettingsChange((s) => {
    if (accountId) void registerForPush(s);
  });
  // A tap opens its screen only once those screens exist (approved); before
  // that the app opens on the onboarding/status screen, which shows the news.
  const canOpen = account?.status === 'approved' && account?.mustChangePassword !== true;
  usePush({
    enabled: canOpen,
    open: openTarget,
    onReceive: useCallback(() => void queryClient.invalidateQueries({ queryKey: updatesKey }), []),
  });

  if (phase === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  // Token present but /me failed (offline, server down): say so, offer retry.
  if (phase === 'signedIn' && !account) {
    return (
      <Screen edges={['top', 'bottom']} scroll={false} contentStyle={{ padding: 16 }}>
        {/* Without it the phone's clock and battery are white on this light page. */}
        <StatusBar style={currentLook().scheme === 'dark' ? 'light' : 'dark'} />
        <Logo size={36} style={{ marginTop: 8 }} />
        <ErrorState message={errorMessage(accountError)} onRetry={retryAccount} />
        <Button label="Sign out" variant="ghost" onPress={() => void signOut()} />
        <OfflineBanner />
      </Screen>
    );
  }

  const signedOut = phase === 'signedOut';
  const status = account?.status;
  const unverified = status === 'email_unverified';
  const onboarding = !!status && ONBOARDING.has(status);
  // A login procurement made / reset: nothing else opens until they choose their own password.
  const mustChange = status === 'approved' && account?.mustChangePassword === true;
  const approved = status === 'approved' && !mustChange;

  return (
    <>
      <StatusBar style={currentLook().scheme === 'dark' ? 'light' : 'dark'} />
      {/* A new look re-mounts the screens so every one of them renders with it (src/theme.ts). */}
      <Stack
        key={lookKey}
        screenOptions={{
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.ink,
          headerTitleStyle: { fontFamily: font.heading, fontSize: 17, color: colors.ink },
          headerBackButtonDisplayMode: 'minimal',
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        {/* Help is plain information: reachable in every state, signed in or not. */}
        <Stack.Screen name="help" options={{ title: 'Help' }} />
        {/* Settings too: appearance and text size matter before signing in. */}
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Protected guard={signedOut}>
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="sign-up" options={{ title: 'Create your account' }} />
          <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
          <Stack.Screen name="forgot" options={{ title: 'Reset password' }} />
        </Stack.Protected>
        <Stack.Protected guard={unverified}>
          <Stack.Screen name="verify" options={{ title: 'Check your email', headerBackVisible: false }} />
        </Stack.Protected>
        <Stack.Protected guard={onboarding}>
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={mustChange}>
          <Stack.Screen name="set-password" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={approved}>
          <Stack.Screen name="(app)" options={{ headerShown: false }} />
          <Stack.Screen name="listing/new" options={{ title: 'Add a product', presentation: 'modal' }} />
          <Stack.Screen name="listing/[id]/index" options={{ title: 'Product' }} />
          <Stack.Screen name="listing/[id]/edit" options={{ title: 'Edit product', presentation: 'modal' }} />
          <Stack.Screen name="listing/[id]/stock" options={{ title: 'Stock changes' }} />
          <Stack.Screen name="listing/[id]/serials" options={{ title: 'Serial numbers' }} />
          <Stack.Screen name="reorder" options={{ title: 'Reorder list' }} />
          <Stack.Screen name="enquiry/[id]" options={{ title: 'Enquiry' }} />
          <Stack.Screen name="expenses/index" options={{ title: 'My expenses' }} />
          <Stack.Screen name="import" options={{ title: 'Add or update from CSV', presentation: 'modal' }} />
          <Stack.Screen name="scan" options={{ title: 'Scan to check', presentation: 'modal' }} />
          <Stack.Screen name="stock-session" options={{ title: 'Stock', presentation: 'modal' }} />
          <Stack.Screen name="stock-report" options={{ title: 'Stock report' }} />
          <Stack.Screen name="sales" options={{ title: 'What sells' }} />
          <Stack.Screen name="statement" options={{ title: 'Monthly statement' }} />
          <Stack.Screen name="quick-edit" options={{ title: 'Price and stock', presentation: 'modal' }} />
          <Stack.Screen name="stock-takes/index" options={{ title: 'Stock takes' }} />
          <Stack.Screen name="stock-takes/[id]" options={{ title: 'Stock take' }} />
          <Stack.Screen name="labels" options={{ title: 'Print labels' }} />
          <Stack.Screen name="godowns" options={{ title: 'Godowns' }} />
          <Stack.Screen name="serials" options={{ title: 'Find a serial' }} />
          <Stack.Screen name="shop-item/[id]" options={{ title: 'Product' }} />
          <Stack.Screen name="shop-filter" options={{ title: 'Filter', presentation: 'modal' }} />
          <Stack.Screen name="send-order" options={{ title: 'Send order' }} />
          <Stack.Screen name="quote/[id]" options={{ title: 'Quote' }} />
          <Stack.Screen name="order/[id]" options={{ title: 'Order' }} />
          <Stack.Screen name="expenses/edit" options={{ title: 'Expense', presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
      <OfflineBanner />
      <AppLock signedIn={phase === 'signedIn'} onSignOut={() => void signOut()} />
      {IS_MOCK ? <MockRibbon /> : null}
    </>
  );
}

/**
 * The crash screen. expo-router renders this instead of a white screen when any
 * screen throws while rendering; "Try again" re-mounts the route. It lives
 * outside the providers' children, so it uses only plain components.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useCrashReport(error);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 64, paddingHorizontal: 16 }}>
      <Logo size={36} />
      <EmptyState
        icon="warning-outline"
        title="Something went wrong"
        body="This screen hit a problem. Your data is safe on our server. Please try again."
        action={<Button label="Try again" icon="refresh" onPress={() => void retry()} />}
      />
    </View>
  );
}

/** Makes it impossible to mistake the dev mock for the real server. */
function MockRibbon() {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 54, right: 10, backgroundColor: colors.goldSoft, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ fontFamily: font.bold, fontSize: 10, color: colors.gold }}>DEMO DATA</Text>
    </View>
  );
}
