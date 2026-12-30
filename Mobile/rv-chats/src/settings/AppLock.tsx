/**
 * App lock screen: covers the app until fingerprint / face / phone PIN passes.
 * Locks at start-up (if on) and after LOCK_AFTER_MS away. Rendered inside the
 * CallProvider before its call screen, so an incoming call still shows on top.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { hasNativeModule } from '../lib/nativeModule';
import { colors, font, spacing } from '../theme';
import { Button } from '../ui';
import { shouldAsk, shouldLock } from './lockRules';
import { getSettings, useSettings } from './settings';
import { Text } from '../ui/selectable';

type LocalAuth = typeof import('expo-local-authentication');
function localAuth(): LocalAuth | null {
  if (Platform.OS === 'web' || !hasNativeModule('ExpoLocalAuthentication')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-local-authentication') as LocalAuth;
  } catch {
    return null;
  }
}

/** Can this phone lock the app (a fingerprint, face or screen lock is set up)? */
export async function canUseAppLock(): Promise<boolean> {
  const LA = localAuth();
  if (!LA) return false;
  try {
    return (await LA.getEnrolledLevelAsync()) !== LA.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

/** Ask once (used when turning App lock on, so nobody locks themselves out by mistake). */
export async function confirmIdentity(prompt: string): Promise<boolean> {
  const LA = localAuth();
  if (!LA) return false;
  try {
    return (await LA.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel' })).success;
  } catch {
    return false;
  }
}

// Whether the lock is up, for things that must wait behind it (a share from another app).
let lockUp = false;
const watchers = new Set<() => void>();
function setLockUp(v: boolean) {
  if (lockUp === v) return;
  lockUp = v;
  watchers.forEach((w) => w());
}
const watch = (w: () => void) => {
  watchers.add(w);
  return () => {
    watchers.delete(w);
  };
};
/** Right now, not as of the last draw. */
export const isAppLocked = (): boolean => lockUp;
export const useAppLocked = (): boolean => useSyncExternalStore(watch, () => lockUp, () => lockUp);

export function AppLock({ enabled, inCall, callOnTop = false }: { enabled: boolean; inCall: boolean; callOnTop?: boolean }) {
  const { appLock } = useSettings();
  const on = enabled && appLock && !!localAuth();
  // Locked from the start when it is on (read synchronously at boot).
  const [locked, setLocked] = useState(() => enabled && getSettings().appLock && !!localAuth());
  const leftAt = useRef<number | null>(null);
  const asking = useRef(false);
  const inCallRef = useRef(inCall);
  useEffect(() => {
    inCallRef.current = inCall;
  }, [inCall]);

  useEffect(() => {
    setLockUp(locked && on);
    return () => setLockUp(false);
  }, [locked, on]);

  const unlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      if (await confirmIdentity('Unlock RV Chat')) setLocked(false);
    } finally {
      asking.current = false;
    }
  }, []);

  useEffect(() => {
    if (!on) return undefined;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') leftAt.current = Date.now();
      if (st === 'active') {
        if (shouldLock({ enabled: on, inCall: inCallRef.current, leftAt: leftAt.current, now: Date.now() })) {
          // At once, not after the next draw: a share that arrives with this same event must wait.
          setLockUp(true);
          setLocked(true);
        }
        leftAt.current = null;
      }
    });
    return () => sub.remove();
  }, [on]);

  // Ask straight away when the lock shows (the button is there if they cancel).
  useEffect(() => {
    if (shouldAsk({ locked: locked && on, callOnTop, active: AppState.currentState === 'active' })) void unlock();
  }, [locked, on, callOnTop, unlock]);

  if (!locked || !on) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.wrap]} accessibilityViewIsModal>
      <Ionicons name="lock-closed" size={48} color={colors.greenText} />
      <Text style={styles.title}>RV Chat is locked</Text>
      <Text style={styles.sub}>Use your fingerprint, face or phone PIN to open it.</Text>
      <Button label="Unlock" variant="primary" icon="finger-print" onPress={() => void unlock()} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, zIndex: 50 },
  title: { fontFamily: font.heading, fontSize: 20, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 14.5, color: colors.muted, textAlign: 'center' },
});
