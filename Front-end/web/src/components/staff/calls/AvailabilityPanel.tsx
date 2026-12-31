'use client';

/**
 * "Can I take calls?": my own Available / Busy / Offline, and the team's. The GTM head
 * and the admin can change anyone's. Busy and Offline end by themselves (the server says when).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import { AVAILABILITY_DOT, availabilityLine, type AvailabilityBoard, type SalesPersonState } from './availability';

const CHOICES = [
  { value: 'available', label: 'Available', body: { status: 'available' } },
  { value: 'busy15', label: 'Busy 15 min', body: { status: 'busy', minutes: 15 } },
  { value: 'busy60', label: 'Busy 1 hour', body: { status: 'busy', minutes: 60 } },
  { value: 'offline', label: 'Offline today', body: { status: 'offline' } },
] as const;

export default function AvailabilityPanel() {
  const qc = useQueryClient();
  const board = useQuery({
    queryKey: staffKeys.callAvailability(),
    queryFn: () => apiClient.get<AvailabilityBoard>('/staff/calls/availability'),
    refetchInterval: 60_000,
  });
  const change = useMutation({
    mutationFn: (v: { userId?: string; body: (typeof CHOICES)[number]['body'] }) => apiClient.put<{ person: SalesPersonState }>('/staff/calls/availability', { ...v.body, ...(v.userId ? { userId: v.userId } : {}) }),
    onSettled: () => qc.invalidateQueries({ queryKey: staffKeys.callAvailability() }),
  });
  if (board.isError) return <p role="alert" className="text-sm text-red-700">{errorMessage(board.error, 'Could not load who is available.')}</p>;
  if (!board.data) return null;
  const { mine, people, canSetOthers } = board.data;
  const fixed = mine?.why === 'leave' || mine?.why === 'closed';
  return (
    <section aria-label="Who can take calls" className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
      {mine && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-1 text-sm font-medium text-gray-900">You: {availabilityLine(mine)}</p>
          {!fixed && CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              disabled={change.isPending || (c.value === 'available' && mine.status === 'available')}
              onClick={() => change.mutate({ body: c.body })}
              className="rounded-full border border-gray-300 px-3 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {people.filter((p) => !p.me).map((p) => (
          <li key={p.userId} className="flex items-center gap-1.5 text-xs text-gray-700">
            <span aria-hidden className={`h-2 w-2 rounded-full ${AVAILABILITY_DOT[p.status]}`} />
            <span className="font-medium text-gray-900">{p.name}</span> {availabilityLine(p)}
            {canSetOthers && p.why !== 'leave' && p.why !== 'closed' && (
              <button
                type="button"
                disabled={change.isPending}
                onClick={() => change.mutate({ userId: p.userId, body: p.status === 'available' ? CHOICES[2].body : CHOICES[0].body })}
                className="font-medium text-emerald-700 underline disabled:opacity-50"
              >
                {p.status === 'available' ? `Set ${p.name} busy for 1 hour` : `Set ${p.name} available`}
              </button>
            )}
          </li>
        ))}
      </ul>
      {change.isError && <p role="alert" className="text-xs text-red-700">{errorMessage(change.error, 'Could not change this.')}</p>}
    </section>
  );
}
