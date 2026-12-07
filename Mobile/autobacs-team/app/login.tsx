import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { forgotPasswordUrl } from '../src/lib/webLinks';
import { colors, font, spacing } from '../src/theme';
import { Button, Card, Field, haptic, Logo, PasswordField, Screen, T } from '../src/ui';

export default function Login() {
  const { signIn } = useSession();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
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
        <T kind="small" style={{ textAlign: 'center' }}>
          Do you use Google sign-in on the website? Tap Forgot password once to set a password for this app.
        </T>
      </View>
    </Screen>
  );
}
