import { useState } from 'react';
import { Linking, View } from 'react-native';
import { errorMessage, IS_MOCK } from '../src/api';
import { askGoogle, GoogleSignInCancelled } from '../src/auth/googleSignIn';
import { useSession } from '../src/auth/session';
import { forgotPasswordUrl } from '../src/lib/webLinks';
import { colors, font, spacing } from '../src/theme';
import { Button, Card, Field, haptic, Logo, PasswordField, Screen, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

export default function Login() {
  const { signIn, signInWithGoogle } = useSession();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resetUrl = forgotPasswordUrl();

  const submit = async () => {
    if (!id.trim() || !password) {
      setError('Type your email or username and your password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(id, password);
    } catch (err) {
      haptic.error();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    if (busy || googleBusy) return;
    setGoogleBusy(true);
    setError(null);
    try {
      const { code, verifier } = IS_MOCK ? { code: '', verifier: '' } : await askGoogle();
      await signInWithGoogle(code, verifier);
    } catch (err) {
      // Closing the Google page is a choice, not a failure: say nothing.
      if (!(err instanceof GoogleSignInCancelled)) {
        haptic.error();
        setError(errorMessage(err));
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} contentStyle={{ paddingTop: spacing.xxl, gap: spacing.xl }}>
      <Logo size={44} />
      <View style={{ gap: 4 }}>
        <T kind="h1">Sign in</T>
        <T kind="small">Use the same staff login you use for the RV web staff panel.</T>
      </View>
      <Card style={{ gap: spacing.md }}>
        <Field
          label="Email or username"
          value={id}
          onChangeText={setId}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
        />
        <PasswordField
          label="Password"
          value={password}
          onChangeText={setPassword}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
        <Button label="Sign in" variant="primary" loading={busy} onPress={() => void submit()} />
        <Button label="Sign in with Google" variant="outline" icon="logo-google" loading={googleBusy} onPress={() => void google()} />
        <T kind="small" style={{ textAlign: 'center' }}>
          Google works for staff with an email login. It opens Google, then brings you back here.
        </T>
      </Card>
      <View style={{ alignItems: 'center', gap: spacing.sm }}>
        {resetUrl ? (
          <Pressable
            onPress={() => void Linking.openURL(resetUrl).catch(() => setError('Could not open the website. Please try again.'))}
            accessibilityRole="link"
            accessibilityHint="Opens the website to set a new password"
            hitSlop={10}
          >
            <T style={{ color: colors.green, fontFamily: font.bold }}>Forgot password?</T>
          </Pressable>
        ) : null}
        <T kind="small" style={{ textAlign: 'center' }}>
          {resetUrl
            ? 'If you sign in with a username, not an email, ask HR or your team head to reset it.'
            : 'Forgot your password? Ask HR or your team head to reset it.'}
        </T>
      </View>
    </Screen>
  );
}
