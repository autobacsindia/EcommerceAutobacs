'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Bot, ExternalLink, EyeOff, Loader2, Pause, Play, Send } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { LIVE_FALLBACK_POLL_MS } from '@/components/staff/whatsapp/useLiveWhatsApp';
import { aiTimingLine, isNearBottom, isNoAnswerType, newSendKey, STATE_LABEL, type ChatMessage, type ChatPerson } from '@/components/staff/whatsapp/chatTypes';
import ChatCatchUp from '@/components/staff/whatsapp/ChatCatchUp';
import ResolveControl, { ResolutionLog, ResolvedNote } from '@/components/staff/leads/ResolveControl';
import { dmBody, modeLine, whoWrote, writtenByAi, type InstagramChat, type InstagramSummary } from './instagramTypes';

const BASE = '/staff/instagram-chats';
const BTN = 'inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60';

function bubbleTone(m: ChatMessage): string {
  if (m.dir === 'in') return 'border border-gray-200 bg-white text-gray-900';
  if (m.state === 'sent') return 'border border-emerald-200 bg-emerald-50 text-gray-900';
  if (m.state === 'blocked' || m.state === 'failed') return 'border border-red-200 bg-red-50 text-red-900';
  return 'border border-dashed border-amber-300 bg-amber-50 text-gray-900';
}

function Bubble({ m, assistantName }: { m: ChatMessage; assistantName: string }) {
  const out = m.dir === 'out';
  const label = out
    ? m.state !== 'sent' && (STATE_LABEL[m.state] ?? m.state)
    : !isNoAnswerType(m.type) && (m.state === 'skipped' || m.state === 'failed') && STATE_LABEL[m.state];
  return (
    <li className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${bubbleTone(m)}`}>
        <p className="mb-1 text-xs font-medium text-gray-500">
          {writtenByAi(m) && <span className="mr-1.5 rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white" title="Written by the AI, not by a person">AI</span>}
          {whoWrote(m, assistantName)}
          {label && <span className="ml-2 rounded bg-white/70 px-1.5 py-0.5 font-semibold">{label}</span>}
        </p>
        <p className="whitespace-pre-wrap break-words">{dmBody(m)}</p>
        {m.note && <p className="mt-1 text-xs text-gray-600">{m.note}</p>}
        <p className="mt-1 text-right text-[11px] text-gray-400">{formatDateTimeIST(m.at)}</p>
      </div>
    </li>
  );
}

const Banner = ({ tone, icon, children }: { tone: string; icon: ReactNode; children: ReactNode }) => (
  <p role="status" className={`flex items-start gap-2 p-3 text-sm ${tone}`}>
    <span className="mt-0.5 shrink-0" aria-hidden>{icon}</span>
    <span>{children}</span>
  </p>
);

function OwnerLine({ chat, onMove, moving }: { chat: InstagramChat; onMove: (userId: string) => void; moving: boolean }) {
  const people = useQuery({
    queryKey: staffKeys.instagramPeople(),
    queryFn: () => apiClient.get<{ people: ChatPerson[] }>(`${BASE}/people`),
    enabled: chat.canMove,
    staleTime: 5 * 60_000,
  });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-700">
      <span>Owner: <strong>{chat.owner?.name || 'nobody yet'}</strong></span>
      {chat.canMove && !!people.data?.people.length && (
        <select value="" disabled={moving} aria-label="Move this chat to" onChange={(e) => { if (e.target.value) onMove(e.target.value); }}
          className="rounded-lg border border-gray-300 px-2 py-1 text-sm">
          <option value="">Move to…</option>
          {people.data.people.filter((p) => p.userId !== chat.owner?.id).map((p) => (
            <option key={p.userId} value={p.userId}>{p.name}{p.head ? ' (head)' : ''}</option>
          ))}
        </select>
      )}
    </div>
  );
}

/** Free text within 24 hours of the customer's last message; after that, only the Instagram app. */
function ReplyBox({ chat, off, onChat }: { chat: InstagramChat; off: boolean; onChat: (chat: InstagramChat | null) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const key = useRef(newSendKey());
  const send = useMutation({
    mutationFn: () => apiClient.post<{ chat: InstagramChat | null }>(`${BASE}/${chat.id}/reply`, { text, clientKey: key.current }),
    onSuccess: (res) => {
      key.current = newSendKey();
      setText('');
      setError('');
      onChat(res.chat);
    },
    onError: (e: unknown) => {
      // The server answered, so this key is used up. A dropped connection keeps the key:
      // pressing Send again then cannot send the message twice.
      if ((e as { status?: number })?.status) key.current = newSendKey();
      // It may have gone out: clear the box so one more click cannot send it twice.
      if ((e as { rawData?: { checking?: boolean } })?.rawData?.checking) setText('');
      setError(errorMessage(e, 'Could not send. Check your connection and try again.'));
      onChat(null);
    },
  });
  const closed = (t: string) => <p className="border-t border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">{t}</p>;
  if (!chat.reply.allowed) return closed(`This chat is ${chat.owner?.name || 'someone else'}'s. Only they, the GTM head or the admin can reply. Ask the GTM head to move it to you.`);
  if (off) return closed('Instagram messages are switched off here. Reply in the Instagram app.');
  if (!chat.reply.windowOpen) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
        <p>More than 24 hours since this customer last wrote, so Instagram does not allow a reply from here. Reply in the Instagram app.</p>
        {chat.profileUrl && (
          <a href={chat.profileUrl} target="_blank" rel="noopener noreferrer" className={BTN}>
            Open @{chat.username} on Instagram <ExternalLink className="h-4 w-4" aria-hidden />
          </a>
        )}
      </div>
    );
  }
  const submit = () => { if (text.trim() && !send.isPending) send.mutate(); };
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit(); }} aria-label="Reply to the customer" className="space-y-2 border-t border-gray-200 bg-white p-3">
      <label htmlFor="ig-reply" className="sr-only">Your reply</label>
      <textarea
        id="ig-reply"
        value={text}
        rows={3}
        maxLength={2000}
        placeholder="Write a reply. Enter sends, Shift+Enter starts a new line."
        onChange={(e) => setText(e.target.value)}
        // isComposing / 229: the Enter that finishes a word on a Malayalam or Hindi keyboard.
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          e.preventDefault();
          submit();
        }}
        className="w-full rounded-lg border border-gray-300 p-2 text-sm text-gray-900"
      />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-gray-500">{chat.reply.windowClosesAt ? `You can reply here until ${formatDateTimeIST(chat.reply.windowClosesAt)}.` : ''}</span>
        <button type="submit" disabled={send.isPending || !text.trim()}
          className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">
          {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          Send on Instagram
        </button>
      </div>
    </form>
  );
}

/** One Instagram chat in the sales inbox: messages, AI drafts, take over, reply. */
export default function InstagramChatView({ id, onBack }: { id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const inAdmin = usePathname()?.startsWith('/admin') ?? false;
  const [error, setError] = useState('');
  const q = useQuery({
    queryKey: staffKeys.instagramChat(id),
    queryFn: () => apiClient.get<{ chat: InstagramChat }>(`${BASE}/${id}`),
    refetchInterval: LIVE_FALLBACK_POLL_MS, // changes arrive live (useLiveInstagram)
  });
  const summary = useQuery({
    queryKey: staffKeys.instagramSummary(),
    queryFn: () => apiClient.get<InstagramSummary>(`${BASE}/summary`),
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
  const show = (chat: InstagramChat | null) => {
    if (chat) queryClient.setQueryData(staffKeys.instagramChat(id), { chat });
    else void queryClient.invalidateQueries({ queryKey: staffKeys.instagramChat(id) });
    void queryClient.invalidateQueries({ queryKey: staffKeys.salesInbox() });
  };
  const act = useMutation({
    mutationFn: ({ action, body = {} }: { action: 'pause' | 'resume' | 'hide' | 'unhide' | 'owner'; body?: object }) =>
      apiClient.post<{ chat: InstagramChat }>(`${BASE}/${id}/${action}`, body),
    onSuccess: (res) => { setError(''); show(res.chat); },
    onError: (e: unknown) => setError(errorMessage(e, 'Could not change this chat. Please try again.')),
  });

  const chat = q.data?.chat;
  const name = summary.data?.assistantName || 'The AI';
  const off = summary.data?.mode === 'off';
  const line = modeLine(summary.data);

  const counting = !!chat?.ai?.replyAt && new Date(chat.ai.replyAt).getTime() > Date.now();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!counting) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting, chat?.ai?.replyAt]);
  // The countdown is only true when the AI really sends.
  const aiLine = summary.data?.mode === 'live' ? aiTimingLine(chat?.ai, name, nowMs, formatDateTimeIST) : null;

  // Open at the newest message, and follow new ones unless the person scrolled up.
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const lastId = chat?.messages[chat.messages.length - 1]?.id;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const back = (
    <button type="button" onClick={onBack} aria-label="Back to the list" className="-ml-1 rounded-lg p-1.5 text-gray-700 hover:bg-gray-100 lg:hidden">
      <ArrowLeft className="h-5 w-5" aria-hidden />
    </button>
  );
  if (q.isLoading) return <div className="p-6">{back}<p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading chat…</p></div>;
  if (!chat) return <div className="p-6">{back}<p role="alert" className="text-sm text-red-700">Could not load this chat.</p></div>;

  return (
    <section aria-label={`Instagram chat with ${chat.name}`} className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 p-4">
        <div className="flex min-w-0 items-start gap-2">
          {back}
          <div className="min-w-0">
            <h2 className="truncate font-semibold text-gray-900">{chat.name}</h2>
            {chat.profileUrl
              ? <a href={chat.profileUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-700 underline">@{chat.username} on Instagram <ExternalLink className="h-3.5 w-3.5" aria-hidden /></a>
              : <p className="text-sm text-gray-500">Instagram has not given us their username yet.</p>}
            {chat.lead && (
              <a href={inAdmin ? `/admin/leads/${encodeURIComponent(chat.lead.id)}` : `/team/leads?id=${encodeURIComponent(chat.lead.id)}`} className="mt-1 block text-sm text-gray-700 hover:underline">
                Lead: {chat.lead.name || 'no name'} · {chat.lead.status}
              </a>
            )}
            <OwnerLine chat={chat} moving={act.isPending} onMove={(userId) => act.mutate({ action: 'owner', body: { userId } })} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!off && chat.reply.allowed && (
            <button type="button" disabled={act.isPending} onClick={() => act.mutate({ action: chat.paused ? 'resume' : 'pause' })} className={BTN}>
              {chat.paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
              {chat.paused ? `Give back to ${name}` : "I'll handle this (pause AI)"}
            </button>
          )}
          {chat.canResolve && (
            <ResolveControl<{ chat: InstagramChat }> path={`${BASE}/${id}`} what="chat" resolved={chat.resolved} extra={{ lastInboundAt: chat.lastInboundAt ?? null }}
              onSaved={(res) => { setError(''); show(res.chat); }}
              onError={(e) => { setError(errorMessage(e, 'Could not save that. Please try again.')); show(null); }} />
          )}
          {chat.canHide && !chat.resolved && (
            <button type="button" disabled={act.isPending} onClick={() => act.mutate({ action: chat.hidden ? 'unhide' : 'hide' })} className={BTN}
              title="Nothing is deleted. A hidden chat comes back when the customer writes again.">
              <EyeOff className="h-4 w-4" aria-hidden /> {chat.hidden ? 'Show in the list again' : 'Hide chat'}
            </button>
          )}
        </div>
      </header>

      {(chat.resolved || !!chat.resolutionLog?.length) && (
        <div className="px-3 pb-3">
          {chat.resolved && <ResolvedNote resolved={chat.resolved} hint="It comes back when the customer writes again." />}
          <ResolutionLog log={chat.resolutionLog} resolved={!!chat.resolved} />
        </div>
      )}
      {line && <Banner tone="bg-amber-50 text-amber-900" icon={<Bot className="h-4 w-4" />}>{line}</Banner>}
      {chat.paused && !off && (
        <Banner tone="bg-amber-50 text-amber-900" icon={<AlertTriangle className="h-4 w-4" />}>
          The AI is quiet on this chat{chat.handoff ? `: ${chat.handoff.label}.` : '.'}{chat.handoff?.summary ? ` ${chat.handoff.summary.replace(/[.\s]*$/, '.')}` : ''}
          {' '}Reply below, and give the chat back when you are done.{aiLine ? ` ${aiLine}` : ''}
        </Banner>
      )}
      {!chat.paused && aiLine && <Banner tone="bg-blue-50 text-blue-900" icon={<Bot className="h-4 w-4" />}>{aiLine}</Banner>}
      {!chat.paused && chat.needsHuman && !line && (
        <Banner tone="bg-red-50 text-red-900" icon={<AlertTriangle className="h-4 w-4" />}>
          This customer needs a person{chat.handoff ? `: ${chat.handoff.label}. ${chat.handoff.summary}` : '.'}
        </Banner>
      )}
      {error && <p role="alert" className="bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {chat.away && (
        <ChatCatchUp path={`${BASE}/${id}`} aiName={name} away={chat.away} catchUp={chat.catchUp}
          onSaved={(catchUp) => queryClient.setQueryData<{ chat: InstagramChat }>(staffKeys.instagramChat(id), (old) => (old ? { chat: { ...old.chat, catchUp } } : old))} />
      )}

      <ol ref={listRef} onScroll={(e) => { stick.current = isNearBottom(e.currentTarget); }} className="flex-1 space-y-2 overflow-y-auto bg-gray-50 p-4">
        {chat.messages.map((m) => <Bubble key={m.id} m={m} assistantName={name} />)}
      </ol>
      <ReplyBox chat={chat} off={off} onChat={show} />
    </section>
  );
}
