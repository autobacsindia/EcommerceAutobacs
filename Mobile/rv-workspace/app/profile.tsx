/**
 * My profile (RV web: /team/profile) — every team. Photo, name, phone, job
 * title, date of birth, emergency contact, short bio. Email, team and role are
 * shown and never sent (the server ignores them anyway).
 *   GET /profile, PUT /profile { name, phone, profile }, POST /profile/avatar (camera photo), DELETE /profile/avatar
 * The boxes always start from what the server holds; "Saved." shows only after
 * its answer. RV web sends no version field on this form, so neither does this.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, peopleApi, type Frame, type MyProfile } from '../src/api';
import { ME_KEY, useMe } from '../src/auth/session';
import { istDate } from '../src/lib/dates';
import { canChangeOwnPassword, profileBody, toProfileForm, type ProfileForm } from '../src/lib/people';
import { PhotoTaker } from '../src/tasks/PhotoTaker';
import { ChoosePhotoButton } from '../src/ui/Attachments';
import { PROFILE_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { DateField } from '../src/ui/DateField';
import { DetailSkeleton } from '../src/ui/kit';
import { Avatar } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function Photo({ p }: { p: MyProfile }) {
  const qc = useQueryClient();
  const [camera, setCamera] = useState(false);
  const [pickProblem, setPickProblem] = useState('');
  const done = () => {
    void qc.invalidateQueries({ queryKey: PROFILE_KEY });
    void qc.invalidateQueries({ queryKey: ME_KEY });
  };
  const set = useMutation({ meta: { haptic: true }, mutationFn: (f: Frame) => peopleApi.setPhoto(f), onSuccess: done });
  const remove = useMutation({ mutationFn: () => peopleApi.removePhoto(), onSuccess: done });
  const error = set.error ?? remove.error;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        {p.avatar.url ? (
          <Image source={{ uri: p.avatar.url }} style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.line }} accessibilityLabel="Your photo" />
        ) : <Avatar name={p.name} size={72} />}
        <View style={{ flex: 1, gap: spacing.xs }}>
          <T kind="small">Your photo and name show in the panel, Team Chat and Tasks.</T>
          <Button label={p.avatar.url ? 'Take a new photo' : 'Take a photo'} icon="camera-outline" onPress={() => setCamera(true)} loading={set.isPending} disabled={remove.isPending} />
          <ChoosePhotoButton label="Choose from gallery" onPhoto={(f) => set.mutate(f)} onProblem={setPickProblem} disabled={set.isPending || remove.isPending} />
          {pickProblem ? <T kind="small" style={{ color: colors.bad }}>{pickProblem}</T> : null}
        </View>
      </View>
      {p.avatar.url ? (
        <ConfirmButton label="Remove photo" variant="outline" question="Remove your photo? Your initials show instead." confirmLabel="Yes, remove"
          onConfirm={() => remove.mutate()} loading={remove.isPending} disabled={set.isPending} />
      ) : null}
      {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
      <PhotoTaker visible={camera} onClose={() => setCamera(false)} onPhoto={(f) => set.mutate(f)} />
    </Card>
  );
}

function Form({ p, canChangePassword }: { p: MyProfile; canChangePassword: boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<ProfileForm>(toProfileForm(p));
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => peopleApi.saveProfile(profileBody(form)),
    onSuccess: (next) => {
      // The form is keyed by the saved copy, so it restarts from the server's answer.
      qc.setQueryData(PROFILE_KEY, next);
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ME_KEY }); // the header shows the new name
    },
  });
  const set = (k: keyof ProfileForm) => (v: string) => { setSaved(false); save.reset(); setForm({ ...form, [k]: v }); };
  return (
    <>
      <Card style={{ gap: spacing.sm }}>
        <Field label="Name" value={form.name} onChangeText={set('name')} maxLength={80} autoComplete="name" />
        <T kind="small">Email: {p.email || '—'}</T>
        <T kind="small">Team: {p.teamLabel || '—'} · set by an admin</T>
        <Field label="Phone" value={form.phone} onChangeText={set('phone')} maxLength={16} keyboardType="phone-pad" autoComplete="tel" placeholder="98765 43210" />
        <Field label="Job title" value={form.jobTitle} onChangeText={set('jobTitle')} maxLength={60} placeholder="Sales Executive" />
        <DateField label="Date of birth (optional)" value={form.dateOfBirth} onChange={set('dateOfBirth')} min="1900-01-01" max={istDate()} />
        <Field label="Emergency contact name (optional)" value={form.ecName} onChangeText={set('ecName')} maxLength={60} placeholder="Ravi (brother)" />
        <Field label="Emergency contact phone (optional)" value={form.ecPhone} onChangeText={set('ecPhone')} maxLength={16} keyboardType="phone-pad" placeholder="98400 12345" />
        <Field label={`Short bio (optional · ${form.bio.length}/200)`} value={form.bio} onChangeText={set('bio')} maxLength={200} multiline placeholder="What you look after, e.g. Chennai sales leads." />
        {save.error ? <T style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
        {saved ? <T style={{ color: colors.green }}>Saved.</T> : null}
        <Button label="Save profile" variant="primary" onPress={() => save.mutate()} loading={save.isPending} disabled={!form.name.trim()} />
      </Card>
      {canChangePassword ? <Button label="Change password" icon="key-outline" onPress={() => router.push('/password')} /> : (
        <T kind="caption">{p.role === 'admin' ? 'Change the admin password on RV web.' : 'This is a company login: its password is changed by your team head or the admin.'}</T>
      )}
    </>
  );
}

export default function Profile() {
  const me = useMe();
  const q = useQuery({ queryKey: PROFILE_KEY, queryFn: () => peopleApi.profile() });
  const pull = usePullRefresh(() => q.refetch());
  return (
    <Screen {...pull}>
      {q.isPending ? <DetailSkeleton /> : q.error || !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <Photo p={q.data} />
          <Form key={JSON.stringify([q.data.name, q.data.phone, q.data.profile])} p={q.data} canChangePassword={canChangeOwnPassword(me)} />
        </>
      )}
    </Screen>
  );
}
