'use client';

/**
 * Polls in team chat, WhatsApp-style: the card in the conversation (tap an
 * answer to vote, tap again to take it back, "View votes" says who chose what)
 * and the "Create a poll" dialog.
 *
 * The tally always comes from the server (chatService.shapePoll). A tap is
 * shown at once (useVotePoll) and replaced by the server's answer.
 */
import { useState } from 'react';
import { BarChart3, Check, Plus, X } from 'lucide-react';
import {
  POLL_MAX_OPTIONS,
  POLL_MIN_OPTIONS,
  POLL_OPTION_MAX,
  POLL_QUESTION_MAX,
  myVotes,
  nextVotes,
  type ChatPerson,
  type ChatPoll,
  type CreatePollVars,
} from '@/hooks/queries/useTeamChat';
import { Avatar, Dialog, newClientId } from './chatUi';

const nameOf = (id: string, meId: string, peopleById: Map<string, ChatPerson>) =>
  id === meId ? 'You' : peopleById.get(id)?.name ?? 'Former member';

export function PollCard({
  poll,
  meId,
  peopleById,
  onVote,
}: {
  poll: ChatPoll;
  meId: string;
  peopleById: Map<string, ChatPerson>;
  /** My whole new choice. Absent = read-only (a pending or deleted message). */
  onVote?: (optionIds: string[]) => void;
}) {
  const [showVotes, setShowVotes] = useState(false);
  const mine = new Set(myVotes(poll, meId));
  const top = Math.max(1, ...poll.options.map((o) => o.count));

  return (
    <div className="gc-bubble mt-0.5 w-full max-w-[min(26rem,100%)] rounded-[20px] rounded-tl-md px-4 py-3" data-testid="chat-poll">
      <p className="flex items-start gap-2 text-[15px] font-semibold text-gray-900">
        <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
        <span className="break-words">{poll.question}</span>
      </p>
      <p className="mt-0.5 text-xs text-gray-500">{poll.multiple ? 'Select one or more' : 'Select one'}</p>
      <ul className="mt-2 space-y-1.5" role={poll.multiple ? 'group' : 'radiogroup'} aria-label={poll.question}>
        {poll.options.map((o) => {
          const chosen = mine.has(o.id);
          return (
            <li key={o.id}>
              <button
                type="button"
                role={poll.multiple ? 'checkbox' : 'radio'}
                aria-checked={chosen}
                disabled={!onVote}
                onClick={() => onVote?.(nextVotes(poll, meId, o.id))}
                className="group w-full rounded-lg px-1 py-1 text-left hover:bg-black/5 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`grid h-5 w-5 shrink-0 place-items-center border-2 ${poll.multiple ? 'rounded-md' : 'rounded-full'} ${
                      chosen ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-gray-400 bg-white'
                    }`}
                  >
                    {chosen && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-sm text-gray-900">{o.text}</span>
                  <span className="text-xs font-semibold tabular-nums text-gray-600" aria-label={`${o.count} ${o.count === 1 ? 'vote' : 'votes'}`}>
                    {o.count}
                  </span>
                </span>
                <span className="ml-7 mt-1 block h-1.5 overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
                  <span
                    className={`block h-full rounded-full transition-[width] duration-300 ${chosen ? 'bg-emerald-600' : 'bg-gray-500'}`}
                    style={{ width: `${(o.count / top) * 100}%` }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 border-t border-black/10 pt-2 text-center">
        <button
          type="button"
          onClick={() => setShowVotes(true)}
          className="text-sm font-semibold text-emerald-700 hover:underline"
        >
          View votes
        </button>
        <span className="ml-2 text-xs text-gray-500">
          {poll.voterCount} {poll.voterCount === 1 ? 'person voted' : 'people voted'}
        </span>
      </div>
      {showVotes && (
        <Dialog title="Poll details" onClose={() => setShowVotes(false)}>
          <p className="mb-3 text-sm font-semibold text-gray-900">{poll.question}</p>
          <ul className="max-h-[60vh] space-y-3 overflow-y-auto" aria-label="Votes">
            {poll.options.map((o) => (
              <li key={o.id}>
                <p className="flex justify-between text-sm font-medium text-gray-800">
                  <span className="break-words">{o.text}</span>
                  <span className="text-gray-500">{o.count} {o.count === 1 ? 'vote' : 'votes'}</span>
                </p>
                {o.userIds.length ? (
                  <ul className="mt-1 space-y-1">
                    {o.userIds.map((id) => {
                      const name = nameOf(id, meId, peopleById);
                      return (
                        <li key={id} className="flex items-center gap-2 text-sm text-gray-700">
                          <Avatar person={peopleById.get(id) ?? null} size="sm" />
                          {name}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-gray-400">No votes</p>
                )}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}

/** Make a poll: a question, 2–12 answers, and whether people may pick several. */
export function PollDialog({
  onCreate,
  onClose,
}: {
  /** Sends it; rejects with a message to show. */
  onCreate: (vars: CreatePollVars) => Promise<unknown>;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // One id for this poll, kept across retries, so a retried send is the same poll.
  const [clientId] = useState(newClientId);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const dupe = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const ready = !!question.trim() && filled.length >= POLL_MIN_OPTIONS && !dupe;

  const setOption = (i: number, v: string) =>
    setOptions((list) => {
      const next = list.map((o, j) => (j === i ? v : o));
      // Typing into the last box opens another, up to the limit — as in WhatsApp.
      if (i === next.length - 1 && v.trim() && next.length < POLL_MAX_OPTIONS) next.push('');
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      await onCreate({ question: question.trim(), options: filled, multiple, clientId });
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Couldn’t send the poll. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Create poll" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <label className="block text-sm font-medium text-gray-700">
          Question
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={POLL_QUESTION_MAX}
            placeholder="Ask a question"
            autoFocus
            className="mt-1 h-10 w-full rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-blue-600"
          />
        </label>
        <p className="mt-3 text-sm font-medium text-gray-700">Options</p>
        <ul className="mt-1 space-y-1.5">
          {options.map((o, i) => (
            <li key={i} className="flex items-center gap-1.5">
              <input
                value={o}
                onChange={(e) => setOption(i, e.target.value)}
                maxLength={POLL_OPTION_MAX}
                placeholder={`Option ${i + 1}`}
                aria-label={`Option ${i + 1}`}
                autoFocus={i > 1 && !o}
                className="h-9 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm outline-none focus:border-blue-600"
              />
              {options.length > POLL_MIN_OPTIONS && (
                <button
                  type="button"
                  onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                  aria-label={`Remove option ${i + 1}`}
                  className="grid h-8 w-8 place-items-center rounded-full text-gray-500 hover:bg-gray-100"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {/* Always visible: a poll often has more than two answers (A / B / C…). */}
        <div className="mt-1.5 flex items-center justify-between">
          {options.length < POLL_MAX_OPTIONS ? (
            <button
              type="button"
              onClick={() => setOptions((list) => [...list, ''])}
              className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"
            >
              <Plus className="h-4 w-4" /> Add option
            </button>
          ) : <span />}
          <span className="text-xs text-gray-500">{options.length}/{POLL_MAX_OPTIONS} options</span>
        </div>
        {dupe && <p className="mt-1 text-xs text-red-600">Each option must be different.</p>}
        <label className="mt-3 flex items-center justify-between gap-3 text-sm text-gray-800">
          Allow multiple answers
          <input
            type="checkbox"
            role="switch"
            checked={multiple}
            onChange={(e) => setMultiple(e.target.checked)}
            className="h-5 w-5 accent-emerald-600"
          />
        </label>
        {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={!ready || busy}
            className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? 'Sending…' : 'Send poll'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
