/**
 * App lock: covers the app until the phone's fingerprint, face or PIN passes.
 * Off until the supplier turns it on in Settings. Locks when the app starts and
 * after a while away (lockRules.ts). The screens stay mounted underneath, so a
 * half-typed form is still there after unlocking.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { Ionicons } from '@expo/vector-icons';
import { FullWindowOverlay } from 'react-native-screens';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';
import { isPicking, shouldLock, type Left } from './lockRules';
import { getSettings, useSettings } from './SettingsProvider';

type LocalAuth = typeof import('expo-local-authentication');
/** Null on web, in Expo Go and in an app build made before this package was added. */
function localAuth(): LocalAuth | null {
  if (Platform.OS === 'web') return null;
  try {
    if (requireOptionalNativeModule('ExpoLocalAuthentication') == null) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-local-authentication') as LocalAuth;
  } catch {
    return null;
  }
}

/** False only when the phone clearly says it has no screen lock; null when it cannot say. */
export async function phoneHasLock(): Promise<boolean | null> {
  const LA = localAuth();
  if (!LA) return false;
  try {
    return (await LA.getEnrolledLevelAsync()) !== LA.SecurityLevel.NONE;
  } catch {
    return null;
  }
}

/** Ask for the fingerprint, face or PIN once. */
export async function confirmIdentity(prompt: string): Promise<boolean> {
  const LA = localAuth();
  if (!LA) return false;
  try {
    return (await LA.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel' })).success;
  } catch {
    return false;
  }
}

export function AppLock({ signedIn, onSignOut }: { signedIn: boolean; onSignOut: () => void }) {
  const { settings, update } = useSettings();
  const on = signedIn && settings.appLock && !!localAuth();
  // Locked from the very first frame when it is on.
  const [locked, setLocked] = useState(() => signedIn && getSettings().appLock && !!localAuth());
  if (locked && !on) setLocked(false); // signed out, or turned off
  const left = useRef<Left | null>(null);
  const asking = useRef(false);

  const unlock = useCallback(async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      // The phone's own screen lock was removed: nothing can unlock us any more, so stop locking.
      if ((await phoneHasLock()) === false) update({ appLock: false });
      else if (await confirmIdentity('Unlock Autobacs Partner')) setLocked(false);
    } finally {
      asking.current = false;
    }
  }, [update]);

  useEffect(() => {
    if (!on) return undefined;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') left.current ??= { at: Date.now(), picking: isPicking() };
      if (st === 'active') {
        if (shouldLock(left.current, Date.now())) setLocked(true);
        left.current = null;
      }
    });
    return () => {
      sub.remove();
      left.current = null;
    };
  }, [on]);

  const show = locked && on;
  useEffect(() => {
    if (!show) return undefined;
    Keyboard.dismiss();
    if (AppState.currentState === 'active') void unlock(); // ask at once; the button is there if they cancel
    // Android Back must not walk the hidden screens.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => back.remove();
  }, [show, unlock]);

  if (!show) return null;
  return (
    <Cover>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, zIndex: 50, elevation: 50 }]} accessibilityViewIsModal>
        <Ionicons name="lock-closed" size={48} color={colors.green} />
        <T kind="h2">Autobacs Partner is locked</T>
        <T kind="small" style={{ textAlign: 'center' }}>Use your fingerprint, face or phone PIN to open it.</T>
        <Button label="Unlock" icon="finger-print" onPress={() => void unlock()} />
        <Button label="Log out" variant="ghost" onPress={onSignOut} />
      </View>
    </Cover>
  );
}

/** iOS shows modal screens above the whole app, so the lock needs a layer above those. */
function Cover({ children }: { children: ReactNode }) {
  return Platform.OS === 'ios' ? <FullWindowOverlay>{children}</FullWindowOverlay> : <>{children}</>;
}
