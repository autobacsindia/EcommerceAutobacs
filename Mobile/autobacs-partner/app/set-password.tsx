/**
 * First sign-in with a login our procurement team made (or reset): the
 * temporary password was seen by our staff, so the supplier chooses their own
 * before anything else opens. The server enforces this too
 * (403 PASSWORD_CHANGE_REQUIRED on every data route).
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { useSession } from '../src/auth/session';
import { passwordProblem } from '../src/lib/validate';
import { Banner, Button, Field, LinkButton, Logo, Screen, T } from '../src/ui';

export default function SetPassword() {
  const { account, completeSignIn, signOut } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState<{ next?: string; again?: string }>({});

  // Success returns a fresh session (every other phone is signed out server-side).
  const save = useMutation({ mutationFn: () => api.changePassword(current, next), onSuccess: completeSignIn });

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
      <Field label="Temporary password" value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
      <Field label="New password" value={next} onChangeText={setNext} error={errors.next} hint="At least 8 characters, letters and numbers" secureTextEntry autoComplete="new-password" />
      <Field label="New password again" value={again} onChangeText={setAgain} error={errors.again} secureTextEntry autoComplete="new-password" />
    </Screen>
  );
}
