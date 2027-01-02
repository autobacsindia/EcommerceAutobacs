/** Boxes a new login and a changed one share: the team, the password, and the details to hand over once. */
import { useState } from 'react';
import { View } from 'react-native';
import type { LoginPlace } from '../api';
import { OptionField } from '../calendar/OptionField';
import { Note, Pick, Picks } from '../calendar/ui';
import { makePassword } from '../lib/randomPassword';
import { TEAM_OPTIONS } from '../lib/staff';
import { colors, spacing } from '../theme';
import { Button, Card, Field, Li, T } from '../ui';
import { GTM_ROLES } from './logins';

const TEAMS = [{ value: '', label: 'Choose a team' }, ...TEAM_OPTIONS.filter((t) => t.value)];

/** Team, head or member, and the GTM role: together they decide what someone can open. */
export function PlaceFields({ value, onChange }: { value: LoginPlace; onChange: (v: LoginPlace) => void }) {
  return (
    <>
      <OptionField label="Team" value={value.team} options={TEAMS} onChange={(team) => onChange({ ...value, team })} />
      <Picks><Pick box label="Team head" on={value.isHead} onPress={() => onChange({ ...value, isHead: !value.isHead })} /></Picks>
      {value.team === 'sales' && !value.isHead ? (
        <OptionField label="GTM role" value={value.subRole || 'lead'} options={GTM_ROLES} onChange={(subRole) => onChange({ ...value, subRole })} />
      ) : null}
    </>
  );
}

/** Shown as typed: it is read out or written down for the person. Kept away from the keyboard's memory and autofill. */
export function NewPasswordField({ label = 'New password', value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) {
  const [none, setNone] = useState(false);
  const make = () => { const p = makePassword(); setNone(!p); if (p) onChange(p); };
  return (
    <View style={{ gap: spacing.sm }}>
      <Field label={label} value={value} onChangeText={onChange} maxLength={72} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        autoComplete="off" importantForAutofill="no" textContentType="none" />
      <Button label="Make one" icon="key-outline" onPress={make} />
      {none ? <T kind="caption">This phone cannot make one. Type at least 8 characters.</T> : null}
    </View>
  );
}

export type Credentials = { name: string; username: string; password: string };

/** The only time a password is shown. Nothing keeps it once this card is hidden. */
export function OneTimePassword({ credentials: c, onHide }: { credentials: Credentials; onHide: () => void }) {
  return (
    <Card style={{ gap: spacing.sm, borderWidth: 1, borderColor: colors.green }}>
      <T kind="bodyBold">{`Sign-in for ${c.name}`}</T>
      <Note tone="info">Give them these details now. The password is shown only this once and nobody can look it up later. If it is lost, set a new one.</Note>
      <Li><T kind="small">Username</T><T kind="bodyBold">{c.username}</T></Li>
      <Li last><T kind="small">Password</T><T kind="bodyBold">{c.password}</T></Li>
      <T kind="caption">Press and hold to copy.</T>
      <Button label="Done, hide these details" onPress={onHide} />
    </Card>
  );
}
