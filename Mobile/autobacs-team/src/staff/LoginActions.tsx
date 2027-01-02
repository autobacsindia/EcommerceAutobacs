/**
 * Everything HR or an Admin can do to one login. `canManage` and `isSelf` come from the server and
 * only hide buttons it would refuse. Nothing changes on screen until the server has answered.
 */
import { useState } from 'react';
import { controlApi, errorMessage, type LoginRow } from '../api';
import { Note } from '../calendar/ui';
import { spacing } from '../theme';
import { Button, Field, T } from '../ui';
import { ACT_TEXT, actionsFor, asksFor, cleanUsername, loginForm, loginProblem, placeBody, type LoginAct, type LoginForm } from './logins';
import { NewPasswordField, PlaceFields, type Credentials } from './LoginFields';
import { useSend } from './useSend';

type Props = { login: LoginRow; byAdmin: boolean; onDone: (message: string) => void; onPassword: (c: Credentials) => void };

export function LoginActions({ login: l, byAdmin, onDone, onPassword }: Props) {
  const [act, setAct] = useState<LoginAct | null>(null);
  if (!l.canManage) return <T kind="small">Only an Admin can change an Admin’s login.</T>;
  if (act) {
    return (
      <ActForm key={act} login={l} act={act} onCancel={() => setAct(null)}
        onDone={(password) => {
          setAct(null);
          if (password) onPassword({ name: l.name, username: l.username || '', password });
          onDone(`${l.name} ${ACT_TEXT[act].done}`);
        }} />
    );
  }
  return (
    <>
      {l.isSelf ? <T kind="small">This is your own login. You can change your name and mobile here; another Admin or HR changes your access.</T> : null}
      {actionsFor(l, byAdmin).map((a) => <Button key={a} label={ACT_TEXT[a].label} variant={ACT_TEXT[a].danger ? 'danger' : 'outline'} onPress={() => setAct(a)} />)}
    </>
  );
}

function send(l: LoginRow, act: LoginAct, f: LoginForm): Promise<void> {
  const asks = asksFor(l, act);
  const why = f.reason.trim();
  if (act === 'edit') {
    return controlApi.editLogin(l.id, {
      name: f.name.trim(), phone: f.phone.trim(), ...(asks.username ? { username: f.username } : {}), ...(asks.place ? placeBody(f.place) : {}),
    });
  }
  if (act === 'password') return controlApi.setPassword(l.id, f.password);
  if (act === 'restore' || act === 'remove-admin') return controlApi.placeLogin(l.id, act, { ...placeBody(f.place), ...(asks.password ? { password: f.password } : {}), reason: why });
  return controlApi.loginAction(l.id, act, why);
}

function ActForm({ login: l, act, onDone, onCancel }: { login: LoginRow; act: LoginAct; onDone: (password?: string) => void; onCancel: () => void }) {
  const t = ACT_TEXT[act];
  const asks = asksFor(l, act);
  const [f, setF] = useState(() => loginForm(l));
  const [problem, setProblem] = useState('');
  const set = (patch: Partial<LoginForm>) => setF((was) => ({ ...was, ...patch }));
  const save = useSend(() => send(l, act, f), { success: () => onDone(asks.password ? f.password : undefined) });
  const submit = () => { const p = loginProblem(l, act, f); setProblem(p); if (!p) save.send(); };
  return (
    <>
      <T kind="bodyBold">{t.label}</T>
      <T kind="small">{l.isSelf ? 'Your name and mobile number.' : t.about}</T>
      {asks.who ? (
        <>
          <Field label="Full name" value={f.name} onChangeText={(name) => set({ name })} maxLength={100} />
          <Field label="Mobile number" value={f.phone} onChangeText={(phone) => set({ phone })} maxLength={20} keyboardType="phone-pad" />
        </>
      ) : null}
      {asks.username ? <Field label="Username" value={f.username} onChangeText={(v) => set({ username: cleanUsername(v) })} maxLength={30} autoCapitalize="none" autoCorrect={false} spellCheck={false} /> : null}
      {asks.place ? <PlaceFields value={f.place} onChange={(place) => set({ place })} /> : null}
      {asks.password ? <NewPasswordField value={f.password} onChange={(password) => set({ password })} /> : null}
      {asks.why ? <Field label={asks.mustSayWhy ? 'Why' : 'Why (optional)'} value={f.reason} onChangeText={(reason) => set({ reason })} maxLength={500} /> : null}
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label={t.save} variant={t.danger ? 'danger' : 'primary'} loading={save.busy} onPress={submit} style={{ marginTop: spacing.xs }} />
      <Button label="Cancel" disabled={save.busy} onPress={onCancel} />
    </>
  );
}
