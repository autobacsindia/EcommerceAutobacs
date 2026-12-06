/**
 * Change my password (RV web: /team/password) — staff who sign in with their
 * own email. A company login's password is its head's / the admin's to change:
 * the Me tab hides this screen for it and the server refuses it anyway.
 *   POST /staff/password { currentPassword, newPassword }
 * The server signs every device out. RV web stays in because that answer sets
 * fresh cookies; this app signs in with tokens and the answer carries none, so
 * after a change the person signs in again here with the new password.
 * The three boxes are secure entry, live only in this screen's memory, are
 * cleared the moment the request ends, and are never logged or stored.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { errorMessage, peopleApi } from '../src/api';
import { useSession } from '../src/auth/session';
import { passwordProblem } from '../src/lib/people';
import { colors, spacing } from '../src/theme';
import { Button, Card, Field, Screen, T } from '../src/ui';

const EMPTY = { current: '', next: '', confirm: '' };

export default function Password() {
  const { signOut } = useSession();
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState('');
  const change = useMutation({
    meta: { haptic: true },
    mutationFn: (f: typeof EMPTY) => peopleApi.changePassword(f.current, f.next),
    onSettled: () => setForm(EMPTY),
  });
  const set = (k: keyof typeof EMPTY) => (v: string) => { setProblem(''); change.reset(); setForm({ ...form, [k]: v }); };
  const submit = () => {
    const p = passwordProblem(form.current, form.next, form.confirm);
    setProblem(p);
    if (!p) change.mutate(form);
  };
  const secure = { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false, maxLength: 72 } as const;

  if (change.isSuccess) {
    return (
      <Screen>
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">Password changed</T>
          <T>Every device was signed out, this phone included. Sign in again with your new password.</T>
          <Button label="Sign in again" variant="primary" onPress={() => void signOut()} />
        </Card>
      </Screen>
    );
  }
  return (
    <Screen>
      <Card style={{ gap: spacing.sm }}>
        <T kind="small">Use one only you know — at least 8 characters. Every device is signed out, and you sign in again on this phone with the new password.</T>
        <Field label="Current password" value={form.current} onChangeText={set('current')} {...secure} autoComplete="current-password" textContentType="password" />
        <Field label="New password" value={form.next} onChangeText={set('next')} {...secure} autoComplete="new-password" textContentType="newPassword" />
        <Field label="New password again" value={form.confirm} onChangeText={set('confirm')} {...secure} autoComplete="new-password" textContentType="newPassword" />
        {problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
        {change.error ? <T style={{ color: colors.bad }}>{errorMessage(change.error)}</T> : null}
        <Button label="Save password" variant="primary" onPress={submit} loading={change.isPending} />
      </Card>
    </Screen>
  );
}
