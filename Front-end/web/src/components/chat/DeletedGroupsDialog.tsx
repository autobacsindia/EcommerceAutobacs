'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, RotateCcw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import { Dialog, channelTitle } from './chatUi';
import { chatErrorText } from './chatErrors';

type DeletedGroup = { id: string; name: string; description: string; memberCount: number; deletedAt: string | null; deletedBy: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Company admin: bring back a deleted group with its people, messages and files. */
export default function DeletedGroupsDialog({ onClose, onRestored }: { onClose: () => void; onRestored: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: chatKeys.deletedGroups(), queryFn: () => apiClient.get<{ groups: DeletedGroup[] }>('/chat/groups/deleted'), staleTime: 0 });
  const restore = useMutation({
    mutationFn: (id: string) => apiClient.post<{ channel: { id: string; name: string } }>(`/chat/groups/${id}/restore`, {}),
    onSuccess: async ({ channel }) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: chatKeys.channels() }),
        qc.invalidateQueries({ queryKey: chatKeys.deletedGroups() }),
      ]);
      onRestored(channel.id);
    },
  });
  return (
    <Dialog title="Deleted groups" onClose={onClose}>
      <p className="mb-3 text-sm text-gray-600">Restore brings a group back with its people, messages and files.</p>
      {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
      {(q.isError || restore.isError) && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {q.isError ? chatErrorText(q.error, 'Could not load the deleted groups.') : chatErrorText(restore.error, 'Could not restore the group. Please try again.')}
        </p>
      )}
      {q.data?.groups.length === 0 && <p className="text-sm text-gray-500">No deleted groups.</p>}
      {!!q.data?.groups.length && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {q.data.groups.map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <span className="min-w-0 text-sm">
                <span className="block break-words font-medium text-gray-900">{channelTitle({ kind: 'space', audience: 'members', name: g.name })}</span>
                <span className="block text-xs text-gray-500">
                  {[`${g.memberCount} ${g.memberCount === 1 ? 'person' : 'people'}`, g.deletedAt && `deleted ${day(g.deletedAt)}${g.deletedBy ? ` by ${g.deletedBy}` : ''}`].filter(Boolean).join(' · ')}
                </span>
              </span>
              <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(g.id)} aria-label={`Restore ${g.name}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restore
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
