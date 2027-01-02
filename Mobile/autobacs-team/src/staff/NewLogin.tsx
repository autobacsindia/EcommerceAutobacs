/** Make a company login for this person and link it, in one step. */
import { useState } from 'react';
import { controlApi, errorMessage, type Employee } from '../api';
import { Note } from '../calendar/ui';
import { Button, Field } from '../ui';
import { NewPasswordField, PlaceFields, type Credentials } from './LoginFields';
import { cleanUsername, passwordProblem, placeBody, usernameProblem } from './logins';
import { useSend } from './useSend';

export function NewLogin({ employee: e, onDone, onCancel }: { employee: Employee; onDone: (saved: Employee, c: Credentials) => void; onCancel: () => void }) {
  const [f, setF] = useState({ username: '', password: '', phone: e.phone ?? '', place: { team: e.team || '', isHead: false, subRole: 'lead' } });
  const [problem, setProblem] = useState('');
  const save = useSend(() => controlApi.createLogin(e.id, { username: f.username, password: f.password, phone: f.phone.trim(), ...placeBody(f.place), rev: e.rev ?? 0 }), {
    success: (saved) => onDone(saved, { name: e.name, username: f.username, password: f.password }),
  });
  const submit = () => {
    const p = usernameProblem(f.username) || (f.place.team ? '' : 'Choose a team.') || passwordProblem(f.password);
    setProblem(p);
    if (!p) save.send();
  };
  return (
    <>
      <Field label="Username" value={f.username} onChangeText={(v) => setF({ ...f, username: cleanUsername(v) })} maxLength={30} autoCapitalize="none" autoCorrect={false} spellCheck={false} placeholder="sam.sales" />
      <Field label="Mobile number" value={f.phone} onChangeText={(phone) => setF({ ...f, phone })} maxLength={20} keyboardType="phone-pad" />
      <PlaceFields value={f.place} onChange={(place) => setF({ ...f, place: { ...place, subRole: place.subRole ?? 'lead' } })} />
      <NewPasswordField label="First password" value={f.password} onChange={(password) => setF({ ...f, password })} />
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Create login" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={onCancel} />
    </>
  );
}
