/**
 * App root: fonts, providers, and which screens exist right now.
 *   signed out          → Login only
 *   signed in           → tabs + chat / thread / new chat / chat info
 *   signed in, /chat/me failed → a plain message (not chat staff / offline) with retry + sign out
 * `Stack.Protected` removes screens the current state does not allow, so a deep
 * link cannot open them.
 */
import { useEffect } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { Ionicons } from '@expo/vector-icons';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts, Montserrat_700Bold, Montserrat_800ExtraBold } from '@expo-google-fonts/montserrat';
import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import { SessionProvider, useSession } from '../src/auth/session';
import { ApiError, errorMessage } from '../src/api';
import { ActionMenuHost } from '../src/ui/menu';
import { PhotoViewerHost } from '../src/chat/PhotoViewer';
import { CallProvider, useCalls } from '../src/calls/CallProvider';
import { hasNativeCalls, useOverLock } from '../src/calls/nativeCalls';
import { AppLock } from '../src/settings/AppLock';
import { useChatLive } from '../src/live/useChatLive';
import { LiveContext } from '../src/live/LiveContext';
import { useUnsentSender } from '../src/chat/deliver';
import { useShareIn } from '../src/share/useShareIn';
import { registerForPush, setForegroundHandler, usePushTaps, usePushTokenRefresh } from '../src/push/push';
import { useOtaUpdate } from '../src/updates/useOtaUpdate';
import { useSaveDraftsInBackground } from '../src/lib/drafts';
import { reportMissingNativeModules } from '../src/lib/nativeModule';
import { installCrashReports } from '../src/lib/crashReports';
import { colors, font, scheme, spacing } from '../src/theme';
import { Button, Card, Logo, Screen, T } from '../src/ui';
import { Text } from '../src/ui/selectable';

export { CrashScreen as ErrorBoundary } from '../src/ui/CrashScreen';

installCrashReports('rv-chats');
SplashScreen.preventAutoHideAsync().catch(() => {});
setForegroundHandler();
reportMissingNativeModules();
// The window behind every screen (seen during transitions and under the keyboard) matches the scheme.
void SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: 1 },
    mutations: { retry: 0 },
  },
});

export default function RootLayout() {
  useSaveDraftsInBackground();
  // The icon font is loaded here, once, before any screen draws. Left to load on
  // first use, every icon on the first screen starts its own download of the same
  // file at the same moment, and in Expo Go those clash ("Unable to download asset").
  const [fontsLoaded, fontError] = useFonts({
    ...Ionicons.font,
    DMSans_400Regular, DMSans_500Medium, DMSans_700Bold, Montserrat_700Bold, Montserrat_800ExtraBold,
  });
  // A font that fails to load must not leave the app blank: carry on with system fonts.
  if (!fontsLoaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <QueryClientProvider client={queryClient}>
            <SessionProvider>
              <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
              <Gate />
              <ActionMenuHost />
              <PhotoViewerHost />
              <UpdateBanner />
            </SessionProvider>
          </QueryClientProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const header = {
  headerStyle: { backgroundColor: colors.card },
  headerTintColor: colors.ink,
  headerTitleStyle: { fontFamily: font.heading, fontSize: 17, color: colors.ink },
  headerBackButtonDisplayMode: 'minimal' as const,
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.bg },
};

function Gate() {
  const { phase, me, meError, retry, signOut } = useSession();

  useEffect(() => {
    if (phase !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [phase]);

  const signedIn = phase === 'signedIn' && !!me;
  // Re-register on every signed-in launch — the token can change, and the
  // server moves it if someone else used this phone.
  useEffect(() => {
    if (signedIn) void registerForPush();
  }, [signedIn, me?.userId]);
  // Above the lock screen (a call answered there) no screen exists to open.
  const overLock = useOverLock();
  usePushTaps(signedIn && !overLock);
  usePushTokenRefresh(signedIn);
  const live = useChatLive(signedIn ? me!.userId : null);
  useShareIn(signedIn && !overLock);
  useUnsentSender(signedIn ? me!.userId : null, live);

  if (phase === 'loading') return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  if (phase === 'signedIn' && !me) {
    const notStaff = meError instanceof ApiError && meError.status === 403;
    return (
      <Screen edges={['top', 'bottom']}>
        <Logo />
        <Card style={{ gap: spacing.md, marginTop: spacing.xl }}>
          <T kind="h2">{notStaff ? 'RV Chat is for staff' : 'Could not open your chats'}</T>
          <T>{notStaff ? 'This login is not an active staff account. Ask your team head if that is wrong.' : errorMessage(meError)}</T>
          {notStaff ? null : <Button label="Try again" variant="primary" onPress={retry} />}
          <Button label="Sign out" variant="ghost" onPress={() => void signOut()} />
        </Card>
      </Screen>
    );
  }

  return (
    <LiveContext.Provider value={live}>
      <CallProvider meId={signedIn ? me!.userId : null}>
      <Stack screenOptions={header}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="chat/[id]" options={{ title: '' }} />
          <Stack.Screen name="thread/[id]" options={{ title: 'Thread' }} />
          <Stack.Screen name="starred" options={{ title: 'Starred messages' }} />
          <Stack.Screen name="threads" options={{ title: 'Threads' }} />
          <Stack.Screen name="deleted-groups" options={{ title: 'Deleted groups' }} />
          <Stack.Screen name="profile" options={{ title: 'Edit profile' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="info/[id]" options={{ title: 'Chat info' }} />
          <Stack.Screen name="media/[id]" options={{ title: 'Media, links and docs' }} />
          <Stack.Screen name="search-chat/[id]" options={{ title: 'Search' }} />
          <Stack.Screen name="new" options={{ title: 'New chat', presentation: 'modal' }} />
          <Stack.Screen name="forward" options={{ title: 'Forward to…', presentation: 'modal' }} />
          <Stack.Screen name="share" options={{ title: 'Send to…', presentation: 'modal' }} />
          <Stack.Screen name="new-space" options={{ title: 'New space', presentation: 'modal' }} />
          <Stack.Screen name="edit-group/[id]" options={{ title: 'Edit group', presentation: 'modal' }} />
          <Stack.Screen name="add-members/[id]" options={{ title: 'Add people', presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
      <AppLockHost enabled={signedIn} />
      </CallProvider>
    </LiveContext.Provider>
  );
}

/** The app lock, told whether a call is on (a call never gets locked behind it). */
function AppLockHost({ enabled }: { enabled: boolean }) {
  const calls = useCalls();
  const callOnTop = hasNativeCalls && !!calls?.busy && !calls.state.minimised;
  return <AppLock enabled={enabled} inCall={!!calls?.busy} callOnTop={callOnTop} />;
}

/** A new version was downloaded over the air: one tap to use it now. */
function UpdateBanner() {
  const { ready, restart } = useOtaUpdate();
  const overLock = useOverLock();
  if (!ready || overLock) return null;
  return (
    <View
      style={{
        position: 'absolute', left: 12, right: 12, bottom: 96, backgroundColor: colors.cam, borderRadius: 14,
        padding: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      }}
    >
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: colors.white, flex: 1 }}>A new version of the app is ready.</Text>
      <Text onPress={restart} accessibilityRole="button" style={{ fontFamily: font.bold, fontSize: 14, color: colors.greenOnDark }}>
        Restart now
      </Text>
    </View>
  );
}
