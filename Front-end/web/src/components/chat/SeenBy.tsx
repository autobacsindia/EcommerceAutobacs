'use client';

/**
 * "Seen by": who has read one of my messages, and who has not yet.
 *
 * - SeenByDialog: the full list (message menu → "Seen by").
 * - SeenLine: under my newest message — "Seen" in a one-to-one chat, "Seen by
 *   2 of 5" in a group or space (a click opens the list). Updated live in direct
 *   messages (the stream's "seen" event); spaces refresh when reopened, so one
 *   person reading #company never wakes everyone's screen.
 */
import { CheckCheck, Check } from 'lucide-react';
import { useSeenBy, type ChatMessage } from '@/hooks/queries/useTeamChat';
import { Avatar, Dialog } from './chatUi';

export function SeenByDialog({ channelId, message, onClose }: { channelId: string; message: ChatMessage; onClose: () => void }) {
  const { data, isLoading, isError, refetch } = useSeenBy(channelId, message.id);
  return (
    <Dialog title="Seen by" onClose={onClose}>
      {isLoading && <p className="text-sm text-gray-500">Loading…</p>}
      {isError && (
        <p className="text-sm text-red-700">
          Could not load who has seen it.{' '}
          <button type="button" className="font-semibold underline" onClick={() => void refetch()}>Try again</button>
        </p>
      )}
      {data && (
        <div className="space-y-4">
          <section aria-label="Seen">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Seen · {data.seen.length}</h3>
            {data.seen.length === 0 ? (
              <p className="text-sm text-gray-500">Nobody yet.</p>
            ) : (
              <ul className="space-y-1">
                {data.seen.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm text-gray-900">
                    <Avatar person={p} size="sm" /> <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-gray-500">{p.teamLabel}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {data.notSeen.length > 0 && (
            <section aria-label="Not seen yet">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Not seen yet · {data.notSeen.length}</h3>
              <ul className="space-y-1">
                {data.notSeen.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm text-gray-600">
                    <Avatar person={p} size="sm" /> <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-gray-400">{p.teamLabel}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function SeenLine({ channelId, message, oneToOne, onOpen }: {
  channelId: string;
  message: ChatMessage;
  /** A direct message with one other person: just "Seen" / "Sent". */
  oneToOne: boolean;
  onOpen: () => void;
}) {
  const { data } = useSeenBy(channelId, message.id);
  if (!data) return null;
  const seen = data.seen.length;
  const total = seen + data.notSeen.length;
  const label = oneToOne
    ? (seen ? 'Seen' : 'Sent')
    : seen === 0 ? 'Not seen yet' : seen === total ? 'Seen by everyone' : `Seen by ${seen} of ${total}`;
  return (
    <div className="flex justify-end px-4 pb-1">
      <button
        type="button"
        onClick={onOpen}
        className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] hover:bg-gray-100 ${seen ? 'text-blue-700' : 'text-gray-500'}`}
        aria-label={`${label}. Show who has seen it`}
      >
        {seen ? <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
        {label}
      </button>
    </div>
  );
}
