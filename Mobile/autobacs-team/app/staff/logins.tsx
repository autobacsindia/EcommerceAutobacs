/** HR and Admins: everyone who can sign in to the Staff Panel or the apps, and what they are. ?id= opens one login. */
import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { controlApi, errorMessage, type LoginRow } from '../../src/api';
import { useCapabilities } from '../../src/auth/capabilities';
import { Note } from '../../src/calendar/ui';
import { dateWithYear } from '../../src/staff/profile';
import { istDate } from '../../src/lib/dates';
import { HrGate, TeamPicks } from '../../src/staff/Gate';
import { LoginActions } from '../../src/staff/LoginActions';
import { OneTimePassword, type Credentials } from '../../src/staff/LoginFields';
import { filterLogins, LOGIN_STATUS, roleText } from '../../src/staff/logins';
import { spacing } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, Field, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';

export default function LoginsScreen() {
  return <HrGate><Logins /></HrGate>;
}

function Logins() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const byAdmin = !!useCapabilities().isAdmin;
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(id || null);
  const [state, setState] = useState<'current' | 'removed'>('current');
  const [q, setQ] = useState('');
  const [team, setTeam] = useState('');
  const [notice, setNotice] = useState('');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const list = useQuery({ queryKey: ['staff', 'login-list', state], queryFn: () => controlApi.logins(state), retry: false });
  const all = list.data ?? [];
  const filtered = filterLogins(all, { q, team });
  // The login being changed stays in view, first.
  const opened = all.find((l) => l.id === open);
  const rows = opened ? [opened, ...filtered.filter((l) => l.id !== open)] : filtered;
  const done = (message: string) => { setNotice(message); void qc.invalidateQueries({ queryKey: ['staff'] }); };

  return (
    <Screen edges={['bottom']} onRefresh={() => list.refetch()}>
      <T kind="small">Who can sign in to the Staff Panel and the apps. Every change is kept in HR history. Add a login from the person’s page.</T>
      {notice ? <Note tone="info">{notice}</Note> : null}
      {credentials ? <OneTimePassword credentials={credentials} onHide={() => setCredentials(null)} /> : null}
      <Segmented value={state} onChange={(s) => { setState(s); setOpen(null); }} options={[{ value: 'current', label: 'Has access' }, { value: 'removed', label: 'Access removed' }]} />
      <Field label="Search by name, username, mobile or code" value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} maxLength={60} placeholder="Type “admin” to see the Admins" />
      <TeamPicks value={team} onChange={setTeam} />
      {list.isPending ? <SkeletonList rows={6} /> : !list.data ? <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} /> : !rows.length ? (
        <Card><EmptyState icon="key-outline" title={all.length ? 'Nobody matches' : 'Nobody here'} message={all.length ? 'Try another name or team.' : 'No login is in this list.'} /></Card>
      ) : rows.map((l) => (
        <LoginCard key={l.id} login={l} open={open === l.id} onToggle={() => { setNotice(''); setOpen(open === l.id ? null : l.id); }}>
          <LoginActions key={`${l.status}:${l.role}:${l.team}`} login={l} byAdmin={byAdmin} onDone={done} onPassword={setCredentials} />
        </LoginCard>
      ))}
    </Screen>
  );
}

function LoginCard({ login: l, open, onToggle, children }: { login: LoginRow; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const s = LOGIN_STATUS[l.status];
  return (
    <Card style={{ gap: spacing.sm }}>
      <Row>
        <View style={{ flex: 1 }}>
          <T kind="bodyBold">{`${l.name}${l.isSelf ? ' (you)' : ''}`}</T>
          <T kind="small">{[l.companyAccount ? l.username : l.email, roleText(l)].filter(Boolean).join(' · ')}</T>
          <T kind="caption">{`${l.employee ? l.employee.employeeCode : 'No employee record'} · ${l.lastLoginAt ? `Last sign-in ${dateWithYear(istDate(Date.parse(l.lastLoginAt)))}` : 'Not signed in yet'}`}</T>
        </View>
        <Chip label={s.label} tone={s.tone} />
      </Row>
      {open ? children : null}
      <Button label={open ? 'Close' : 'Manage'} variant={open ? 'ghost' : 'outline'} onPress={onToggle} />
    </Card>
  );
}
