'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { uploadDirect } from '@/lib/directUpload';
import { useChatPeople, useOpenDm, type ChatPerson } from '@/hooks/queries/useTeamChat';
import { Dialog, newClientId } from '@/components/chat/chatUi';

/**
 * Send one person's results card, as a picture, into a direct chat with
 * whoever is picked. The person the card is about is listed first.
 *
 * One clientId per dialog, so a double tap or a retry sends it once.
 */
export default function ShareCardDialog({
  cardName,
  makeImage,
  onClose,
}: {
  cardName: string;
  makeImage: () => Promise<File>;
  onClose: () => void;
}) {
  const { data: people = [], isLoading } = useChatPeople();
  const openDm = useOpenDm();
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<{ person: ChatPerson; channelId: string } | null>(null);
  const clientId = useRef(newClientId()).current;

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const first = cardName.toLowerCase();
    return people
      .filter((p) => p.name.toLowerCase().includes(term))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(first)) - Number(a.name.toLowerCase().startsWith(first)));
  }, [people, q, cardName]);

  const send = async (p: ChatPerson) => {
    if (busyId) return;
    setBusyId(p.id);
    setError('');
    try {
      const file = await makeImage();
      const { channel } = await openDm.mutateAsync(p.id);
      const uploads = await uploadDirect(`/chat/channels/${channel.id}/uploads`, [file]);
      await apiClient.post(`/chat/channels/${channel.id}/messages`, {
        text: `Your Year-End 2026 feedback card 🎉 Thank you for this year!`,
        clientId,
        uploads,
      });
      setSent({ person: p, channelId: channel.id });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Couldn’t send it. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog title={`Share ${cardName}’s card`} onClose={onClose}>
      {sent ? (
        <div className="text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-green-100 text-green-700">
            <Check className="h-6 w-6" />
          </div>
          <p className="text-sm text-gray-800">Sent to {sent.person.name} in chat.</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link href={`/admin/chat?c=${sent.channelId}`} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
              Open chat
            </Link>
            <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Done
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm text-gray-600">Pick who gets it. The card goes into your chat with them as a picture.</p>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a person"
            aria-label="Find a person"
            autoFocus
            className="mb-2 h-10 w-full rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-blue-600"
          />
          <ul className="max-h-72 overflow-y-auto rounded-lg border border-gray-200" aria-label="People">
            {isLoading && <li className="p-3 text-sm text-gray-500">Loading people…</li>}
            {!isLoading && shown.length === 0 && <li className="p-3 text-sm text-gray-500">No one found</li>}
            {shown.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={!!busyId}
                  onClick={() => void send(p)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50 disabled:opacity-50"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-700">
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-gray-900">{p.name}</span>
                    {p.teamLabel && <span className="block truncate text-xs text-gray-500">{p.teamLabel}</span>}
                  </span>
                  {busyId === p.id && <span className="text-xs text-gray-500">Sending…</span>}
                </button>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {error}
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
