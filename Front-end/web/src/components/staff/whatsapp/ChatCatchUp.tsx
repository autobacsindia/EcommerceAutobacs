'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ListChecks, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import type { CatchUp, ChatAway } from './chatTypes';

const PARTS = [
  ['pending', 'Still pending'],
  ['promised', 'We promised'],
  ['wants', 'They want'],
  ['discussed', 'Already discussed'],
] as const;

/** "The AI sent 3 replies since Arun last wrote, 2 Jan, 9:40 am." Null when it sent none. */
export function awayLine(away: ChatAway | null | undefined, aiName: string): string | null {
  if (!away?.aiReplies) return null;
  const replies = `${aiName} sent ${away.aiReplies} ${away.aiReplies === 1 ? 'reply' : 'replies'}`;
  return away.lastStaff
    ? `${replies} since ${away.lastStaff.name || 'the team'} last wrote, ${formatDateTimeIST(away.lastStaff.at)}.`
    : `${replies}. Nobody from the team has written here yet.`;
}

/**
 * For a salesperson coming back to a chat: what the AI did meanwhile, what it asked the
 * team for, and, on a button, what was discussed, promised and is pending. WhatsApp and
 * Instagram. Nothing here is sent to the customer.
 */
export default function ChatCatchUp({ path, aiName, away, catchUp, showAsk = false, onSaved }: {
  /** The chat's API path, e.g. /staff/whatsapp-chats/%2B91… */
  path: string;
  aiName: string;
  away?: ChatAway | null;
  catchUp?: CatchUp | null;
  /** Show what the AI asked the team for (off where the page already says it). */
  showAsk?: boolean;
  onSaved: (catchUp: CatchUp) => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [path]);
  const run = useMutation({
    mutationFn: () => apiClient.post<{ catchUp: CatchUp }>(`${path}/catch-up`, {}),
    onSuccess: (res) => { onSaved(res.catchUp); setOpen(true); },
  });
  const line = awayLine(away, aiName);
  const ask = showAsk ? away?.asked : null;
  const press = () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (!catchUp?.current) run.mutate();
  };
  const empty = catchUp && !catchUp.customer && PARTS.every(([key]) => !catchUp[key].length);

  return (
    <div className="border-b border-gray-200 bg-white px-4 py-2 text-sm text-gray-800">
      {ask && (
        <p className="mb-1 font-medium text-red-800">
          {aiName} asked the team: {ask.label}.{ask.summary ? ` ${ask.summary}` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-gray-600">{line || 'New to this chat?'}</span>
        <button type="button" onClick={press} disabled={run.isPending} aria-expanded={open}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60">
          {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ListChecks className="h-4 w-4" aria-hidden />}
          {run.isPending ? 'Reading the chat…' : open ? 'Hide summary' : 'What happened so far?'}
        </button>
      </div>
      {run.isError && <p role="alert" className="mt-1 text-red-700">{errorMessage(run.error, 'Could not summarise this chat. Please try again.')}</p>}
      {open && catchUp && !run.isPending && (
        <div role="region" aria-label="Chat summary" className="mt-2 max-h-64 space-y-2 overflow-y-auto border-t border-gray-100 pt-2">
          {catchUp.customer && <p><strong>Customer:</strong> {catchUp.customer}</p>}
          {PARTS.map(([key, label]) => !!catchUp[key].length && (
            <div key={key}>
              <p className="font-semibold">{label}</p>
              <ul className="list-disc pl-5">{catchUp[key].map((t, i) => <li key={i} className="break-words">{t}</li>)}</ul>
            </div>
          ))}
          {empty && <p>Nothing to report yet.</p>}
          {catchUp.unreadable > 0 && (
            <p className="text-amber-900">
              {catchUp.unreadable} {catchUp.unreadable === 1 ? 'reply was' : 'replies were'} typed outside this panel, so {catchUp.unreadable === 1 ? 'its' : 'their'} words are not included.
            </p>
          )}
          <p className="text-xs text-gray-500">
            Written by AI, {formatDateTimeIST(catchUp.at)}. Check the chat before you quote a price or a promise.
            {!catchUp.current && (
              <> New messages came in after this. <button type="button" onClick={() => run.mutate()} className="font-medium text-blue-700 underline">Update it</button></>
            )}
          </p>
        </div>
      )}
    </div>
  );
}
