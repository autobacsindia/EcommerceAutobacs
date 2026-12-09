import { useState } from 'react';
import { View } from 'react-native';
import { IS_MOCK, errorMessage } from '../src/api';
import { googleErrorMessage } from '../src/lib/googleSignIn';
import { useSession } from '../src/auth/session';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Field, Logo, PasswordField, Screen, T } from '../src/ui';
import { HeroShell, HERO_OVERLAP } from '../src/ui/Hero';

export default function Login() {
  const { signIn, signInWithGoogle } = useSession();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      if (IS_MOCK) {
        await signInWithGoogle('demo', 'demo');
        return;
      }
      // Loaded on demand: the browser sheet is a native module the web preview does not have.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { askGoogle } = require('../src/auth/google') as typeof import('../src/auth/google');
      const attempt = await askGoogle();
      if (!attempt.ok) {
        setError(googleErrorMessage(attempt.reason));
        return;
      }
      await signInWithGoogle(attempt.code, attempt.verifier);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <HeroShell>
        <Logo size={44} onDark />
        <View style={{ gap: 4, marginTop: spacing.xl }}>
          <T kind="h1" style={{ color: colors.white, fontSize: 28, lineHeight: 34 }}>Sign in</T>
          <T kind="small" style={{ color: colors.white, opacity: 0.85 }}>Use the same staff login as RV web (the Autobacs staff panel).</T>
        </View>
      </HeroShell>
      <Card style={{ gap: spacing.md, marginTop: -HERO_OVERLAP - spacing.md, borderRadius: radius.xl }}>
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
        <Button label="Sign in" variant="primary" loading={busy} disabled={googleBusy} onPress={() => void submit()} />
        <T kind="small" style={{ textAlign: 'center' }}>or</T>
        <Button label="Continue with Google" icon="logo-google" loading={googleBusy} disabled={busy} onPress={() => void google()} />
        <T kind="small" style={{ textAlign: 'center' }}>
          Works if you sign in to RV web with Google. Use the same Google account.
        </T>
      </Card>
      <T kind="small" style={{ textAlign: 'center' }}>
        Forgot your password? Ask your team head or the admin to reset it.
      </T>
    </Screen>
  );
}
