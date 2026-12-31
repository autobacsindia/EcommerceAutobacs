'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { chatKeys } from '@/hooks/queries/keys';
import type { ChatPerson } from '@/hooks/queries/useTeamChat';
import { chatErrorText } from './chatErrors';

export type JoinRequest = ChatPerson & { askedAt: string };

/** People who asked to join this group, for whoever looks after its members. */
export default function JoinRequests({ channelId, requests }: { channelId: string; requests: JoinRequest[] }) {
  const qc = useQueryClient();
  const answer = useMutation({
    mutationFn: ({ userId, accept }: { userId: string; accept: boolean }) => apiClient.put(`/chat/channels/${channelId}/requests/${userId}`, { accept }),
    // Also after a refusal: someone else may have answered first.
    onSettled: () => Promise.all([
      qc.invalidateQueries({ queryKey: chatKeys.members(channelId) }),
      qc.invalidateQueries({ queryKey: chatKeys.channels() }),
    ]),
  });
  if (!requests.length && !answer.isError) return null;
  const button = 'rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
  return (
    <section aria-label="Requests to join">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Asked to join</h3>
      {answer.isError && <p role="alert" className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{chatErrorText(answer.error, 'Could not save your answer. Please try again.')}</p>}
      {requests.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {requests.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="font-medium text-gray-900">{p.name}</span><span className="ml-2 text-xs text-gray-500">{p.role === 'admin' ? 'Admin' : p.teamLabel}</span></span>
              <button type="button" disabled={answer.isPending} aria-label={`Do not let ${p.name} in`} onClick={() => answer.mutate({ userId: p.id, accept: false })}
                className={`${button} border-gray-300 bg-white text-gray-800 hover:bg-gray-50`}>Not now</button>
              <button type="button" disabled={answer.isPending} aria-label={`Let ${p.name} in`} onClick={() => answer.mutate({ userId: p.id, accept: true })}
                className={`${button} border-blue-700 bg-blue-700 text-white hover:bg-blue-800`}>Let in</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
