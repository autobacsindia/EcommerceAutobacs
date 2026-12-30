/**
 * Staff and teams (RV web admin/staff): every team's people; change someone's
 * team, make them head or not, or remove their login. The admin only (server
 * updateMember). Passwords, new logins and invites stay on RV web: this screen
 * never asks for, shows or sends a password. The list is read again after every
 * change, saved or refused.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCompanyApi, errorMessage } from '../src/api';
import type { StaffMember, StaffTeamList } from '../src/api/adminCompany';
import { useMe } from '../src/auth/session';
import { Toggle } from '../src/catalogue/parts';
import { GTM_ROLES, removeQuestion, roleBody, roleChanged, roleDraftOf, roleQuestion, roleText, type RoleDraft } from '../src/lib/adminCompany';
import { formatWhen } from '../src/lib/dates';
import { canRemoveMember, filterMembers } from '../src/lib/people';
import { loaded } from '../src/lib/queryState';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { Empty, ListSkeleton } from '../src/ui/kit';
import { TeamPicker } from '../src/ui/TeamPicker';
import { showToast } from '../src/ui/toast';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { DELAYS_KEY, MEMBERS_KEY, OVERVIEW_KEY, PAST_MEMBERS_KEY, SOUP_KEY, STAFF_TEAMS_KEY, TEAM_KEY } from '../src/work/keys';

/** Every screen that shows who is on which team. */
const SHOWS_PEOPLE = [STAFF_TEAMS_KEY, MEMBERS_KEY, PAST_MEMBERS_KEY, TEAM_KEY, OVERVIEW_KEY, DELAYS_KEY, SOUP_KEY];

function MemberCard({ m, team, myId }: { m: StaffMember; team: StaffTeamList; myId: string }) {
  const qc = useQueryClient();
  const was = roleDraftOf(m, team.team);
  const [draft, setDraft] = useState<RoleDraft | null>(null);
  const refresh = () => Promise.all(SHOWS_PEOPLE.map((queryKey) => qc.invalidateQueries({ queryKey })));
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (d: RoleDraft) => adminCompanyApi.setRole(m.id, roleBody(d)),
    onSuccess: (_r, d) => { setDraft(null); showToast({ text: `${m.name} is now ${roleText(d)}`, icon: 'checkmark-circle-outline', tone: 'ok' }); },
    onSettled: refresh,
  });
  const remove = useMutation({
    meta: { haptic: true },
    mutationFn: () => adminCompanyApi.removeStaff(m.id),
    onSuccess: () => showToast({ text: `${m.name} was removed`, icon: 'checkmark-circle-outline', tone: 'ok' }),
    onSettled: refresh,
  });
  const busy = save.isPending || remove.isPending;
  const mayChange = canRemoveMember(team.canManage, m, myId, true);
  const error = save.error ?? remove.error;
  const set = (patch: Partial<RoleDraft>) => { save.reset(); if (draft) setDraft({ ...draft, ...patch }); };
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{m.name}</T>
          <T kind="small">{[m.username ? `Login: ${m.username}` : m.email, m.phone].filter(Boolean).join(' · ') || 'No contact details'}</T>
          <T kind="caption">Added {formatWhen(m.addedAt)}</T>
        </View>
        <Chip label={m.roleLabel || (m.isHead ? 'Head' : 'Member')} tone={m.isHead ? 'info' : 'grey'} />
      </View>
      {draft ? (
        <>
          <T kind="label">Team</T>
          <View pointerEvents={busy ? 'none' : 'auto'} style={{ gap: spacing.sm }}>
            <TeamPicker value={draft.team} onChange={(t) => set({ team: t })} />
            <Toggle label="Team head" hint="Can add and remove members" value={draft.isHead} onChange={(isHead) => set({ isHead })} disabled={busy} />
            {draft.team === 'sales' && !draft.isHead ? <Segmented value={draft.subRole} onChange={(subRole) => set({ subRole })} options={GTM_ROLES} /> : null}
          </View>
          <ConfirmButton
            // Starts fresh when the choice changes, so a "Yes" is always about what is on screen.
            key={roleText(draft)} label="Save the change" question={roleQuestion(m.name, draft, was)} confirmLabel="Yes, change it"
            disabled={!roleChanged(draft, was) || busy} loading={save.isPending} onConfirm={() => save.mutate(draft)}
          />
          <Button label="Cancel" disabled={busy} onPress={() => { save.reset(); setDraft(null); }} />
        </>
      ) : mayChange ? (
        <>
          <Button label="Change team or role" icon="swap-horizontal-outline" disabled={busy} onPress={() => { remove.reset(); setDraft(was); }} />
          <ConfirmButton label="Remove login" variant="danger" question={removeQuestion(m.name, team.teamLabel)} confirmLabel="Yes, remove" disabled={busy} loading={remove.isPending} onConfirm={() => remove.mutate()} />
        </>
      ) : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
    </Card>
  );
}

export default function StaffTeams() {
  const me = useMe();
  const [team, setTeam] = useState('sales');
  const [search, setSearch] = useState('');
  const query = useQuery({ queryKey: [...STAFF_TEAMS_KEY, team], queryFn: () => adminCompanyApi.staffTeam(team) });
  const pull = usePullRefresh(() => query.refetch());
  const state = loaded(query);
  const shown = state.kind === 'ready' ? filterMembers(state.data.members, search) : [];
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Staff and teams' }} />
      <TeamPicker value={team} onChange={(t) => { setTeam(t); setSearch(''); }} />
      {state.kind === 'loading' ? <ListSkeleton /> : state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void query.refetch()} /> : (
        <>
          {query.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T> : null}
          <T kind="small">{state.data.teamLabel} team · {state.data.members.length} {state.data.members.length === 1 ? 'person' : 'people'}{state.data.invites.length ? ` · ${state.data.invites.length} invited, not joined yet` : ''}</T>
          <Field label="Search" placeholder="Name, login, email or mobile" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" />
          {shown.length ? shown.map((m) => <MemberCard key={m.id} m={m} team={state.data} myId={me.id} />) : <Empty icon="people-outline" title={search ? 'No members match' : 'No members yet'} />}
        </>
      )}
      <T kind="caption">New logins, invites, names and passwords are on RV web.</T>
    </Screen>
  );
}
