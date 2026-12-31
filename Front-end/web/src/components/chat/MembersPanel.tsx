'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, MoreVertical, Trash2, UserMinus, UserPlus } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import { channelTitle } from './chatUi';
import { STAFF_TEAM_LABELS, type StaffTeam } from '@/lib/staffTeams';
import GroupDetails from './GroupDetails';
import { GroupRules, JoinSetting, LeaveGroup } from './GroupSettings';
import GroupHistory from './GroupHistory';
import JoinRequests, { type JoinRequest } from './JoinRequests';
import { chatErrorText as errorText } from './chatErrors';
import { useChatMe, useChatPeople, type ChatChannel, type ChatPerson, type GroupRule, type JoinRule } from '@/hooks/queries/useTeamChat';

/** `added`: in an automatic chat, put there by the admin rather than by their team. */
type Member = ChatPerson & { groupAdmin?: boolean; moderator?: boolean; added?: boolean };
type Members = {
  members: Member[]; canManage: boolean; canDelete?: boolean; createdBy: string | null;
  /** May I choose its admins and settings? (absent from an older server) */
  canRun?: boolean; whoPosts?: GroupRule; whoEdits?: GroupRule;
  /** A chat the app made: its people come from their team. `takenOut` (admin only): those the admin removed. */
  automatic?: boolean; takenOut?: ChatPerson[];
  /** Who else may get in, may I change that, and who is waiting (for those who can let them in). */
  whoJoins?: JoinRule; canOpenUp?: boolean; requests?: JoinRequest[];
};

/** Where the people of an automatic chat come from, in one line. */
function sourceLine(channel: ChatChannel): string {
  if (channel.audience === 'all') return 'Everyone who works here is in this chat. New people join by themselves.';
  const teams = channel.audience === 'teams' ? channel.teams ?? (channel.key ?? '').split(':').slice(1) : channel.team ? [channel.team] : [];
  const names = teams.map((t) => STAFF_TEAM_LABELS[t as StaffTeam] ?? t).join(' and ');
  return `People come from the ${names} team${teams.length > 1 ? 's' : ''}. When someone joins or leaves the team, this list changes by itself.`;
}

/**
 * Group info: a group's name, description and people. Everyone in it can see
 * them; a group admin, a moderator and any team head in it change the people. Only a group
 * admin or the company admin picks group admins, changes settings and deletes the
 * group. In a chat the app made (a team's, or between two teams) only the company
 * admin changes people, and it cannot be deleted. The API enforces all of this.
 */
export default function MembersPanel({ channel, onDeleted }: { channel: ChatChannel; onDeleted?: () => void }) {
  const channelId = channel.id;
  const qc = useQueryClient();
  const key = chatKeys.members(channelId);
  const q = useQuery({ queryKey: key, queryFn: () => apiClient.get<Members>(`/chat/channels/${channelId}/members`) });
  const people = useChatPeople(!!q.data?.canManage);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [openFor, setOpenFor] = useState<string | null>(null);
  const meId = useChatMe().data?.userId;

  const inGroup = useMemo(() => new Set((q.data?.members ?? []).map((m) => m.id)), [q.data]);
  const candidates = (people.data ?? [])
    .filter((p) => !inGroup.has(p.id) && !q.data?.takenOut?.some((t) => t.id === p.id))
    .filter((p) => !filter.trim() || p.name.toLowerCase().includes(filter.trim().toLowerCase()));

  const refresh = async (data: { members: ChatPerson[] }) => {
    qc.setQueryData<Members>(key, (d) => (d ? { ...d, members: data.members } : d));
    await Promise.all([
      qc.invalidateQueries({ queryKey: chatKeys.channels() }),
      ...(q.data?.automatic ? [qc.invalidateQueries({ queryKey: key })] : []), // its "taken out" list changed too
    ]);
  };
  const add = useMutation({
    mutationFn: (userIds: string[]) => apiClient.post<{ members: ChatPerson[] }>(`/chat/channels/${channelId}/members`, { userIds }),
    onSuccess: async (data) => { setPicked([]); setError(''); await refresh(data); },
    onError: (e) => setError(errorText(e, 'Could not add them. Please try again.')),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => apiClient.delete<{ members: ChatPerson[] }>(`/chat/channels/${channelId}/members/${userId}`),
    onSuccess: async (data) => { setError(''); await refresh(data); },
    onError: (e) => setError(errorText(e, 'Could not remove them. Please try again.')),
  });

  const changeAdmin = useMutation({
    mutationFn: ({ userId, to }: { userId: string; to: 'admin' | 'member' | 'handover' | 'moderator' | 'notModerator' }) => {
      if (to === 'handover') return apiClient.post<{ members: Member[] }>(`/chat/channels/${channelId}/handover`, { userId });
      if (to === 'moderator' || to === 'notModerator') return apiClient.put<{ members: Member[] }>(`/chat/channels/${channelId}/moderators/${userId}`, { on: to === 'moderator' });
      return apiClient.put<{ members: Member[] }>(`/chat/channels/${channelId}/admins/${userId}`, { on: to === 'admin' });
    },
    // Handing over or stepping down changes what I may do here, so the whole panel is read again.
    onSuccess: async (data) => { setError(''); setOpenFor(null); await refresh(data); await qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => setError(errorText(e, 'Could not change their role. Please try again.')),
  });

  const removeGroup = useMutation({
    mutationFn: () => apiClient.delete(`/chat/channels/${channelId}`),
    onSuccess: async () => { setError(''); await qc.invalidateQueries({ queryKey: chatKeys.channels() }); onDeleted?.(); },
    onError: (e) => setError(errorText(e, 'Could not delete the group. Please try again.')),
  });

  if (q.isPending) return <p className="flex items-center gap-2 p-4 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading members…</p>;
  if (q.isError) return <p role="alert" className="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorText(q.error, 'Could not load the members.')}</p>;
  const { members, canManage, canDelete, canRun, createdBy, whoPosts = 'everyone', whoEdits = 'admins', automatic, takenOut = [], whoJoins = 'invite', canOpenUp, requests = [] } = q.data;
  const iRunIt = !!members.find((m) => m.id === meId)?.groupAdmin;
  const removeText = (m: Member) => (automatic
    ? `Take ${m.name} out of ${channelTitle(channel)}? They can no longer open it, and they stop getting its order updates and announcements. You can put them back at any time.`
    : `Remove ${m.name} from this group?`);
  const action = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50';

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <GroupDetails channel={channel} />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <JoinRequests channelId={channelId} requests={requests} />
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{members.length} member{members.length === 1 ? '' : 's'}</h3>
        {automatic && <p className="mb-2 text-sm text-gray-600">{sourceLine(channel)}{canManage ? '' : ' Only the admin can add or take out people.'}</p>}
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium text-gray-900">{m.name}</span>
                <span className="ml-2 text-xs text-gray-500">{[m.role === 'admin' ? 'Admin' : m.teamLabel, m.id === createdBy ? 'Created the group' : null, m.added ? 'Added by the admin' : null].filter(Boolean).join(' · ')}</span>
                {m.groupAdmin && <span className="ml-2 whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">Group admin</span>}
                {m.moderator && <span className="ml-2 whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">Moderator</span>}
              </span>
              {/* The admin reads every chat, so cannot be taken out of an automatic one. */}
              {canManage && !(m.groupAdmin ?? m.id === createdBy) && !(m.moderator && !canRun) && !(automatic && m.role === 'admin') && (
                <button type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(removeText(m))) remove.mutate(m.id); }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50" aria-label={`Remove ${m.name}`}>
                  <UserMinus className="h-3.5 w-3.5" /> Remove
                </button>
              )}
              {canRun && (
                <button type="button" onClick={() => setOpenFor(openFor === m.id ? null : m.id)} aria-expanded={openFor === m.id} aria-label={`Options for ${m.name}`}
                  className="grid h-8 w-8 place-items-center rounded-full text-gray-600 hover:bg-gray-100">
                  <MoreVertical className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {canRun && openFor === m.id && (
                <div className="flex basis-full flex-wrap gap-2 pb-1">
                  <button type="button" disabled={changeAdmin.isPending} className={action}
                    onClick={() => changeAdmin.mutate({ userId: m.id, to: m.groupAdmin ? 'member' : 'admin' })}>
                    {m.groupAdmin ? 'Remove as group admin' : 'Make group admin'}
                  </button>
                  {!automatic && !m.groupAdmin && (
                    <button type="button" disabled={changeAdmin.isPending} className={action} title="A moderator can add and remove people, but not change settings"
                      onClick={() => changeAdmin.mutate({ userId: m.id, to: m.moderator ? 'notModerator' : 'moderator' })}>
                      {m.moderator ? 'Remove as moderator' : 'Make moderator'}
                    </button>
                  )}
                  {iRunIt && !automatic && m.id !== meId && (
                    <button type="button" disabled={changeAdmin.isPending} className={action}
                      onClick={() => { if (window.confirm(`Hand over this group to ${m.name}? They become a group admin and you stop being one. You stay in the group.`)) changeAdmin.mutate({ userId: m.id, to: 'handover' }); }}>
                      Hand over the group
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      {takenOut.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Taken out by the admin</h3>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {takenOut.map((p) => (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1"><span className="font-medium text-gray-900">{p.name}</span><span className="ml-2 text-xs text-gray-500">{p.teamLabel}</span></span>
                <button type="button" disabled={add.isPending} onClick={() => add.mutate([p.id])} aria-label={`Put ${p.name} back`} className={action}>Put back</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canManage && (
        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Add people</h3>
          {people.isSuccess && candidates.length > 0 && (
            <p className="text-xs text-gray-500">
              {candidates.length} {candidates.length === 1 ? 'person' : 'people'} you can add{filter.trim() ? ' with that name' : ''}. A group can have everyone on the team.
            </p>
          )}
          {automatic && <p className="text-xs text-gray-600">Anyone you add can read everything already written here.</p>}
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search by name" aria-label="Search people to add"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" />
          {people.isPending && <p className="text-xs text-gray-500">Loading people…</p>}
          {people.isSuccess && candidates.length === 0 && <p className="text-xs text-gray-500">Everyone{filter ? ' with that name' : ''} is already in the group.</p>}
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {candidates.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50">
                  <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
                  <span className="font-medium text-gray-900">{p.name}</span>
                  <span className="text-xs text-gray-500">{p.role === 'admin' ? 'Admin' : p.teamLabel}</span>
                </label>
              </li>
            ))}
          </ul>
          {/* Stays in sight while the list scrolls. */}
          <button type="button" disabled={!picked.length || add.isPending} onClick={() => add.mutate(picked)}
            className="sticky bottom-0 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:bg-gray-200 disabled:text-gray-500">
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} Add {picked.length || ''} to group
          </button>
        </section>
      )}

      {canOpenUp && <JoinSetting channel={channel} whoJoins={whoJoins} />}
      {canRun && <GroupRules channelId={channelId} whoPosts={whoPosts} whoEdits={whoEdits} />}

      {canRun && <GroupHistory channelId={channelId} />}

      {automatic && canRun && (
        <p className="border-t border-gray-100 pt-4 text-sm text-gray-600">
          This chat is built in and cannot be deleted, because order updates and announcements are posted here. You can take people out, or let only group admins send messages.
        </p>
      )}
      {(channel.canLeave || canDelete) && (
        <section className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
          {channel.canLeave && <LeaveGroup channel={channel} onLeft={onDeleted} />}
          {canDelete && (
          <button type="button" disabled={removeGroup.isPending}
            onClick={() => { if (window.confirm(`Delete ${channelTitle(channel)} for everyone? It disappears from everyone's chat list. The company admin can bring it back with its messages and files.`)) removeGroup.mutate(); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
            {removeGroup.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete group
          </button>
          )}
        </section>
      )}
    </div>
  );
}
