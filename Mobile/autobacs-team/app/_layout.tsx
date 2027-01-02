/**
 * App root: fonts, providers, and which screens exist right now.
 *   signed out                     → Login only
 *   signed in, HR profile loaded   → tabs + face check + forms
 *   signed in, /hr/me failed       → a plain message (no profile yet / offline) with retry + sign out
 * `Stack.Protected` removes screens the current state does not allow, so a deep
 * link cannot open them.
 */
import { useEffect, useState } from 'react';
import { Appearance, AppState, useColorScheme, View } from 'react-native';
import { router, Stack, type ErrorBoundaryProps, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts, Montserrat_700Bold, Montserrat_800ExtraBold } from '@expo-google-fonts/montserrat';
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import { retryOnce } from '../src/net/connectivity';
import { SessionProvider, useSession } from '../src/auth/session';
import { ApiError, errorMessage, IS_MOCK } from '../src/api';
import { PunchProvider } from '../src/punch/PunchProvider';
import { AlarmProvider } from '../src/alarms/AlarmProvider';
import { registerForPush, retryPushIfAllowed, setForegroundHandler, usePushTaps } from '../src/push/push';
import { useMarkRead } from '../src/notifications/useInbox';
import { useOtaUpdateCheck } from '../src/updates/useOtaUpdate';
import { wireAppFocus } from '../src/lib/freshness';
import { reportMissingNativeModules } from '../src/lib/nativeModule';
import { installCrashReports, useCrashReport } from '../src/lib/crashReports';
import { applyTheme, colors, currentTheme, font, spacing } from '../src/theme';
import { resolveScheme, settingsStore, textScale, themeSwitch, useSettings } from '../src/settings';
import { AdminSetup } from '../src/staff/AdminSetup';
import { useCapabilities } from '../src/auth/capabilities';
import { AppLock } from '../src/settings/AppLock';
import { Button, Card, haptic, Logo, OfflineBanner, Screen, T } from '../src/ui';
import { Text } from '../src/ui/selectable';

installCrashReports('autobacs-team');
SplashScreen.preventAutoHideAsync().catch(() => {});
reportMissingNativeModules();
setForegroundHandler();
wireAppFocus();

const queryClient = new QueryClient({
  // Haptics for writes, in one place: a failed write buzzes (unless the screen
  // marked it background with meta.haptic === false); a write marked
  // meta.haptic === true ticks only once the SERVER has confirmed it.
  mutationCache: new MutationCache({
    onError: (_e, _v, _r, mutation) => {
      if (mutation.options.meta?.haptic !== false) haptic.error();
    },
    onSuccess: (_d, _v, _r, mutation) => {
      if (mutation.options.meta?.haptic === true) haptic.success();
    },
  }),
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: retryOnce },
    // Writes are never retried automatically; punches retry through the queue.
    mutations: { retry: 0 },
  },
});

export default function RootLayout() {
  useOtaUpdateCheck();
  const [fontsLoaded] = useFonts({ DMSans_400Regular, DMSans_500Medium, DMSans_700Bold, Montserrat_700Bold, Montserrat_800ExtraBold });
  // Saved settings first, so the first screen is already in the chosen theme.
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  useEffect(() => {
    void settingsStore.load().finally(() => setSettingsLoaded(true));
  }, []);
  const themeKey = useLiveTheme();
  if (!fontsLoaded || !settingsLoaded) return null;
  return (
    <SafeAreaProvider>
      {/* Feeds the keyboard's live height to every Screen, so the box being typed in stays above it. */}
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            {/* A new key re-mounts every screen, so all of them redraw in the new theme. */}
            <View key={themeKey} style={{ flex: 1, backgroundColor: colors.bg }}>
              <StatusBar style={currentTheme().scheme === 'dark' ? 'light' : 'dark'} />
              <Gate />
              <OfflineBanner />
              {IS_MOCK ? <DemoRibbon /> : null}
            </View>
            {/* Outside the keyed View: changing the theme must not lock the app again. */}
            <AppLock />
          </SessionProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

/**
 * Light / Dark / Same as phone, and the text size, from Settings. The tokens
 * are switched before any screen reads them (during this render), and the
 * returned key changes whenever they do.
 */
function useLiveTheme(): string {
  const s = useSettings();
  const phone = useColorScheme();
  // While the app forces Light or Dark, useColorScheme() reports the forced
  // one; "Same as phone" un-forces it, and the phone's own scheme arrives as a
  // change event right after.
  useEffect(() => {
    Appearance.setColorScheme?.(s.appearance === 'system' ? 'unspecified' : s.appearance);
  }, [s.appearance]);
  const scheme = resolveScheme(s.appearance, phone);
  const scale = textScale(s.textSize);
  const now = currentTheme();
  if (now.scheme !== scheme || now.textScale !== scale) applyTheme(scheme, scale);
  return `${scheme}-${scale}`;
}

const header = () => ({
  headerStyle: { backgroundColor: colors.card },
  headerTintColor: colors.ink,
  headerTitleStyle: { fontFamily: font.heading, fontSize: 17, color: colors.ink },
  headerBackButtonDisplayMode: 'minimal' as const,
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.bg },
});

function Gate() {
  const { phase, employee, employeeError, retry, signOut } = useSession();

  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [phase]);

  // Phone notifications: (re-)register on every signed-in launch — the token
  // can change, and the server moves it if someone else used this phone.
  const ready = phase === 'signedIn' && !!employee;
  useEffect(() => {
    if (!ready || IS_MOCK) return;
    void registerForPush();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void retryPushIfAllowed();
    });
    return () => sub.remove();
  }, [ready, employee?.id]);
  // A tapped push opens its screen and counts as read in the bell list.
  const markRead = useMarkRead();
  usePushTaps(ready, (id) => markRead.mutate([id]));
  // After a theme change the screens start again from Today: go back to Settings.
  useEffect(() => {
    if (!ready || !themeSwitch.reopen) return;
    themeSwitch.reopen = false;
    const t = setTimeout(() => router.push('/settings' as Href), 0);
    return () => clearTimeout(t);
  }, [ready]);

  if (phase === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  if (phase === 'signedIn' && !employee) {
    const noProfile = employeeError instanceof ApiError && employeeError.status === 404 && !employeeError.notAvailable;
    return <NotReady noProfile={noProfile} error={employeeError} retry={retry} onSignOut={() => void signOut()} />;
  }

  const signedIn = phase === 'signedIn' && !!employee;
  const stack = (
    <Stack screenOptions={header()}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="face/consent" options={{ title: 'Set up face check' }} />
        <Stack.Screen name="face/check" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="fix-day" options={{ title: 'Ask HR to fix a day', presentation: 'modal' }} />
        <Stack.Screen name="day/[date]" options={{ title: 'Day' }} />
        <Stack.Screen name="staff-day/[id]/[date]" options={{ title: 'Day' }} />
        <Stack.Screen name="request/[kind]/[id]" options={{ title: 'Request' }} />
        <Stack.Screen name="payslip/[id]" options={{ title: 'Payslip' }} />
        <Stack.Screen name="marks" options={{ title: 'Late and early marks' }} />
        <Stack.Screen name="documents" options={{ title: 'My documents' }} />
        <Stack.Screen name="holidays" options={{ title: 'Holidays' }} />
        <Stack.Screen name="team-calendar" options={{ title: 'Team calendar' }} />
        <Stack.Screen name="calendar/index" options={{ title: 'Company calendar' }} />
        <Stack.Screen name="calendar/[id]" options={{ title: 'Calendar' }} />
        <Stack.Screen name="calendar/history" options={{ title: 'History of changes' }} />
        <Stack.Screen name="calendar/search" options={{ title: 'Search the calendar' }} />
        <Stack.Screen name="calendar/edit" options={{ title: 'Add to the calendar', presentation: 'modal' }} />
        <Stack.Screen name="calendar/hr" options={{ title: 'HR', presentation: 'modal' }} />
        <Stack.Screen name="today" options={{ title: 'Today at work' }} />
        {/* HR only (a team head may open the board and the alarm answers): each screen also checks, and the server refuses anyone else. */}
        <Stack.Screen name="staff/index" options={{ title: 'All staff' }} />
        <Stack.Screen name="staff/[id]" options={{ title: 'Staff' }} />
        <Stack.Screen name="staff/edit" options={{ title: 'Employee' }} />
        <Stack.Screen name="staff/logins" options={{ title: 'Logins' }} />
        <Stack.Screen name="staff/setup-many" options={{ title: 'Set up several people' }} />
        <Stack.Screen name="staff/tools" options={{ title: 'HR tools' }} />
        <Stack.Screen name="staff/history" options={{ title: 'HR history' }} />
        <Stack.Screen name="staff/board" options={{ title: 'Attendance board' }} />
        <Stack.Screen name="staff/alarm-answers" options={{ title: 'Alarm answers' }} />
        <Stack.Screen name="staff/late-early" options={{ title: 'Late and early' }} />
        <Stack.Screen name="staff/notices" options={{ title: 'Announcements' }} />
        <Stack.Screen name="staff/notice" options={{ title: 'Announcement' }} />
        <Stack.Screen name="staff/careers" options={{ title: 'Careers' }} />
        <Stack.Screen name="staff/applicant/[id]" options={{ title: 'Applicant' }} />
        <Stack.Screen name="staff/comp-off" options={{ title: 'Comp-off balances' }} />
        <Stack.Screen name="staff/payroll" options={{ title: 'Payroll' }} />
        <Stack.Screen name="staff/rules" options={{ title: 'Attendance rules' }} />
        <Stack.Screen name="staff/sites" options={{ title: 'Work sites and shifts' }} />
        <Stack.Screen name="staff/hr-settings" options={{ title: 'HR settings' }} />
        <Stack.Screen name="staff/leave-types" options={{ title: 'Leave types' }} />
        <Stack.Screen name="staff/year-end" options={{ title: 'Close the leave year' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="announcements/index" options={{ title: 'Announcements' }} />
        <Stack.Screen name="announcements/[id]" options={{ title: 'Announcement' }} />
        <Stack.Screen name="alarm" options={{ title: 'Attendance alarm', presentation: 'modal' }} />
        <Stack.Screen name="alarm-tone" options={{ title: 'Alarm tone' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack.Protected>
    </Stack>
  );
  return signedIn ? (
    <PunchProvider employeeId={employee!.id}>
      <AlarmProvider employeeId={employee!.id}>{stack}</AlarmProvider>
    </PunchProvider>
  ) : stack;
}

/** Signed in, but there is no employee record to open the app with. An Admin makes their own; anyone else asks HR. */
function NotReady({ noProfile, error, retry, onSignOut }: { noProfile: boolean; error: unknown; retry: () => void; onSignOut: () => void }) {
  const admin = !!useCapabilities().isAdmin && noProfile;
  return (
    <Screen edges={['top', 'bottom']}>
      <Logo />
      <Card style={{ gap: spacing.md, marginTop: spacing.xl }}>
        <T kind="h2">{admin ? 'One step left' : noProfile ? 'Your HR profile is not ready' : 'Could not load your details'}</T>
        {admin ? <AdminSetup onDone={retry} /> : (
          <>
            <T>{noProfile ? 'You are signed in, but HR has not set up your employee profile yet. Ask HR, then tap Try again.' : errorMessage(error)}</T>
            <Button label="Try again" variant="primary" onPress={retry} />
          </>
        )}
        <Button label="Sign out" variant="ghost" onPress={onSignOut} />
      </Card>
    </Screen>
  );
}

/**
 * The crash screen. expo-router shows this instead of a white screen when a
 * screen throws while rendering; "Try again" re-mounts the route. It sits
 * outside the providers, so it uses only plain components.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useCrashReport(error);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: 64, paddingHorizontal: spacing.lg, gap: spacing.xl }}>
      <Logo />
      <Card style={{ gap: spacing.md, alignItems: 'center' }}>
        <T kind="h2">Something went wrong</T>
        <T style={{ textAlign: 'center' }}>
          This screen hit a problem. Your attendance and requests are safe on our server. Please try again.
        </T>
        <Button label="Try again" variant="primary" icon="refresh" onPress={() => void retry()} style={{ alignSelf: 'stretch' }} />
      </Card>
    </View>
  );
}

/** Makes it impossible to mistake demo data for the real thing. */
function DemoRibbon() {
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', bottom: 92, right: 12, backgroundColor: colors.warnSoft, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 }}
    >
      <Text style={{ fontFamily: font.bold, fontSize: 10, color: colors.warn, letterSpacing: 1 }}>DEMO DATA</Text>
    </View>
  );
}
