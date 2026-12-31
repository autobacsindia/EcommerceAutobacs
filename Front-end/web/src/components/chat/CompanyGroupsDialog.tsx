'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import type { ChatChannel, JoinRule } from '@/hooks/queries/useTeamChat';
import { ChannelIcon, Dialog, channelTitle } from './chatUi';
import { chatErrorText } from './chatErrors';

type CompanyGroup = Pick<ChatChannel, 'id' | 'name' | 'description' | 'audience' | 'key'> & {
  memberCount: number; whoJoins: JoinRule; state: 'in' | 'asked' | 'out';
};

/**
 * Every group open to the whole company, whatever team you are in. Joining puts
 * it in your chat list like any other. `canOpenAll`: the admin reads every group,
 * so opens one without joining.
 */
export default function CompanyGroupsDialog({ canOpenAll, onClose, onOpen }: { canOpenAll: boolean; onClose: () => void; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const q = useQuery({ queryKey: chatKeys.companyGroups(), queryFn: () => apiClient.get<{ groups: CompanyGroup[] }>('/chat/groups/company'), staleTime: 0 });
  const act = useMutation({
    mutationFn: ({ id, leaveQueue }: { id: string; leaveQueue?: boolean }) => (leaveQueue
      ? apiClient.delete<{ state: CompanyGroup['state'] }>(`/chat/channels/${id}/join`)
      : apiClient.post<{ state: CompanyGroup['state'] }>(`/chat/channels/${id}/join`, {})),
    onSuccess: async ({ state }, { id, leaveQueue }) => {
      if (state === 'in' && !leaveQueue) {
        await qc.invalidateQueries({ queryKey: chatKeys.channels() });
        onOpen(id);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: chatKeys.companyGroups() }),
  });
  const wanted = filter.trim().toLowerCase();
  const groups = (q.data?.groups ?? []).filter((g) => !wanted || `${g.name} ${g.description}`.toLowerCase().includes(wanted));
  const button = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:opacity-50';
  const quiet = `${button} border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
  const main = `${button} border-blue-700 bg-blue-700 text-white hover:bg-blue-800`;

  return (
    <Dialog title="Company groups" onClose={onClose}>
      <p className="mb-3 text-sm text-gray-600">Groups anyone at work can find, whatever team they are in. A group you join appears in your chat list.</p>
      {(q.isError || act.isError) && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {q.isError ? chatErrorText(q.error, 'Could not load the groups.') : chatErrorText(act.error, 'That did not work. Please try again.')}
        </p>
      )}
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {(q.data?.groups.length ?? 0) > 5 && (
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search groups" aria-label="Search groups"
          className="mb-3 h-10 w-full rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-blue-600" />
      )}
      {q.data && !groups.length && (
        <p className="text-sm text-gray-500">{wanted ? 'No group with that name.' : 'No group is open to everyone yet. A group admin can open one in Group info, under Joining.'}</p>
      )}
      {groups.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {groups.map((g) => {
            const title = channelTitle({ kind: 'space', audience: g.audience, name: g.name });
            const open = g.state === 'in' || canOpenAll;
            return (
              <li key={g.id} className="flex items-center gap-3 px-3 py-2.5">
                <ChannelIcon channel={{ ...g, kind: 'space' } as unknown as ChatChannel} />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block break-words font-medium text-gray-900">{title}</span>
                  {g.description && <span className="line-clamp-2 text-xs text-gray-600">{g.description}</span>}
                  <span className="block text-xs text-gray-500">{g.memberCount} {g.memberCount === 1 ? 'person' : 'people'}</span>
                </span>
                {open && <button type="button" className={quiet} onClick={() => onOpen(g.id)} aria-label={`Open ${title}`}>Open</button>}
                {!open && g.state === 'asked' && (
                  <button type="button" className={quiet} disabled={act.isPending} onClick={() => act.mutate({ id: g.id, leaveQueue: true })} aria-label={`Take back your request to join ${title}`}>Asked · Undo</button>
                )}
                {!open && g.state === 'out' && (
                  <button type="button" className={main} disabled={act.isPending} onClick={() => act.mutate({ id: g.id })} aria-label={`${g.whoJoins === 'open' ? 'Join' : 'Ask to join'} ${title}`}>
                    {g.whoJoins === 'open' ? 'Join' : 'Ask to join'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
