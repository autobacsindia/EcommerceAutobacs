/**
 * "Continue with Apple" (iPhone only) and "Continue with Google" for the
 * sign-in and sign-up screens. Same account rule as the website's Google
 * button: a new email gets an account, an existing one signs in.
 *
 * Apple's App Review rule 4.8: an app offering Google sign-in must offer Sign
 * in with Apple as an equal option, so on iPhone Apple's own button comes
 * first, the same size as Google's.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { colors, radius, spacing, type } from '../theme';
import { PremiumButton } from '../ui';
import { useApp } from '../store';
import { GoogleSignInCancelled } from './googleSignIn';
import { appleSignInAvailable } from './appleSignIn';
import { appleErrorMessage, isAppleCancel } from './appleRules';
import { Text } from '../ui/selectable';

const BUTTON_HEIGHT = 52;

export function GoogleButton({ onDone, onError }: { onDone: () => void; onError: (message: string) => void }) {
  const { signInWithGoogle, signInWithApple } = useApp();
  const [busy, setBusy] = useState<'google' | 'apple' | null>(null);
  const [appleReady, setAppleReady] = useState(false);

  useEffect(() => {
    let live = true;
    void appleSignInAvailable().then((ok) => live && setAppleReady(ok));
    return () => {
      live = false;
    };
  }, []);

  const pressGoogle = async () => {
    if (busy) return;
    onError('');
    setBusy('google');
    try {
      await signInWithGoogle();
      onDone();
    } catch (err) {
      // Backing out of Google is a choice, not a failure: say nothing.
      if (!(err instanceof GoogleSignInCancelled)) onError((err as Error).message || 'Google sign-in did not finish. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const pressApple = async () => {
    if (busy) return;
    onError('');
    setBusy('apple');
    try {
      await signInWithApple();
      onDone();
    } catch (err) {
      if (!isAppleCancel(err)) {
        const e = err as { code?: string; message?: string };
        onError(appleErrorMessage(e.code, e.message));
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <View>
      <View style={s.divider}>
        <View style={s.line} />
        <Text style={s.or}>or</Text>
        <View style={s.line} />
      </View>
      {appleReady && (
        <View style={[s.apple, busy && s.dim]} pointerEvents={busy ? 'none' : 'auto'}>
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={radius.md}
            style={s.appleButton}
            onPress={pressApple}
          />
        </View>
      )}
      <PremiumButton
        label="Continue with Google"
        variant="outline"
        icon="logo-google"
        onPress={pressGoogle}
        loading={busy === 'google'}
        full
        accessibilityLabel="Continue with Google"
      />
    </View>
  );
}

const s = StyleSheet.create({
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginVertical: spacing.lg },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  or: { ...type.small, color: colors.muted },
  apple: { marginBottom: spacing.md },
  appleButton: { width: '100%', height: BUTTON_HEIGHT },
  dim: { opacity: 0.6 },
});
