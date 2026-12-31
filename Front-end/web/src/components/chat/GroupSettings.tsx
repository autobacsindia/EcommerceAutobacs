'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, LogOut } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import { useUpdateGroup, type ChatChannel, type GroupRule, type JoinRule } from '@/hooks/queries/useTeamChat';
import { channelTitle } from './chatUi';
import { chatErrorText } from './chatErrors';

export const JOIN_RULES: Array<{ value: JoinRule; label: string; note: string }> = [
  { value: 'invite', label: 'Only people we add', note: 'Private. Nobody else can see that this group exists.' },
  { value: 'ask', label: 'Anyone at work can ask to join', note: 'Everyone sees its name in Company groups. Someone here lets each person in.' },
  { value: 'open', label: 'Anyone at work can join', note: 'Everyone sees its name in Company groups and can join in one click.' },
];

/** The choice itself, for a new group and for an existing one. */
export function JoinRulePicker({ value, onChange, disabled }: { value: JoinRule; onChange: (v: JoinRule) => void; disabled?: boolean }) {
  return (
    <label className="block text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-gray-900">Who can find and join it</span>
        <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as JoinRule)}
          className="max-w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100">
          {JOIN_RULES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </span>
      <span className="mt-1 block text-xs text-gray-600">{JOIN_RULES.find((r) => r.value === value)?.note}</span>
    </label>
  );
}

/** Open an existing group to the company, or close it again. */
export function JoinSetting({ channel, whoJoins }: { channel: ChatChannel; whoJoins: JoinRule }) {
  const save = useUpdateGroup();
  const change = (next: JoinRule) => {
    // Opening shows old messages to people who were never in the group, so say it first.
    if (whoJoins === 'invite' && !window.confirm(`Let people outside ${channelTitle(channel)} join it? Whoever joins can read everything already written here, including old messages and files.`)) return;
    save.mutate({ channelId: channel.id, whoJoins: next });
  };
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Joining</h3>
      {save.isError && <p role="alert" className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(save.error, 'Could not save. Please try again.')}</p>}
      <div className="rounded-xl border border-gray-200 px-3 py-2.5">
        <JoinRulePicker value={save.isPending && save.variables?.whoJoins ? save.variables.whoJoins : whoJoins} disabled={save.isPending} onChange={change} />
      </div>
    </section>
  );
}

/** Who may write in the group, and who may change its details. Group admins only (the API checks again). */
export function GroupRules({ channelId, whoPosts, whoEdits }: { channelId: string; whoPosts: GroupRule; whoEdits: GroupRule }) {
  const save = useUpdateGroup();
  const rule = (label: string, field: 'whoPosts' | 'whoEdits', value: GroupRule) => (
    <label className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
      <span className="text-gray-900">{label}</span>
      <select
        value={save.isPending && save.variables?.[field] ? save.variables[field] : value}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ channelId, [field]: e.target.value as GroupRule })}
        className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
      >
        <option value="everyone">Everyone in the group</option>
        <option value="admins">Only group admins</option>
      </select>
    </label>
  );
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Group settings</h3>
      {save.isError && <p role="alert" className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(save.error, 'Could not save. Please try again.')}</p>}
      <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
        {rule('Who can send messages', 'whoPosts', whoPosts)}
        {rule('Who can change the name, photo and description', 'whoEdits', whoEdits)}
      </div>
    </section>
  );
}

/** Leave the group. The only group admin is told to hand it over first. */
export function LeaveGroup({ channel, onLeft }: { channel: ChatChannel; onLeft?: () => void }) {
  const qc = useQueryClient();
  const leave = useMutation({
    mutationFn: () => apiClient.post(`/chat/channels/${channel.id}/leave`, {}),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: chatKeys.channels() }); onLeft?.(); },
  });
  return (
    <div>
      {leave.isError && <p role="alert" className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(leave.error, 'Could not leave the group. Please try again.')}</p>}
      <button type="button" disabled={leave.isPending}
        onClick={() => { if (window.confirm(`Leave ${channelTitle(channel)}? You will no longer see its messages. Someone in the group can add you back.`)) leave.mutate(); }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
        {leave.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />} Leave group
      </button>
    </div>
  );
}
