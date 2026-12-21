'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, LogOut } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import { useUpdateGroup, type ChatChannel, type GroupRule } from '@/hooks/queries/useTeamChat';
import { channelTitle } from './chatUi';
import { chatErrorText } from './chatErrors';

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
