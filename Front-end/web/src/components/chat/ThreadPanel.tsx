'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { chatKeys } from '@/hooks/queries/keys';
import { upsertReply, useDeleteMessage, useEditMessage, useReactToMessage, useSendMessage, useVotePoll, useStarMessage, useThread, useTypingSignal } from '@/hooks/queries/useTeamChat';
import { useTypingLine } from '@/lib/chatTyping';
import type { ChatChannel, ChatMessage, ChatPerson, SendVars, ThreadData } from '@/hooks/queries/useTeamChat';
import { useResendStore } from './resend';
import PostingClosed from './PostingClosed';
import Composer, { mentionableTeams, type ComposerHandle } from './Composer';
import { draftKey } from './chatDrafts';
import { DropOverlay, useFileDrop } from './useFileDrop';
import { ChatPhotos } from './ChatPhotoViewer';
import MessageItem from './MessageItem';
import { channelTitle } from './QuickSwitcher';

/**
 * One thread: the message it hangs from, its replies, and a composer that
 * replies in it. On a wide screen it sits beside the conversation; on a phone
 * it covers it, with a close button back to the channel.
 *
 * Replies arrive live through the same stream as the timeline (TeamChat writes
 * them into this query's cache), so nothing here polls.
 */
export default function ThreadPanel({
  channel,
  rootId,
  meId,
  meName,
  isAdmin,
  people,
  peopleById,
  orderHref,
  onClose,
  onMarkUnread,
  onForward,
  onPin,
  onOpenPerson,
}: {
  channel: ChatChannel;
  rootId: string;
  meId: string;
  meName: string;
  isAdmin: boolean;
  people: ChatPerson[];
  peopleById: Map<string, ChatPerson>;
  orderHref: (id: string) => string;
  onClose: () => void;
  /** Mark a message unread (held by the conversation, which owns reading). */
  onMarkUnread?: (m: ChatMessage) => void;
  /** Forward a message (the conversation owns the dialog). */
  onForward?: (m: ChatMessage) => void;
  onPin?: (m: ChatMessage, on: boolean) => void;
  onOpenPerson?: (personId: string) => void;
}) {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useThread(rootId);
  const send = useSendMessage(channel.id);
  const signalTyping = useTypingSignal(channel.id, rootId);
  const edit = useEditMessage(channel.id);
  const remove = useDeleteMessage(channel.id);
  const react = useReactToMessage(channel.id, meId);
  const vote = useVotePoll(channel.id, meId);
  const star = useStarMessage();
  const [quote, setQuote] = useState<ChatMessage | null>(null);
  // Files dropped on the thread go to the thread's composer (and not the conversation's).
  const composer = useRef<ComposerHandle>(null);
  const mayPost = channel.canPost !== false;
  const drop = useFileDrop((dropped, folders) => composer.current?.addFiles(dropped, folders), mayPost);
  const scroller = useRef<HTMLDivElement>(null);
  const replies = data?.replies ?? [];

  // Newest reply in view, as in the conversation.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [replies.length, rootId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const resend = useResendStore();
  const retry = (msg: ChatMessage) => doSend(resend.varsFor(msg));

  const doSend = (vars: SendVars) => {
    resend.remember(vars);
    const optimistic: ChatMessage = {
      id: `pending-${vars.clientId}`,
      channelId: channel.id,
      seq: Number.MAX_SAFE_INTEGER,
      kind: 'user',
      text: vars.text,
      deleted: false,
      sender: { id: meId, name: meName, role: isAdmin ? 'admin' : 'staff', team: null, teamLabel: null, isHead: false },
      clientId: vars.clientId,
      attachments: [],
      mentions: vars.mentions ?? [],
      mentionTeams: vars.mentionTeams ?? [],
      refs: [],
      quote: quote && vars.quoteId === quote.id
        ? { id: quote.id, seq: quote.seq, by: quote.kind === 'system' ? 'Autobacs updates' : quote.sender?.name ?? '', preview: quote.text }
        : null,
      createdAt: new Date().toISOString(),
      threadRoot: rootId,
      pending: true,
    };
    const key = chatKeys.thread(rootId);
    qc.setQueryData<ThreadData>(key, (d) => upsertReply(d, optimistic));
    send.mutate({ ...vars, threadRoot: rootId }, {
      onSuccess: () => resend.forget(vars.clientId),
      onError: () => qc.setQueryData<ThreadData>(key, (d) => upsertReply(d, { ...optimistic, pending: false, failed: true })),
    });
  };

  const item = (m: ChatMessage, previous?: ChatMessage) => (
    <MessageItem
      key={m.id}
      message={m}
      previous={previous}
      meId={meId}
      meName={meName}
      peopleById={peopleById}
      orderHref={orderHref}
      onRetry={retry}
      onQuote={setQuote}
      onJumpTo={(id) => document.getElementById(`chat-msg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
      onEdit={(msg, text) => edit.mutateAsync({ id: msg.id, text })}
      onDelete={(msg) => remove.mutateAsync(msg.id)}
      canDeleteAny={channel.canRunGroup}
      onReact={(msg, emoji, on) => react.mutate({ message: msg, emoji, on })}
      onVote={(msg, optionIds) => vote.mutate({ message: msg, optionIds })}
      onStar={(msg, on) => star.mutate({ id: msg.id, on })}
      // A reply never counts on the chat (it lives in its thread), so marking one
      // unread would change nothing you can see: only the thread's first message offers it.
      onMarkUnread={m.threadRoot ? undefined : onMarkUnread}
      onForward={onForward}
      onPin={onPin}
      onOpenPerson={onOpenPerson}
    />
  );

  return (
    <aside
      className="absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col bg-white xl:relative xl:ml-2 xl:w-[380px] xl:shrink-0 xl:rounded-2xl"
      aria-label="Thread"
      {...drop.handlers}
    >
      <DropOverlay show={drop.active} />
      <header className="flex items-center gap-2 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900">Thread</h3>
          <p className="truncate text-xs text-gray-500">
            {channelTitle(channel)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="ml-auto shrink-0 rounded-lg p-2.5 text-gray-600 hover:bg-gray-100"
          aria-label="Close thread"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-live="polite">
        {isLoading && <p className="py-10 text-center text-sm text-gray-500">Loading thread…</p>}
        {isError && (
          <p className="py-10 text-center text-sm text-gray-600">
            Couldn&apos;t load this thread.{' '}
            <button type="button" className="font-semibold text-blue-700 underline" onClick={() => refetch()}>
              Try again
            </button>
          </p>
        )}
        {data && (
          <ChatPhotos messages={[data.root, ...replies]}>
            {item(data.root)}
            <div className="my-3 flex items-center gap-3 text-xs font-medium text-gray-500">
              <span className="h-px flex-1 bg-gray-200" />
              {replies.length ? `${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}` : 'No replies yet'}
              <span className="h-px flex-1 bg-gray-200" />
            </div>
            {replies.map((m, i) => item(m, replies[i - 1]))}
            {data.nextAfter != null && (
              <p className="py-2 text-center text-xs text-gray-400">Showing the first {replies.length} replies.</p>
            )}
          </ChatPhotos>
        )}
      </div>

      <TypingLine channelId={channel.id} threadRoot={rootId} />
      {!mayPost ? <PostingClosed /> : (
      <Composer
        key={rootId}
        draftKey={draftKey(meId, channel.id, rootId)}
        handle={composer}
        channelName={channelTitle(channel)}
        people={people.filter((p) => p.id !== meId)}
        teams={mentionableTeams(channel)}
        onSend={doSend}
        onTyping={signalTyping}
        placeholder="Reply in thread"
        quote={quote}
        onClearQuote={() => setQuote(null)}
      />
      )}
    </aside>
  );
}

/** "Ravi is typing…" under the messages; reserves its line so nothing jumps. */
function TypingLine({ channelId, threadRoot }: { channelId: string; threadRoot: string | null }) {
  const line = useTypingLine(channelId, threadRoot);
  return (
    <p className="h-5 truncate px-4 text-xs italic text-gray-500" aria-live="polite">
      {line}
    </p>
  );
}
