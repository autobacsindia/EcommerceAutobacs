/**
 * App lock: covers the app until fingerprint, face or the phone's PIN passes.
 * Off by default; turned on in Settings. When it locks is lockRules.ts. The
 * screens stay mounted underneath, so a half-filled form is still there after.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Modal, Platform, StyleSheet, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { Ionicons } from '@expo/vector-icons';
import { FullWindowOverlay } from 'react-native-screens';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { shouldLock, tripNow, unlockStep, type Away, type LockSupport } from './lockRules';
import { getPrefs, setPrefs, usePrefs } from './store';

type LocalAuth = typeof import('expo-local-authentication');
/** Loaded only when this build ships it: an older install that got this code over the air must not crash. */
function localAuth(): LocalAuth | null {
  try {
    if (Platform.OS === 'web' || !requireOptionalNativeModule('ExpoLocalAuthentication')) return null;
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

/** Above everything, open sheets and pop-ups included (those sit in windows of their own). */
function OnTop({ children }: { children: ReactNode }) {
  if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return <Modal visible animationType="none" onRequestClose={() => BackHandler.exitApp()}>{children}</Modal>;
}

export function AppLock({ appName, signedOut, onSignOut, onTurnedOff }: {
  appName: string;
  /** Nobody is signed in: nothing to protect, and signing in is proof enough. */
  signedOut: boolean;
  onSignOut: () => void;
  onTurnedOff: () => void;
}) {
  const { appLock } = usePrefs();
  const [locked, setLocked] = useState(() => getPrefs().appLock);
  const away = useRef<Away>(null);
  const asking = useRef(false);
  const on = appLock && !signedOut;
  if (locked && !on) setLocked(false);

  const unlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      if (unlockStep(await lockSupport()) === 'open_and_turn_off') {
        await setPrefs({ appLock: false }).catch(() => undefined);
        setLocked(false);
        onTurnedOff();
      } else if (await confirmIdentity(`Unlock ${appName}`)) setLocked(false);
    } finally {
      asking.current = false;
    }
  }, [appName, onTurnedOff]);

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

  // Ask straight away when the lock shows (the button is there if they cancel).
  useEffect(() => {
    if (locked && on && AppState.currentState === 'active') void unlock();
  }, [locked, on, unlock]);

  if (!locked || !on) return null;
  return (
    <OnTop>
      <View style={styles.wrap} accessibilityViewIsModal>
        <Ionicons name="lock-closed" size={48} color={colors.green} />
        <T kind="h1">{appName} is locked</T>
        <T style={styles.sub}>Use your fingerprint, face or phone PIN to open it.</T>
        <Button label="Unlock" variant="primary" icon="finger-print" onPress={() => void unlock()} style={styles.button} />
        <Button label="Sign out" variant="ghost" onPress={onSignOut} style={styles.button} />
      </View>
    </OnTop>
  );
}

const styles = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFill, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  sub: { textAlign: 'center' },
  button: { alignSelf: 'stretch' },
});
