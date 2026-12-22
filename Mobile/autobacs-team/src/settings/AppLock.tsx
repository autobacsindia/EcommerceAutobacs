/**
 * App lock: covers the app until fingerprint, face or the phone's PIN passes.
 * Off by default; turned on in Settings. When it locks, and the screens it never
 * covers (clock in / out, face check, alarm), are in lockRules.ts. The screens
 * stay mounted underneath, so a half-filled form is still there after.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, BackHandler, Modal, Platform, StyleSheet, View } from 'react-native';
import { router, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { FullWindowOverlay } from 'react-native-screens';
import { useSession } from '../auth/session';
import { hasNativeModule } from '../lib/nativeModule';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { settingsStore, useSettings } from './index';
import { openWhileLocked, shouldLock, tripNow, unlockStep, type Away, type LockSupport } from './lockRules';

type LocalAuth = typeof import('expo-local-authentication');
/** Loaded only when this build ships it: an older install that got this code over the air must not crash. */
function localAuth(): LocalAuth | null {
  if (Platform.OS === 'web' || !hasNativeModule('ExpoLocalAuthentication')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-local-authentication') as LocalAuth;
  } catch {
    return null;
  }
}

export async function lockSupport(): Promise<LockSupport> {
  const LA = localAuth();
  if (!LA) return 'missing';
  try {
    return (await LA.getEnrolledLevelAsync()) === LA.SecurityLevel.NONE ? 'none' : 'ready';
  } catch {
    return 'unknown';
  }
}

/** Fingerprint, face or phone PIN. False when cancelled or failed; never throws. */
export async function confirmIdentity(prompt: string): Promise<boolean> {
  const LA = localAuth();
  if (!LA) return false;
  try {
    return (await LA.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel' })).success;
  } catch {
    return false;
  }
}

/** Takes the phone's prompt away (Android only: iPhones have no call for it). */
function closePrompt(): void {
  if (Platform.OS === 'android') void localAuth()?.cancelAuthenticate().catch(() => {});
}

/** Above everything, open sheets and pop-ups included (those sit in windows of their own). */
function OnTop({ children }: { children: ReactNode }) {
  if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return <Modal visible animationType="none" onRequestClose={() => BackHandler.exitApp()}>{children}</Modal>;
}

export function AppLock() {
  const { appLock } = useSettings();
  const { phase, employee } = useSession();
  const path = usePathname();
  const [locked, setLocked] = useState(() => settingsStore.get().appLock);
  const away = useRef<Away>(null);
  const asking = useRef(false);
  // Nobody signed in: nothing to protect, and signing in is proof enough.
  const signedOut = phase === 'signedOut';
  const on = appLock && !signedOut;
  if (locked && !on) setLocked(false);
  // Still locked on the clock-in, face and alarm screens; just not covering them.
  const showing = locked && on && !!employee && !openWhileLocked(path);

  const unlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      if (unlockStep(await lockSupport()) === 'open_and_turn_off') {
        await settingsStore.update({ appLock: false }).catch(() => undefined);
        setLocked(false);
        Alert.alert('App lock is off', 'This phone no longer has a screen lock, so App lock was turned off. Set one up in the phone’s settings to use it again.');
      } else if (await confirmIdentity('Unlock RV Team')) setLocked(false);
    } finally {
      asking.current = false;
    }
  }, []);

  useEffect(() => {
    if (!on) return undefined;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') away.current = { leftAt: Date.now(), trip: tripNow() };
      if (st === 'active') {
        if (shouldLock({ enabled: on, away: away.current, now: Date.now() })) setLocked(true);
        away.current = null;
      }
    });
    return () => sub.remove();
  }, [on]);

  // Ask straight away when the lock shows (the button is there if they cancel). An
  // alarm or clock-in opened meanwhile must not sit under the phone's prompt.
  useEffect(() => {
    if (!showing) return undefined;
    if (AppState.currentState === 'active') void unlock();
    return closePrompt;
  }, [showing, unlock]);

  if (!showing) return null;
  return (
    <OnTop>
      <View style={[styles.wrap, { backgroundColor: colors.bg }]} accessibilityViewIsModal>
        <Ionicons name="lock-closed" size={48} color={colors.green} />
        <T kind="h1">RV Team is locked</T>
        <T style={styles.sub}>Use your fingerprint, face or phone PIN to open it.</T>
        <Button label="Unlock" variant="primary" icon="finger-print" onPress={() => void unlock()} style={styles.button} />
        <Button label="Clock in or out" variant="ghost" icon="time-outline" onPress={() => router.dismissTo('/')} style={styles.button} />
      </View>
    </OnTop>
  );
}

const styles = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  sub: { textAlign: 'center' },
  button: { alignSelf: 'stretch' },
});
