/**
 * My team (RV web: /team/members) — every team. The admin changes a
 * team or role on app/staff-teams.tsx. The server pins a person to their
 * own team and says whether they manage it (`canManage`: heads); everything a
 * head can do here is behind that flag and a second "Yes":
 *   GET  /staff/team                              members + open invites
 *   POST /staff/accounts { name, username, phone, password, subRole? }   a company login (the default on RV web)
 *   POST /staff/invites { name, email, phone }    emails an invite link (48 hours)
 *   DELETE /staff/invites/:id                     withdraw an invite
 *   POST /staff/members/:id/password { password } new password for a company login (signs them out)
 *   POST /staff/members/:id/deactivate            remove from the team (signed out at once)
 * RV web sends no version / idempotency field on these; the list is read again
 * after every change and the server's refusal is shown as it said. Passwords
 * are typed in secure boxes, sent once and dropped — never shown again, logged
 * or stored (RV web's "Show password" and its random-password maker stay there).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, peopleApi, type Invite, type Member, type TeamList } from '../src/api';
import { useMe } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { dayLabel } from '../src/lib/handover';
import { canRemoveMember, filterMembers, isEmail, isIndianMobile, isUsername, MEMBER_SORTS, memberRoles, type MemberSort } from '../src/lib/people';
import { MEMBERS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, PasswordField, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { FilterRow, FilterSelect } from '../src/ui/FilterSelect';
import { Empty, ListSkeleton, Section } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

const GTM_ROLES = [
  { value: 'lead', label: 'GTM lead' },
  { value: 'executive', label: 'GTM executive' },
  { value: 'support', label: 'Support' },
];
const secure = { maxLength: 72 } as const;

function useChange<V, R>(fn: (v: V) => Promise<R>, after?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: true },
    mutationFn: fn,
    onSuccess: after,
    // Done or refused: either way show what the server holds now.
    onSettled: () => void qc.invalidateQueries({ queryKey: MEMBERS_KEY }),
  });
}

function AddPerson({ team }: { team: TeamList }) {
  const [mode, setMode] = useState<'company' | 'invite'>('company');
  const [f, setF] = useState({ name: '', username: '', phone: '', password: '', email: '', subRole: 'lead' });
  const [notice, setNotice] = useState('');
  const clear = () => setF({ name: '', username: '', phone: '', password: '', email: '', subRole: 'lead' });
  const account = useChange(
    () => peopleApi.createAccount({
      name: f.name.trim(), username: f.username.trim().toLowerCase(), phone: f.phone.trim(), password: f.password,
      // A GTM member gets a role (the head adds members only).
      ...(team.team === 'sales' ? { subRole: f.subRole } : {}),
    }),
    () => { setNotice(`Login made for ${f.name.trim()}: username ${f.username.trim().toLowerCase()}. Give them the password you typed; it is not shown again.`); clear(); },
  );
  const invite = useChange(
    () => peopleApi.invite({ name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() }),
  );
  const set = (k: keyof typeof f) => (v: string) => { setNotice(''); account.reset(); invite.reset(); setF({ ...f, [k]: v }); };
  const common = f.name.trim().length >= 2 && isIndianMobile(f.phone);
  const accountOk = common && isUsername(f.username) && f.password.length >= 8;
  const inviteOk = common && isEmail(f.email);
  const error = account.error ?? invite.error;
  const sent = invite.data;

  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Add someone to {team.teamLabel}</T>
      <Segmented value={mode} onChange={(v) => { setMode(v); setNotice(''); account.reset(); invite.reset(); }}
        options={[{ value: 'company', label: 'Company login' }, { value: 'invite', label: 'Invite by email' }]} />
      <T kind="caption">
        {mode === 'company'
          ? 'A login the company owns: you choose the username and password and hand them over. Nothing walks out with the person.'
          : 'They get an email with a link to set their own password. The link works for 48 hours.'}
      </T>
      <Field label="Name" value={f.name} onChangeText={set('name')} maxLength={100} />
      <Field label="Mobile" value={f.phone} onChangeText={set('phone')} maxLength={16} keyboardType="phone-pad"
        error={f.phone && !isIndianMobile(f.phone) ? 'A 10-digit Indian mobile number' : undefined} />
      {mode === 'company' ? (
        <>
          <Field label="Username" value={f.username} onChangeText={(v) => set('username')(v.toLowerCase())} maxLength={30} autoCapitalize="none" autoCorrect={false}
            error={f.username && !isUsername(f.username) ? '3–30 of a–z, 0–9, dot, dash or underscore' : undefined} />
          <PasswordField label="Password (8 or more characters)" value={f.password} onChangeText={set('password')} {...secure} textContentType="newPassword" />
          {team.team === 'sales' ? <Segmented value={f.subRole} onChange={set('subRole')} options={GTM_ROLES} /> : null}
          <ConfirmButton label="Make the login" confirmLabel="Yes, make it" disabled={!accountOk} loading={account.isPending}
            question={`Make a ${team.teamLabel} login for ${f.name.trim()} (${f.username.trim().toLowerCase()})? They can sign in at once.`}
            onConfirm={() => account.mutate(undefined)} />
        </>
      ) : (
        <>
          <Field label="Email" value={f.email} onChangeText={set('email')} maxLength={200} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
          <ConfirmButton label="Send invite" confirmLabel="Yes, send it" disabled={!inviteOk} loading={invite.isPending} icon="mail-outline"
            question={`Email an invite to ${f.email.trim()} to join ${team.teamLabel}?`}
            onConfirm={() => invite.mutate(undefined, { onSuccess: clear })} />
        </>
      )}
      {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
      {notice ? <T style={{ color: colors.green }}>{notice}</T> : null}
      {sent ? (
        sent.emailSent
          ? <T style={{ color: colors.green }}>Invite sent. They must open the link in the email (check spam) and set a password. The link expires in 48 hours.</T>
          : <T style={{ color: colors.warn }}>Invite saved, but the email could not be sent. Withdraw it and try again.</T>
      ) : null}
    </Card>
  );
}

function MemberCard({ m, team, myId, isAdmin }: { m: Member; team: TeamList; myId: string; isAdmin: boolean }) {
  const [changing, setChanging] = useState(false);
  const [password, setPassword] = useState('');
  const [done, setDone] = useState('');
  const remove = useChange(() => peopleApi.removeMember(m.id));
  const reset = useChange(
    (p: string) => peopleApi.resetPassword(m.id, p),
    () => { setDone('Password changed. They were signed out everywhere; give them the new one.'); setChanging(false); },
  );
  const removable = canRemoveMember(team.canManage, m, myId, isAdmin);
  // TeamMembersPanel: "Change password" on a company login the caller manages.
  const resettable = removable && m.companyAccount === true;
  const error = remove.error ?? reset.error;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{m.name}{m.id === myId ? ' (you)' : ''}</T>
          <T kind="small">{[m.username ? `Login: ${m.username}` : m.email, m.phone].filter(Boolean).join(' · ') || 'No contact details'}</T>
          <T kind="caption">Added {formatWhen(m.addedAt)}</T>
        </View>
        {m.leftOn
          ? <Chip label={`Left ${dayLabel(m.leftOn)}`} tone="warn" />
          : <Chip label={m.roleLabel || (m.isHead ? 'Head' : 'Member')} tone={m.isHead ? 'info' : 'grey'} />}
      </View>
      {resettable && changing ? (
        <>
          <PasswordField label={`New password for ${m.name} (8 or more characters)`} value={password} onChangeText={(v) => { reset.reset(); setPassword(v); }} {...secure} textContentType="newPassword" />
          <ConfirmButton label="Save new password" confirmLabel="Yes, change it" disabled={password.length < 8} loading={reset.isPending}
            question={`Change ${m.name}'s password? They will be signed out everywhere and must sign in with the new one.`}
            onConfirm={() => { const p = password; setPassword(''); reset.mutate(p); }} />
          <Button label="Cancel" onPress={() => { setChanging(false); setPassword(''); }} disabled={reset.isPending} />
        </>
      ) : null}
      {resettable && !changing ? <Button label="Change password" icon="key-outline" onPress={() => { setDone(''); setChanging(true); }} disabled={remove.isPending} /> : null}
      {removable ? (
        <ConfirmButton label="Remove from the team" variant="danger" confirmLabel="Yes, remove" loading={remove.isPending} disabled={reset.isPending}
          question={`Delete ${m.name} from the ${team.teamLabel} team? They are signed out at once and can no longer sign in. Their past work (orders, chats, approvals) stays and still shows their name.`}
          onConfirm={() => remove.mutate(undefined)} />
      ) : null}
      {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
      {done ? <T style={{ color: colors.green }}>{done}</T> : null}
    </Card>
  );
}

function InviteCard({ i, canManage, isAdmin }: { i: Invite; canManage: boolean; isAdmin: boolean }) {
  const withdraw = useChange(() => peopleApi.withdrawInvite(i.id));
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyBold">{i.name}{i.isHead ? ' (head)' : ''}</T>
          <T kind="small">{[i.email, i.phone].filter(Boolean).join(' · ')}</T>
        </View>
        <Chip label={i.expired ? 'Expired' : 'Waiting'} tone={i.expired ? 'bad' : 'warn'} />
      </View>
      {canManage && (isAdmin || !i.isHead) ? (
        <ConfirmButton label="Withdraw invite" variant="outline" confirmLabel="Yes, withdraw" loading={withdraw.isPending}
          question={`Withdraw the invite for ${i.email}? Their link will stop working.`} onConfirm={() => withdraw.mutate(undefined)} />
      ) : null}
      {withdraw.error ? <T style={{ color: colors.bad }}>{errorMessage(withdraw.error)}</T> : null}
    </Card>
  );
}

export default function Members() {
  const me = useMe();
  const q = useQuery({ queryKey: MEMBERS_KEY, queryFn: () => peopleApi.team() });
  const pull = usePullRefresh(() => q.refetch());
  const [search, setSearch] = useState('');
  const [pickedRole, setRole] = useState('');
  const [sort, setSort] = useState<MemberSort>('name');
  const team = q.data;
  const roles = memberRoles(team?.members ?? []);
  // A role nobody has any more filters nothing.
  const role = roles.includes(pickedRole) ? pickedRole : '';
  const isAdmin = me.role === 'admin';
  const shown = team ? filterMembers(team.members, search, role, sort) : [];
  return (
    <Screen {...pull}>
      {q.isPending ? <ListSkeleton /> : q.error || !team ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <T kind="small">{team.teamLabel} team · {team.members.length} {team.members.length === 1 ? 'person' : 'people'}</T>
          {team.canManage ? <AddPerson team={team} /> : null}
          {team.invites.length ? (
            <Section title="Invites waiting">
              {team.invites.map((i) => <InviteCard key={i.id} i={i} canManage={team.canManage} isAdmin={isAdmin} />)}
            </Section>
          ) : null}
          <Field label="Search" placeholder="Name, login, email or mobile" value={search} onChangeText={setSearch} autoCorrect={false} autoCapitalize="none" />
          <FilterRow>
            {roles.length > 1 ? <FilterSelect label="Role" allLabel="All roles" value={role} onChange={setRole} options={roles.map((r) => ({ value: r, label: r }))} /> : null}
            <FilterSelect label="Sort" value={sort} onChange={(v) => setSort((v || 'name') as MemberSort)} options={MEMBER_SORTS} />
          </FilterRow>
          {shown.length
            ? shown.map((m) => <MemberCard key={m.id} m={m} team={team} myId={me.id} isAdmin={isAdmin} />)
            : <Empty icon="people-outline" title={search || role ? 'No members match' : 'No members yet'} />}
        </>
      )}
    </Screen>
  );
}
