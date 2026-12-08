/**
 * "Continue with Google" for the sign-in and sign-up screens. Same account
 * rule as the website's Google button: a new Google email gets an account, an
 * existing one signs in.
 */
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../theme';
import { PremiumButton } from '../ui';
import { useApp } from '../store';
import { GoogleSignInCancelled } from './googleSignIn';

export function GoogleButton({ onDone, onError }: { onDone: () => void; onError: (message: string) => void }) {
  const { signInWithGoogle } = useApp();
  const [busy, setBusy] = useState(false);

  const press = async () => {
    if (busy) return;
    onError('');
    setBusy(true);
    try {
      await signInWithGoogle();
      onDone();
    } catch (err) {
      // Backing out of Google is a choice, not a failure: say nothing.
      if (!(err instanceof GoogleSignInCancelled)) onError((err as Error).message || 'Google sign-in did not finish. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <View style={s.divider}>
        <View style={s.line} />
        <Text style={s.or}>or</Text>
        <View style={s.line} />
      </View>
      <PremiumButton label="Continue with Google" variant="outline" icon="logo-google" onPress={press} loading={busy} full accessibilityLabel="Continue with Google" />
    </View>
  );
}

const s = StyleSheet.create({
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginVertical: spacing.lg },
  line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  or: { ...type.small, color: colors.muted },
});
