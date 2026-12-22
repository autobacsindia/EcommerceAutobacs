import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { hasParked, type SavedAccount } from '../src/auth/accounts';
import { askGoogle, GoogleSignInCancelled } from '../src/auth/googleSignIn';
import { Avatar } from '../src/ui/chat';
import { hasShare } from '../src/share/useShareIn';
import { colors, spacing } from '../src/theme';
import { Button, Card, Field, Logo, PasswordField, Screen, T } from '../src/ui';

export default function Login() {
  const { signIn, signInWithGoogle } = useSession();
  const [id, setId] = useState('');
  const [password, setPassword] = useState('');
  const [sharing] = useState(hasShare);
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
      const { code, verifier } = await askGoogle();
      await signInWithGoogle(code, verifier);
    } catch (err) {
      // Closing the Google page is a choice, not a failure: say nothing.
      if (!(err instanceof GoogleSignInCancelled)) setError(errorMessage(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} contentStyle={{ paddingTop: spacing.xxl, gap: spacing.xl }}>
      <Logo size={44} />
      <View style={{ gap: 4 }}>
        <T kind="h1">Sign in</T>
        <T kind="small">Use the same staff login you use for the RV web panel. Your chats are the same on both.</T>
      </View>
      {sharing ? <T style={{ color: colors.greenText }}>Sign in, then choose who to send it to.</T> : null}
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
        <Button label="Sign in" variant="primary" loading={busy} disabled={googleBusy} onPress={() => void submit()} />
        <Button label="Sign in with Google" variant="outline" icon="logo-google" loading={googleBusy} disabled={busy} onPress={() => void google()} />
        <T kind="small" style={{ textAlign: 'center' }}>
          Google works for staff with an email login. It opens Google, then brings you back here.
        </T>
      </Card>
      <T kind="small" style={{ textAlign: 'center' }}>
        Forgot your password? Ask HR or your team head to reset it.
      </T>
      <SavedAccounts />
    </Screen>
  );
}

/** Accounts still signed in on this phone (adding another account, or one whose session ended): one tap to go back. */
function SavedAccounts() {
  const { accounts, continueAs } = useSession();
  const [ready, setReady] = useState<SavedAccount[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    void Promise.all(accounts.map(async (a) => ((await hasParked(a.userId)) ? a : null))).then((list) => {
      if (!off) setReady(list.filter((a): a is SavedAccount => !!a));
    });
    return () => {
      off = true;
    };
  }, [accounts]);
  if (!ready.length) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="h2">Or carry on as</T>
      {ready.map((a) => (
        <View key={a.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Avatar name={a.name || '?'} url={a.avatarUrl} size={36} />
          <Button
            label={a.name || 'Saved account'}
            style={{ flex: 1 }}
            loading={busy === a.userId}
            onPress={() => {
              setBusy(a.userId);
              void continueAs(a.userId).finally(() => setBusy(null));
            }}
          />
        </View>
      ))}
    </Card>
  );
}
