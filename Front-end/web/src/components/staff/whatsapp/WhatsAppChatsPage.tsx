'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { noteCallTap } from '@/components/staff/salesActivity/salesActivity';
import { usePathname, useSearchParams } from 'next/navigation';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, ArrowLeft, Bot, EyeOff, Loader2, Maximize2, Minimize2, Pause, Play, Search, UserRound, X,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { errorMessage } from '@/components/staff/sales/types';
import { useAuth } from '@/context/AuthContext';
import ReplyBox from './ReplyBox';
import ResolveControl, { ResolutionLog, ResolvedNote } from '@/components/staff/leads/ResolveControl';
import { useLiveWhatsApp, LIVE_FALLBACK_POLL_MS } from './useLiveWhatsApp';
import MessageTranslate from './MessageTranslate';
import ChatCatchUp from './ChatCatchUp';
import {
  MODE_TEXT, FIRST_REPLY_MODE_TEXT, isNearBottom, messageBody, mediaHref, mediaKind, SALESMAN_MODE_TEXT, STATE_LABEL, isAiMessage, isNoAnswerType, previewText, senderLabel, leadHref, firstReplyLine, aiTimingLine,
  type ChatDetail, type ReplyStyle, type ChatPage, type ChatPerson, type ChatRow, type ChatSummary, type ChatMessage,
} from './chatTypes';

const pill = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium ${on ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;

/** The photo / voice note / video / file on a message, from our own API. */
/** A hand-over (refund, complaint…) is the reason only if nothing came in after it. */
function handedOver(c: ChatRow): boolean {
  if (!c.handoff?.at) return false;
  return !c.lastInboundAt || new Date(c.handoff.at).getTime() >= new Date(c.lastInboundAt).getTime();
}

function MessageMedia({ m, phone }: { m: ChatMessage; phone: string }) {
  const [broken, setBroken] = useState(false);
  const kind = mediaKind(m);
  if (!kind) return null;
  const href = mediaHref(phone, m.id);
  if (broken) {
    return <p className="mb-1 text-xs text-gray-600">This file could not be loaded here. Open the chat in Waplify to see it.</p>;
  }
  if (kind === 'image') {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="mb-1 block">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, per-user bytes: next/image would proxy and cache them */}
        <img src={href} alt={m.dir === 'in' ? 'Photo from the customer' : 'Photo you sent'} loading="lazy" onError={() => setBroken(true)} className="max-h-72 max-w-full rounded-md object-contain" />
      </a>
    );
  }
  if (kind === 'audio') return <audio controls preload="none" src={href} onError={() => setBroken(true)} className="mb-1 w-64 max-w-full" />;
  if (kind === 'video') return <video controls preload="none" src={href} onError={() => setBroken(true)} className="mb-1 max-h-72 max-w-full rounded-md" />;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="mb-1 inline-block text-sm font-medium text-emerald-700 underline">Open the file</a>;
}

function Bubble({ m, assistantName, phone }: { m: ChatMessage; assistantName: string; phone: string }) {
  const mine = m.dir === 'out';
  const notSent = mine && m.state !== 'sent';
  const tone = !mine
    ? 'bg-white border border-gray-200 text-gray-900'
    : m.state === 'sent'
      ? 'bg-emerald-50 border border-emerald-200 text-gray-900'
      : m.state === 'blocked' || m.state === 'failed'
        ? 'bg-red-50 border border-red-200 text-red-900'
        : 'bg-amber-50 border border-dashed border-amber-300 text-gray-900';
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${tone}`}>
        <p className="mb-1 text-xs font-medium text-gray-500">
          {isAiMessage(m) && <span className="mr-1.5 rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-bold text-white" title="Written by the AI, not by a person">AI</span>}
          {senderLabel(m, assistantName)}{m.template ? ' · template' : ''}
          {notSent && <span className="ml-2 rounded bg-white/70 px-1.5 py-0.5 font-semibold">{STATE_LABEL[m.state] ?? m.state}</span>}
          {!mine && !isNoAnswerType(m.type) && m.state !== 'answered' && m.state !== 'pending' && (
            <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 font-semibold">{STATE_LABEL[m.state] ?? m.state}</span>
          )}
        </p>
        <MessageMedia m={m} phone={phone} />
        <p className="whitespace-pre-wrap break-words">{messageBody(m)}</p>
        <MessageTranslate phone={phone} m={m} />
        {m.note && <p className="mt-1 text-xs text-gray-600">{m.note}</p>}
        <p className="mt-1 text-right text-[11px] text-gray-400">{formatDateTimeIST(m.at)}</p>
      </div>
    </li>
  );
}

/** Whose chat this is; the GTM head / admin can move it. */
function OwnerLine({ chat, onError }: { chat: ChatDetail; onError: (msg: string) => void }) {
  const queryClient = useQueryClient();
  const people = useQuery({
    queryKey: staffKeys.whatsappPeople(),
    queryFn: () => apiClient.get<{ people: ChatPerson[] }>('/staff/whatsapp-chats/people'),
    enabled: !!chat.canMove,
    staleTime: 5 * 60_000,
  });
  const move = useMutation({
    mutationFn: (userId: string) => apiClient.post<{ chat: ChatDetail }>(`/staff/whatsapp-chats/${encodeURIComponent(chat.phone)}/owner`, { userId }),
    onSuccess: (res) => {
      onError('');
      queryClient.setQueryData(staffKeys.whatsappChat(chat.phone), { chat: res.chat });
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChats() });
    },
    onError: (e: unknown) => onError(errorMessage(e, 'Could not move this chat.')),
  });
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-700">
      <span>Owner: <strong>{chat.owner?.name || 'nobody yet'}</strong></span>
      {chat.canMove && !!people.data?.people.length && (
        <>
          <label htmlFor="wa-owner" className="sr-only">Move this chat to</label>
          <select
            id="wa-owner"
            value=""
            disabled={move.isPending}
            onChange={(e) => { if (e.target.value) move.mutate(e.target.value); }}
            className="rounded-lg border border-gray-300 px-2 py-1 text-sm"
          >
            <option value="">Move to…</option>
            {people.data.people.filter((p) => p.userId !== chat.owner?.id).map((p) => (
              <option key={p.userId} value={p.userId}>{p.name}{p.head ? ' (head)' : ''}</option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

/** One open conversation: messages, owner, the reply box and its 24-hour rule. Also used by the sales inbox. */
export function ChatView({ phone, assistantName, style, aiOff, onBack }: { phone: string; assistantName: string; style: ReplyStyle; aiOff: boolean; onBack: () => void }) {
  const queryClient = useQueryClient();
  const inAdmin = usePathname()?.startsWith('/admin') ?? false;
  const [error, setError] = useState('');
  const path = `/staff/whatsapp-chats/${encodeURIComponent(phone)}`;
  const q = useQuery({
    queryKey: staffKeys.whatsappChat(phone),
    queryFn: () => apiClient.get<{ chat: ChatDetail }>(path),
    refetchInterval: LIVE_FALLBACK_POLL_MS, // new messages arrive live (useLiveWhatsApp)
  });
  const toggle = useMutation({
    mutationFn: (action: 'pause' | 'resume') => apiClient.post<{ chat: ChatDetail }>(`${path}/${action}`, {}),
    onSuccess: () => {
      setError('');
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChats() });
    },
    onError: (e: unknown) => setError(errorMessage(e, 'Could not change this chat. Please try again.')),
  });
  const [confirmHide, setConfirmHide] = useState(false);
  useEffect(() => { setConfirmHide(false); }, [phone]);
  const hide = useMutation({
    mutationFn: (action: 'hide' | 'unhide') => apiClient.post<{ chat: ChatDetail }>(`${path}/${action}`, {}),
    onSuccess: (res) => {
      setError('');
      setConfirmHide(false);
      queryClient.setQueryData(staffKeys.whatsappChat(phone), res);
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChatLists() });
      queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChatSummary() });
    },
    onError: (e: unknown) => setError(errorMessage(e, 'Could not hide this chat. Please try again.')),
  });
  const chat = q.data?.chat;
  const saved = (res: { chat: ChatDetail }) => {
    setError('');
    queryClient.setQueryData(staffKeys.whatsappChat(phone), { chat: res.chat });
    queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChatLists() });
    queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChatSummary() });
    queryClient.invalidateQueries({ queryKey: staffKeys.salesInbox() });
  };
  // first_reply (the default): Sprocket sends ONE welcome per new chat; there is no
  // assistant to "pause" afterwards, so the panel shows that welcome's status instead.
  const firstReplyStyle = style === 'first_reply';
  // AI off (owner 2026-12-17): no pause / resume button and no AI notes. Nothing
  // automatic writes to customers, so they would only confuse the team.
  const welcome = aiOff ? null : firstReplyLine(chat?.firstReply, assistantName, formatDateTimeIST);
  // A one-second tick only while a countdown is on screen.
  const counting = !!chat?.ai?.replyAt && new Date(chat.ai.replyAt).getTime() > Date.now();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!counting) return undefined;
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [counting, chat?.ai?.replyAt]);
  const aiLine = firstReplyStyle || aiOff ? null : aiTimingLine(chat?.ai, assistantName, nowMs, formatDateTimeIST);

  // Like WhatsApp: a chat opens at its newest message, and a new message scrolls into
  // view — unless the person scrolled up to read older ones.
  const listRef = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  const lastId = chat?.messages[chat.messages.length - 1]?.id;
  useEffect(() => { stickToBottom.current = true; }, [phone]);
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [phone, lastId]);

  const back = (
    <button type="button" onClick={onBack} className="mb-2 inline-flex items-center gap-1 text-sm text-gray-700 hover:underline lg:hidden">
      <ArrowLeft className="h-4 w-4" aria-hidden /> All chats
    </button>
  );
  if (q.isLoading) return <div className="p-6">{back}<p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading chat…</p></div>;
  if (!chat) return <div className="p-6">{back}<p role="alert" className="text-sm text-red-700">Could not load this chat.</p></div>;

  return (
    <section aria-label={`Chat with ${chat.name || chat.phone}`} className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 p-4">
        <div className="flex min-w-0 items-start gap-2">
          {/* Small screens show one pane at a time: back goes to the list. */}
          <button type="button" onClick={onBack} aria-label="Back to the chat list"
            className="-ml-1 rounded-lg p-1.5 text-gray-700 hover:bg-gray-100 lg:hidden">
            <ArrowLeft className="h-5 w-5" aria-hidden />
          </button>
          <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">{chat.name || 'Customer'}</h2>
          <a onClick={() => noteCallTap('whatsapp', chat.phone, () => queryClient.invalidateQueries({ queryKey: staffKeys.salesActivity() }))} href={`tel:${chat.phone}`} className="text-sm text-blue-700 underline">{chat.phone}</a>
          {chat.lead ? (
            <a href={leadHref(chat.lead, chat.phone, inAdmin)} className="mt-1 flex items-center gap-1.5 text-sm text-gray-700 hover:underline">
              <UserRound className="h-4 w-4 text-gray-500" aria-hidden />
              Lead: {chat.lead.name || 'no name'} · {chat.lead.status}
              {chat.lead.owner ? ` · ${chat.lead.owner.name}` : ' · nobody following up'}
            </a>
          ) : <p className="mt-1 text-sm text-gray-500">No sales lead for this number yet.</p>}
          <OwnerLine chat={chat} onError={setError} />
          </div>
        </div>
        {/* first_reply: the only thing to stop is a welcome not sent yet. */}
        {/* Only someone who may reply here (owner, GTM head, admin): the server refuses anyone else. */}
        {!aiOff && chat.reply?.allowed && (!firstReplyStyle || (chat.firstReply?.state === 'scheduled' && !chat.paused)) && (
          <button
            type="button"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(chat.paused ? 'resume' : 'pause')}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"
          >
            {chat.paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
            {firstReplyStyle
              ? `Don't send ${assistantName}'s welcome reply`
              : (chat.paused ? `Give back to ${assistantName}` : "I'll handle this (pause AI)")}
          </button>
        )}
        {chat.canResolve && (
          <ResolveControl<{ chat: ChatDetail }> path={path} what="chat" resolved={chat.resolved} extra={{ lastInboundAt: chat.lastInboundAt ?? null }}
            onSaved={saved}
            onError={(e) => {
              setError(errorMessage(e, 'Could not save that. Please try again.'));
              queryClient.invalidateQueries({ queryKey: staffKeys.whatsappChat(phone) });
            }} />
        )}
        {chat.canHide && !chat.hidden && !confirmHide && (
          <button
            type="button"
            onClick={() => setConfirmHide(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
          >
            <EyeOff className="h-4 w-4" aria-hidden /> Hide chat
          </button>
        )}
      </header>
      {confirmHide && !chat.hidden && (
        <div role="alertdialog" aria-label="Hide this chat?" className="flex flex-wrap items-center gap-3 bg-gray-50 p-3 text-sm text-gray-800">
          <span className="min-w-0 flex-1">Hide this chat from the list for everyone? Nothing is deleted, and it comes back by itself when the customer writes again.</span>
          <button type="button" disabled={hide.isPending} onClick={() => hide.mutate('hide')}
            className="rounded-lg bg-gray-900 px-3 py-1.5 font-medium text-white disabled:opacity-60">Hide</button>
          <button type="button" onClick={() => setConfirmHide(false)} className="rounded-lg border border-gray-300 bg-white px-3 py-1.5">Cancel</button>
        </div>
      )}
      {(chat.resolved || !!chat.resolutionLog?.length) && (
        <div className="px-3 pb-3">
          {chat.resolved && <ResolvedNote resolved={chat.resolved} hint="It comes back when the customer writes again." />}
          <ResolutionLog log={chat.resolutionLog} resolved={!!chat.resolved} />
        </div>
      )}
      {chat.hidden && !chat.resolved && (
        <p className="flex flex-wrap items-center gap-2 bg-gray-50 p-3 text-sm text-gray-800">
          <EyeOff className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            Hidden from the list{chat.hidden.byName ? ` by ${chat.hidden.byName}` : ''}, {formatDateTimeIST(chat.hidden.at)}. It comes back when the customer writes again.
          </span>
          {chat.canHide && (
            <button type="button" disabled={hide.isPending} onClick={() => hide.mutate('unhide')}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium disabled:opacity-60">Show in the list again</button>
          )}
        </p>
      )}

      {firstReplyStyle && welcome && (
        <p className="flex items-start gap-2 bg-blue-50 p-3 text-sm text-blue-900">
          <Bot className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{welcome}</span>
        </p>
      )}
      {aiLine && !chat.paused && (
        <p role="status" className="flex items-start gap-2 bg-blue-50 p-3 text-sm text-blue-900">
          <Bot className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{aiLine}</span>
        </p>
      )}
      {chat.paused && !firstReplyStyle && !aiOff && (
        <p className="flex items-start gap-2 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {assistantName} is paused on this chat{chat.handoff ? `: ${chat.handoff.label}.` : '.'}
            {chat.handoff?.summary ? ` ${chat.handoff.summary}` : ''} Reply below. Give the chat back when you are done.
            {aiLine ? ` ${aiLine}` : ''}
          </span>
        </p>
      )}
      {error && <p role="alert" className="bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {/* A paused chat already says why above. `away` is absent from an older server. */}
      {chat.away && (
        <ChatCatchUp path={path} aiName={assistantName} away={chat.away} catchUp={chat.catchUp} showAsk={!chat.paused}
          onSaved={(catchUp) => queryClient.setQueryData<{ chat: ChatDetail }>(staffKeys.whatsappChat(phone), (old) => (old ? { chat: { ...old.chat, catchUp } } : old))} />
      )}

      <ol
        ref={listRef}
        onScroll={(e) => { stickToBottom.current = isNearBottom(e.currentTarget); }}
        className="flex-1 space-y-2 overflow-y-auto bg-gray-50 p-4"
      >
        {chat.messages.map((m) => <Bubble key={m.id} m={m} assistantName={assistantName} phone={chat.phone} />)}
      </ol>
      <ReplyBox phone={chat.phone} chat={chat} />
    </section>
  );
}

/** Customer WhatsApp chats: what customers wrote, what the assistant sent or only drafted, and Pause / Resume. One screen for the team panel and the admin panel. */
export default function WhatsAppChatsPage() {
  useLiveWhatsApp();
  const [filter, setFilter] = useState<'all' | 'mine' | 'needs_human' | 'hidden' | 'resolved'>('all');
  const { user } = useAuth();
  // Same rule as the server (canHideChats): the admin and the GTM head.
  const canHide = user?.role === 'admin' || (user?.staff?.team === 'sales' && !!user?.staff?.isHead);
  // ?phone=… (from a lead's "Open chat") opens that chat straight away.
  const [open, setOpen] = useState<string | null>(useSearchParams()?.get('phone') || null);
  // Full screen: the list and the chat fill the window (Esc leaves it).
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false); };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  // The search box: typed text, sent to the server a moment after typing stops.
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const summary = useQuery({
    queryKey: staffKeys.whatsappChatSummary(),
    queryFn: () => apiClient.get<ChatSummary>('/staff/whatsapp-chats/summary'),
    refetchInterval: 60_000,
  });
  const q = useInfiniteQuery({
    queryKey: staffKeys.whatsappChatList(filter, search),
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({
        ...(filter !== 'all' ? { filter } : {}),
        ...(search ? { q: search } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      });
      return apiClient.get<ChatPage>(`/staff/whatsapp-chats?${qs}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
    refetchInterval: LIVE_FALLBACK_POLL_MS, // new messages arrive live (useLiveWhatsApp)
  });
  const rows: ChatRow[] = q.data?.pages.flatMap((p) => p.chats) ?? [];
  const name = summary.data?.assistantName || 'The assistant';
  const mode = summary.data?.mode;
  const style: ReplyStyle = summary.data?.style ?? 'every_message';
  const modeText = style === 'first_reply' ? FIRST_REPLY_MODE_TEXT : style === 'salesman' ? SALESMAN_MODE_TEXT : MODE_TEXT;
  const quietMin = String(summary.data?.humanActiveMinutes ?? 30);
  const waiting = summary.data?.needsHuman ?? 0;

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900">WhatsApp chats</h1>
      <p className="mb-4 text-sm text-gray-500">
        Customers&apos; WhatsApp chats. Read and reply here; use the Waplify app only for WhatsApp calls. {mode === 'off'
          ? <>The AI is off: the team answers every chat.</>
          : style === 'first_reply'
          ? <>Reply to a new chat yourself and {name} sends nothing.</>
          : style === 'salesman'
            ? <>When you reply, the AI salesman stays quiet on that chat for {quietMin} minutes.</>
            : <>When you reply, {name} (the assistant) stays quiet on that chat.</>}
      </p>

      {mode && (
        <p className={`mb-4 rounded-lg p-3 text-sm ${mode === 'live' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
          {modeText[mode]?.replace('{name}', name).replace('{min}', quietMin)
            .replace('{wait}', String(summary.data?.salesWaitMinutes ?? 3))
            .replace('{grace}', String(summary.data?.humanGraceMinutes ?? 10))
            .replace('{hours}', String(summary.data?.pauseResumeHours ?? 2)) ?? mode}
        </p>
      )}

      {q.isError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{errorMessage(q.error, 'Could not load the chats.')}</p>}

      <div
        role={expanded ? 'dialog' : undefined}
        aria-modal={expanded || undefined}
        aria-label={expanded ? 'WhatsApp chats, full screen' : undefined}
        className={expanded
          ? 'fixed inset-0 z-50 flex flex-col bg-white'
          : 'flex h-[calc(100dvh-12rem)] min-h-[32rem] flex-col overflow-hidden rounded-lg border border-gray-200 bg-white'}
      >
        <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-3 py-2">
          <div role="tablist" aria-label="Which chats" className="flex min-w-0 gap-2 overflow-x-auto">
            <button type="button" role="tab" aria-selected={filter === 'all'} onClick={() => setFilter('all')} className={pill(filter === 'all')}>All chats</button>
            <button type="button" role="tab" aria-selected={filter === 'mine'} onClick={() => setFilter('mine')} className={pill(filter === 'mine')}>My chats</button>
            <button type="button" role="tab" aria-selected={filter === 'needs_human'} onClick={() => setFilter('needs_human')} className={pill(filter === 'needs_human')}>
              Waiting for a reply{waiting > 0 ? ` (${waiting})` : ''}
            </button>
            <button type="button" role="tab" aria-selected={filter === 'resolved'} onClick={() => setFilter('resolved')} className={pill(filter === 'resolved')}>Resolved</button>
            {canHide && (
              <button type="button" role="tab" aria-selected={filter === 'hidden'} onClick={() => setFilter('hidden')} className={pill(filter === 'hidden')}>Hidden</button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-pressed={expanded}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50"
            title={expanded ? 'Exit full screen (Esc)' : 'Full screen'}
          >
            {expanded ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            <span className="hidden sm:inline">{expanded ? 'Exit full screen' : 'Full screen'}</span>
            <span className="sr-only sm:hidden">{expanded ? 'Exit full screen' : 'Full screen'}</span>
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          {/* Chat list. Small screens: only when no chat is open. */}
          <div className={`${open ? 'hidden lg:block' : 'block'} w-full shrink-0 overflow-y-auto border-gray-200 p-3 lg:w-[22rem] lg:border-r`}>
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden />
              <input
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search name or number"
                aria-label="Search chats by customer name or phone number"
                maxLength={50}
                className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-8 pr-8 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-900 focus:outline-none"
              />
              {searchText && (
                <button type="button" onClick={() => { setSearchText(''); setSearch(''); }} aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-500 hover:bg-gray-100">
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
            {q.isLoading && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>}
            {!q.isLoading && !q.isError && rows.length === 0 && (
              <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
                {search ? `No chat matches "${search}".` : filter === 'hidden' ? 'No hidden chats.' : filter === 'resolved' ? 'No resolved chats.' : filter === 'needs_human' ? 'No customer is waiting for a reply.' : filter === 'mine' ? 'No chats are yours yet.' : 'No customer chats yet.'}
              </p>
            )}
            <ul className="space-y-2">
              {rows.map((c) => (
                <li key={c.phone}>
                  <button
                    type="button"
                    onClick={() => setOpen(c.phone)}
                    aria-current={open === c.phone}
                    className={`w-full rounded-lg border p-3 text-left hover:bg-gray-50 ${open === c.phone ? 'border-gray-900 bg-gray-50' : 'border-gray-200 bg-white'}`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-gray-900">{c.name || c.phone}</span>
                      <span className="shrink-0 text-xs text-gray-400">{formatDateTimeIST(c.lastMessageAt)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-gray-600">{previewText(c)}</span>
                    <span className="mt-0.5 block truncate text-xs text-gray-500">{c.owner ? `Owner: ${c.owner.name}` : 'No owner yet'}</span>
                    {c.needsHuman && (
                      <span className="mt-1 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                        {handedOver(c) ? `Needs a person: ${c.handoff!.label}` : 'Waiting for a reply'}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {q.hasNextPage && (
              <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
                className="mt-3 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">
                {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
              </button>
            )}
          </div>

          {/* The open conversation. Small screens: only when a chat is open. */}
          <div className={`${open ? 'flex' : 'hidden lg:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
            {open
              ? <ChatView key={open} phone={open} assistantName={name} style={style} aiOff={mode === 'off'} onBack={() => setOpen(null)} />
              : <p className="p-6 text-sm text-gray-500">Pick a chat to read it.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
