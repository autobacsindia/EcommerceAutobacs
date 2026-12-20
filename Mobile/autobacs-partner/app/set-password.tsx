/**
 * First sign-in with a login our procurement team made (or reset): the
 * temporary password was seen by our staff, so the supplier chooses their own
 * before anything else opens. The server enforces this too
 * (403 PASSWORD_CHANGE_REQUIRED on every data route).
 *
 * The supplier just typed the temporary password to sign in, so we do not ask
 * for it again: the sign-in screen holds it in memory (src/auth/signInPassword)
 * and we send it. The server still checks it. Only when it is not held (the app
 * was closed in between) or the server says it is wrong (e.g. procurement reset
 * the login meanwhile) do we show the "Temporary password" field.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, ApiError, errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { forgetSignInPassword, signInPasswordFor } from '../src/auth/signInPassword';
import { passwordProblem } from '../src/lib/validate';
import { registerForPush } from '../src/push/push';
import { getSettings } from '../src/settings/SettingsProvider';
import { Banner, Button, Field, LinkButton, Logo, Screen, T } from '../src/ui';

export default function SetPassword() {
  const { account, completeSignIn, signOut } = useSession();
  // Read once: the password typed on the sign-in screen, if it is for this account.
  const [held, setHeld] = useState<string | null>(() => signInPasswordFor(account?.email));
  const [typed, setTyped] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ next?: string; again?: string }>({});
  const askCurrent = held === null;
  const current = held ?? typed;

  // Success returns a fresh session (every other phone is signed out server-side).
  const save = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: async (r) => {
      forgetSignInPassword();
      await completeSignIn(r);
      // The server forgot every phone of this account with the old password
      // (a lost phone must stop getting pop-ups); put THIS phone back. Fails soft.
      void registerForPush(getSettings());
    },
    onError: (err) => {
      // The held password no longer works: fall back to asking for it.
      if (err instanceof ApiError && err.code === 'WRONG_PASSWORD' && !askCurrent) {
        forgetSignInPassword();
        setHeld(null);
      }
    },
  });

  const submit = () => {
    const p = passwordProblem(next);
    const e = { next: p ?? (next === current ? 'Choose a password different from the one you were given' : undefined), again: next !== again ? 'The two passwords are not the same' : undefined };
    setErrors(e);
    if (!e.next && !e.again) save.mutate();
  };

  return (
    <Screen
      edges={['top', 'bottom']}
      footer={
        <>
          <Button label="Save my password" onPress={submit} disabled={!current || !next || !again} loading={save.isPending} />
          <LinkButton label="Sign out" onPress={() => void signOut()} />
        </>
      }
    >
      <Logo size={36} style={{ marginTop: 8 }} />
      <T kind="display" style={{ fontSize: 26, marginTop: 24 }}>
        Choose your password
      </T>
      <T style={{ marginTop: 8, marginBottom: 20 }}>
        {account?.companyName ? `Welcome, ${account.companyName}. ` : ''}Our team gave you a temporary password. Pick your own now — only you should know it.
      </T>
      {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
      {askCurrent ? (
        <Field label="Temporary password" value={typed} onChangeText={setTyped} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      ) : null}
      <Field label="New password" value={next} onChangeText={setNext} error={errors.next} hint="At least 8 characters, letters and numbers" secureTextEntry autoComplete="new-password" />
      <Field label="Confirm new password" value={again} onChangeText={setAgain} error={errors.again} secureTextEntry autoComplete="new-password" />
    </Screen>
  );
}
