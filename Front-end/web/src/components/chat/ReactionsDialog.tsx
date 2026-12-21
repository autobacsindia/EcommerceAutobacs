'use client';

/**
 * Who reacted: click the emoji under a message and see everyone who reacted —
 * "All" and one tab per emoji, my own row first ("Click to remove"). Drawn from
 * the message itself, so it follows the live stream while it is open.
 */
import { useState } from 'react';
import type { ChatMessage, ChatPerson } from '@/hooks/queries/useTeamChat';
import { Avatar, Dialog } from './chatUi';

export default function ReactionsDialog({ reactions, initial, meId, peopleById, onReact, onClose }: {
  reactions: NonNullable<ChatMessage['reactions']>;
  /** The emoji that was clicked: its tab opens first. */
  initial: string;
  meId: string;
  peopleById: Map<string, ChatPerson>;
  /** Absent when this message can no longer be reacted to (the list still shows). */
  onReact?: (emoji: string, on: boolean) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string | null>(initial);
  // The last person took that emoji off: back to "All".
  const tab = chosen !== null && reactions.some((r) => r.emoji === chosen) ? chosen : null;
  const total = reactions.reduce((n, r) => n + r.userIds.length, 0);
  const everyone = reactions
    .filter((r) => tab === null || r.emoji === tab)
    .flatMap((r) => r.userIds.map((id) => ({ emoji: r.emoji, id, mine: id === meId, person: peopleById.get(id) })));
  const rows = [...everyone.filter((r) => r.mine), ...everyone.filter((r) => !r.mine)];
  const tabs: { emoji: string | null; n: number }[] = [
    { emoji: null, n: total }, ...reactions.map((r) => ({ emoji: r.emoji, n: r.userIds.length })),
  ];
  return (
    <Dialog title={total === 1 ? '1 reaction' : `${total} reactions`} onClose={onClose}>
      <div role="tablist" aria-label="Reactions" className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button key={t.emoji ?? 'all'} type="button" role="tab" aria-selected={tab === t.emoji}
            onClick={() => setChosen(t.emoji)}
            className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-sm ${
              tab === t.emoji ? 'bg-blue-50 font-semibold text-blue-800' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}>
            <span>{t.emoji ?? 'All'}</span> <span className="tabular-nums">{t.n}</span>
          </button>
        ))}
      </div>
      <ul className="mt-3 max-h-72 space-y-0.5 overflow-y-auto">
        {rows.map((r) => {
          const name = r.mine ? 'You' : r.person?.name ?? 'Former member';
          const body = (
            <>
              {r.person && <Avatar person={r.person} size="sm" />}
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-gray-900">{name}</span>
                <span className="block truncate text-xs text-gray-500">{r.mine && onReact ? 'Click to remove' : r.person?.teamLabel}</span>
              </span>
              <span className="text-xl">{r.emoji}</span>
            </>
          );
          return (
            <li key={`${r.emoji}-${r.id}`}>
              {r.mine && onReact ? (
                <button type="button" aria-label={`Remove your ${r.emoji}`}
                  onClick={() => { onReact(r.emoji, false); if (total <= 1) onClose(); }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-gray-100">{body}</button>
              ) : (
                <div className="flex items-center gap-2.5 px-2 py-1.5 text-sm">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {tab !== null && onReact && !rows.some((r) => r.mine) && (
        <button type="button" onClick={() => onReact(tab, true)}
          className="mt-3 w-full rounded-full bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100">
          React with {tab} too
        </button>
      )}
    </Dialog>
  );
}
