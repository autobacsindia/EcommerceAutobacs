/**
 * What HR does so a person can use the app: link their login, approve a new phone, let them
 * set up their face again, tick the joining checklist. Nothing changes on screen until the
 * server has saved it. A person who has left is read-only.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage, staffAdminApi, type Employee } from '../api';
import { Note } from '../calendar/ui';
import { formatDay, formatTime, istDate } from '../lib/dates';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Li, Row, SkeletonList, T } from '../ui';
import { NewLogin } from './NewLogin';
import { Pressable } from '../ui/selectable';
import { useStaffChanged } from './changed';
import { faceText, loginLine, phoneName, phonesNow } from './forms';
import { OneTimePassword, type Credentials } from './LoginFields';
import { LoginPicker } from './LoginPicker';

type Props = { employee: Employee; readOnly: boolean };
const Bad = ({ error }: { error: unknown }) => (error ? <Note tone="bad">{errorMessage(error)}</Note> : null);

export function LoginCard({ employee: e, readOnly }: Props) {
  const changed = useStaffChanged(e.id);
  const [mode, setMode] = useState<'view' | 'pick' | 'unlink' | 'new'>('view');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const q = useQuery({ queryKey: ['staff', e.id, 'login', e.user ?? ''], queryFn: () => staffAdminApi.login(e.id), enabled: !!e.user, retry: false });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (user: string | null) => staffAdminApi.setLogin(e.id, e.rev ?? 0, user),
    onSuccess: (out) => { setMode('view'); changed(out.employee); },
    // Someone else changed the profile first: read it again, so the next try is allowed.
    onError: () => changed(),
  });
  const login = q.data;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">App login</T>
      <T kind="small">The staff account this person signs in with on the RV Team app.</T>
      {credentials ? <OneTimePassword credentials={credentials} onHide={() => setCredentials(null)} /> : null}
      {mode === 'new' ? (
        <NewLogin employee={e} onCancel={() => setMode('view')} onDone={(saved, c) => { setMode('view'); setCredentials(c); changed(saved); }} />
      ) : mode === 'pick' ? (
        <LoginPicker person={e} busy={save.isPending} onPick={(l) => save.mutate(l.id)} onCancel={() => { setMode('view'); save.reset(); }} />
      ) : !e.user ? (
        <>
          <Note>Not linked. They cannot use the app yet.</Note>
          {readOnly ? null : (
            <>
              <Button label="Create login" variant="primary" onPress={() => setMode('new')} />
              <Button label="Link a login they already have" onPress={() => setMode('pick')} />
            </>
          )}
        </>
      ) : q.isPending ? <SkeletonList rows={1} /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          <View>
            <T kind="bodyBold">{login?.name || 'Unknown login'}</T>
            {login ? <T kind="small">{loginLine(login)}</T> : null}
          </View>
          {login && !login.active ? <Note tone="bad">This login no longer has staff access.</Note> : null}
          {readOnly ? null : mode === 'unlink' ? (
            <>
              <Note>{`Unlink this login? ${e.name} will no longer be able to use the app until a login is linked again.`}</Note>
              <Row>
                <Button label="No" onPress={() => setMode('view')} disabled={save.isPending} style={{ flex: 1 }} />
                <Button label="Yes, unlink" variant="danger" onPress={() => save.mutate(null)} loading={save.isPending} style={{ flex: 1 }} />
              </Row>
            </>
          ) : (
            <>
            <Button label="Password and access" variant="primary" icon="key-outline" onPress={() => router.push({ pathname: '/staff/logins', params: { id: e.user! } } as Href)} />
            <Row>
              <Button label="Change" onPress={() => setMode('pick')} style={{ flex: 1 }} />
              <Button label="Unlink" variant="danger" onPress={() => setMode('unlink')} style={{ flex: 1 }} />
            </Row>
            </>
          )}
        </>
      )}
      <Bad error={save.error} />
    </Card>
  );
}

const when = (iso: string) => `${formatDay(istDate(Date.parse(iso)))}, ${formatTime(iso)}`;

export function PhonesCard({ employee: e, readOnly }: Props) {
  const changed = useStaffChanged(e.id);
  const q = useQuery({ queryKey: ['staff', e.id, 'devices'], queryFn: () => staffAdminApi.devices(e.id), retry: false });
  const approve = useMutation({ meta: { haptic: true }, mutationFn: (deviceId: string) => staffAdminApi.approveDevice(e.id, deviceId), onSettled: () => changed() });
  const phones = phonesNow(q.data ?? []);
  const waiting = phones.some((d) => d.pendingApproval);
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Phones</T>
      {q.isPending ? <SkeletonList rows={1} /> : q.isError && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !phones.length ? (
        <T kind="small">No phone yet. The first clock-in from the RV Team app sets it.</T>
      ) : (
        <>
          {waiting ? <Note>They changed phones twice in a short time, so the new phone needs your approval before they can clock in from it.</Note> : null}
          {phones.map((d, i) => (
            <View key={d.deviceId} style={{ gap: spacing.sm }}>
              <Li last={i === phones.length - 1 || d.pendingApproval}>
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{phoneName(d)}</T>
                  <T kind="small">{d.pendingApproval ? `Tried on ${when(d.boundAt)}` : `In use since ${when(d.boundAt)}`}</T>
                </View>
                {d.pendingApproval ? <Chip label="Waiting for you" tone="warn" /> : <Chip label="In use" tone="ok" />}
              </Li>
              {d.pendingApproval && !readOnly ? (
                <Button label="Approve this phone" variant="primary" loading={approve.isPending && approve.variables === d.deviceId} disabled={approve.isPending} onPress={() => approve.mutate(d.deviceId)} />
              ) : null}
            </View>
          ))}
          {waiting ? <T kind="caption">Approving makes it their only phone; the old one stops working.</T> : null}
        </>
      )}
      <Bad error={approve.error} />
    </Card>
  );
}

export function FaceCard({ employee: e, readOnly }: Props) {
  const changed = useStaffChanged(e.id);
  const [asking, setAsking] = useState(false);
  const q = useQuery({ queryKey: ['staff', e.id, 'face'], queryFn: () => api.staffFace(e.id), retry: 0 });
  const allow = useMutation({ meta: { haptic: true }, mutationFn: () => staffAdminApi.allowFaceAgain(e.id), onSuccess: () => setAsking(false), onSettled: () => changed() });
  const f = q.data;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Face clock-in</T>
      {q.isPending ? <SkeletonList rows={1} /> : !f ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          <T>{faceText(f)}{f.status === 'enrolled' && f.enrolledAt ? `, since ${formatDay(istDate(Date.parse(f.enrolledAt)))}` : ''}</T>
          {f.needsReenrol ? <Note>The app was upgraded; this person must set their face up again at their next clock-in.</Note> : null}
          {readOnly || f.status !== 'enrolled' ? null : asking ? (
            <>
              <T kind="small">They will be asked to scan their face again in the app. Continue?</T>
              <Row>
                <Button label="No" onPress={() => setAsking(false)} disabled={allow.isPending} style={{ flex: 1 }} />
                <Button label="Yes, allow" variant="primary" onPress={() => allow.mutate()} loading={allow.isPending} style={{ flex: 1 }} />
              </Row>
            </>
          ) : <Button label="Allow face set-up again" onPress={() => setAsking(true)} />}
        </>
      )}
      <Bad error={allow.error} />
    </Card>
  );
}

export function OnboardingCard({ employee: e, readOnly }: Props) {
  const changed = useStaffChanged(e.id);
  const items = e.onboarding ?? [];
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: ({ key, done }: { key: string; done: boolean }) => staffAdminApi.setOnboarding(e.id, key, done),
    onSuccess: (saved) => changed(saved),
  });
  if (!items.length) return null;
  const done = items.filter((i) => i.done).length;
  return (
    <Card>
      <Row>
        <T kind="label">Joining checklist</T>
        <Chip label={done === items.length ? 'Done' : `${done} of ${items.length} done`} tone={done === items.length ? 'ok' : 'warn'} />
      </Row>
      {items.map((o, i) => {
        const saving = toggle.isPending && toggle.variables.key === o.key;
        return (
          <Pressable key={o.key} onPress={() => toggle.mutate({ key: o.key, done: !o.done })} disabled={readOnly || toggle.isPending}
            accessibilityRole="checkbox" accessibilityState={{ checked: o.done, disabled: readOnly || toggle.isPending, busy: saving }} accessibilityLabel={o.label}>
            <Li last={i === items.length - 1}>
              <T style={{ flex: 1 }}>{o.label}</T>
              {saving ? <T kind="caption">Saving…</T> : null}
              <Ionicons name={o.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={o.done ? colors.green : colors.muted} />
            </Li>
          </Pressable>
        );
      })}
      <Bad error={toggle.error} />
    </Card>
  );
}
