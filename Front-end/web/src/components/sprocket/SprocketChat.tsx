'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Sentry from '@sentry/react';
import {
  BadgeIndianRupee, Clock, Flame, Loader2, Package, Phone, RefreshCw, Search, Send, Sparkles, Sun, ThumbsDown, ThumbsUp,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { viewerOf } from '@/lib/entityLinks';
import { sprocketKeys } from '@/hooks/queries/keys';
import { errorMessage } from '@/components/staff/sales/types';
import SprocketIcon from './SprocketIcon';
import SprocketText, { streamingText } from './SprocketText';
import {
  getBriefing, getConversation, getStatus, refreshBriefing, sendFeedback, streamChat,
  type SprocketBriefing, type SprocketConversation, type SprocketMessage, type SprocketMode, type SprocketUsage,
} from './sprocketApi';

/**
 * Sprocket, the staff assistant: the day's greeting card, quick-action chips
 * and a streamed chat. Read only — it looks things up; it never changes a
 * record. Every number it says comes from the server's tools.
 */

export const QUICK_ACTIONS = [
  { label: 'My day', prompt: 'What should I do first today?' },
  { label: 'Hot leads', prompt: 'Which of my leads are hottest right now, and why?' },
  { label: 'Late follow-ups', prompt: 'Show my late follow-ups and what to do about each.' },
  { label: 'Find a product', prompt: 'Help me find a product. What fits a 2022 Mahindra Thar?' },
  { label: 'Orders now', prompt: 'How many orders came in today, and how many are in the pipeline right now?' },
  { label: 'Payments', prompt: 'How much was paid this month? Show it by team in a table.' },
] as const;

const CHIP_ICONS: Record<string, LucideIcon> = {
  'My day': Sun, 'Hot leads': Flame, 'Late follow-ups': Clock, 'Find a product': Search, 'Orders now': Package, Payments: BadgeIndianRupee,
};

/**
 * Call mode: a GTM executive is on the phone and reads the answer out. One tap
 * for the questions customers ask most; each is one of the day's messages.
 */
export const CALL_ACTIONS = [
  { label: 'Delivery time', prompt: 'How long does delivery take, and what does it cost?' },
  { label: 'Cash on delivery', prompt: 'Is cash on delivery available?' },
  { label: 'Returns & refunds', prompt: 'What is the return and refund policy?' },
  { label: 'Warranty', prompt: 'What warranty do we give?' },
  { label: 'Fitting', prompt: 'Do you fit the accessories, and how does a customer book fitting?' },
  { label: 'Store & hours', prompt: 'Where is the store and what are the opening hours?' },
] as const;

/** Per-browser convenience only: the toggle remembers itself across reloads. */
export const ON_CALL_STORAGE_KEY = 'sprocket:onCall';
const readOnCall = () => {
  try { return window.localStorage.getItem(ON_CALL_STORAGE_KEY) === '1'; } catch { return false; }
};
const writeOnCall = (on: boolean) => {
  try { window.localStorage.setItem(ON_CALL_STORAGE_KEY, on ? '1' : '0'); } catch { /* private mode: not remembered */ }
};

type Turn = SprocketMessage & { pending?: boolean; activity?: string; failed?: boolean };

const DROPPED_MESSAGE = 'The connection dropped before Sprocket finished. Please try again.';
// The saved answer's time comes from the server clock; allow for drift.
const RECOVER_SKEW_MS = 60_000;

function BriefingCard({ viewer }: { viewer: ReturnType<typeof viewerOf> }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: sprocketKeys.briefing(), queryFn: getBriefing, staleTime: 10 * 60_000, retry: 0 });
  const refresh = useMutation({
    mutationFn: refreshBriefing,
    onSuccess: (data) => {
      qc.setQueryData<SprocketBriefing>(sprocketKeys.briefing(), data);
      qc.invalidateQueries({ queryKey: sprocketKeys.status() });
    },
  });
  const busy = q.isPending || refresh.isPending;
  const data = refresh.data ?? q.data;

  let body;
  if (busy) {
    body = <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Sprocket is looking at your day…</p>;
  } else if (q.isError && !data) {
    body = <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load your briefing.')}</p>;
  } else if (refresh.isError) {
    body = <p role="alert" className="text-sm text-red-700">{errorMessage(refresh.error, 'Could not refresh your briefing.')}</p>;
  } else if (data && 'text' in data) {
    body = <div className="text-sm leading-relaxed text-gray-800"><SprocketText text={data.text} refs={data.refs} viewer={viewer} /></div>;
  } else if (data && 'error' in data) {
    body = <p className="text-sm text-amber-800">{data.error}</p>;
  } else if (data && 'message' in data) {
    body = <p className="text-sm text-gray-600">{data.message}</p>;
  }

  const canRefresh = !busy && !!data && data.enabled;
  return (
    <section aria-label="Today's briefing" className="relative overflow-hidden rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50 via-white to-sky-50 p-4 shadow-sm sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-amber-200/40 blur-3xl" />
      <div className="relative mb-2.5 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-700"><Sun className="h-4 w-4" aria-hidden="true" /></span>
          Today with Sprocket
        </h2>
        {canRefresh && (
          <button
            type="button"
            onClick={() => refresh.mutate()}
            className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white/80 px-2.5 py-1 text-xs font-medium text-gray-600 shadow-sm hover:text-sky-700"
            title="Make a fresh briefing (uses one of today's messages)"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </button>
        )}
      </div>
      <div className="relative">{body}</div>
    </section>
  );
}

/** Sprocket's face beside its answers. */
function Avatar({ call = false }: { call?: boolean }) {
  return (
    <span aria-hidden="true" className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-md ${call ? 'bg-gradient-to-br from-emerald-500 to-teal-600 shadow-emerald-500/25' : 'bg-gradient-to-br from-sky-500 to-indigo-600 shadow-sky-500/25'}`}>
      <SprocketIcon className="h-4.5 w-4.5" />
    </span>
  );
}

/** Three bouncing dots and what Sprocket is doing. */
function Typing({ label }: { label: string }) {
  return (
    <p className="mt-1 flex items-center gap-2 text-xs text-gray-500">
      <span aria-hidden="true" className="flex gap-1">
        {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-500" style={{ animationDelay: `${d}ms` }} />)}
      </span>
      {label}…
    </p>
  );
}

export default function SprocketChat() {
  const { user } = useAuth();
  const viewer = viewerOf(user);
  const qc = useQueryClient();
  const status = useQuery({ queryKey: sprocketKeys.status(), queryFn: getStatus });
  const history = useQuery({ queryKey: sprocketKeys.conversation(), queryFn: getConversation, staleTime: Infinity });

  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [usage, setUsage] = useState<SprocketUsage | null>(null);
  const [onCall, setOnCall] = useState(false);
  const seeded = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  // Seed once from the saved conversation; after that the local list is the truth.
  useEffect(() => {
    if (seeded.current || !history.data) return;
    seeded.current = true;
    setConversationId(history.data.conversationId);
    setTurns(history.data.messages);
  }, [history.data]);

  // Keep the cached conversation in step with the screen. Leaving for a linked
  // page and coming back re-mounts this chat and seeds it from that cache, so
  // without this it would come back showing the conversation as it was first
  // loaded, without the answers given since. Finished turns only: a pending or
  // failed one was never saved on the server either.
  useEffect(() => {
    if (!seeded.current || sending) return;
    qc.setQueryData<SprocketConversation>(sprocketKeys.conversation(), {
      conversationId,
      messages: turns.filter((t) => !t.pending && !t.failed),
    });
  }, [qc, turns, conversationId, sending]);

  useEffect(() => () => abort.current?.abort(), []);
  // Read after mount: localStorage is not there during the server render.
  useEffect(() => { setOnCall(readOnCall()); }, []);

  const toggleCall = () => {
    const next = !onCall;
    setOnCall(next);
    writeOnCall(next);
    // On a call, typing starts at once.
    if (next) inputRef.current?.focus();
  };
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [turns]);

  const off = status.data && !status.data.enabled ? status.data.message : null;
  const shownUsage = usage ?? (status.data?.enabled ? status.data.usage : null);

  const patchLast = (fn: (t: Turn) => Turn) => setTurns((ts) => {
    const next = ts.slice();
    next[next.length - 1] = fn(next[next.length - 1]);
    return next;
  });

  /**
   * The stream broke before done/error. The server usually finished and saved the
   * answer anyway, so read it back from the saved conversation rather than show a
   * failure. Reports only counts and the error's name — never the question or answer.
   */
  async function recoverDropped(
    message: string,
    startedAt: number,
    info: { deltas: number; cause: 'closed' | 'threw'; error?: unknown },
  ) {
    Sentry.captureMessage('Sprocket chat stream dropped', {
      level: 'warning',
      tags: { feature: 'sprocket', cause: info.cause },
      extra: { deltas: info.deltas, ms: Date.now() - startedAt, error: info.error instanceof Error ? info.error.name : typeof info.error },
    });
    // The day's count moved on the server whatever happened here.
    qc.invalidateQueries({ queryKey: sprocketKeys.status() });
    try {
      const saved = await getConversation();
      const last = saved.messages[saved.messages.length - 1];
      const asked = saved.messages[saved.messages.length - 2];
      const fresh = last?.role === 'assistant' && asked?.role === 'user' && asked.text === message
        && (!last.at || new Date(last.at).getTime() >= startedAt - RECOVER_SKEW_MS);
      if (fresh) {
        setConversationId(saved.conversationId);
        patchLast((t) => ({ ...t, pending: false, failed: false, activity: undefined, id: last.id, refs: last.refs, text: last.text }));
        return;
      }
    } catch {
      /* fall through to the failure message */
    }
    patchLast((t) => ({ ...t, pending: false, failed: true, activity: undefined, text: t.text ? `${t.text}\n\n${DROPPED_MESSAGE}` : DROPPED_MESSAGE }));
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || sending) return;
    const mode: SprocketMode = onCall ? 'call' : 'chat';
    const callTag = mode === 'call' ? { mode: 'call' as const } : {};
    setInput('');
    setSending(true);
    setTurns((ts) => [...ts, { role: 'user', text: message, ...callTag }, { role: 'assistant', text: '', pending: true, activity: 'Thinking', ...callTag }]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const startedAt = Date.now();
    let ended = false; // a done or error event arrived
    let deltas = 0;
    try {
      await streamChat({ message, conversationId, ...(mode === 'call' ? { mode } : {}) }, (e) => {
        if (e.event === 'done' || e.event === 'error') ended = true;
        if (e.event === 'delta') deltas += 1;
        if (e.event === 'delta') patchLast((t) => ({ ...t, text: t.text + e.data.text, activity: undefined }));
        else if (e.event === 'tool') patchLast((t) => ({ ...t, activity: e.data.label }));
        else if (e.event === 'done') {
          setConversationId(e.data.conversationId);
          setUsage(e.data.usage);
          patchLast((t) => ({
            ...t, pending: false, activity: undefined, id: e.data.messageId, refs: e.data.refs,
            text: e.data.replaceText ?? t.text,
          }));
        } else if (e.event === 'error') {
          patchLast((t) => ({ ...t, pending: false, activity: undefined, failed: true, text: e.data.message }));
          if (e.data.off) qc.invalidateQueries({ queryKey: sprocketKeys.status() });
        }
      }, ctrl.signal);
      // A stream that closed without done/error: the connection dropped.
      if (!ended && !ctrl.signal.aborted) await recoverDropped(message, startedAt, { deltas, cause: 'closed' });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      if (ended) {
        // The answer already arrived; only reading the tail failed.
        patchLast((t) => (t.pending ? { ...t, pending: false, activity: undefined } : t));
      } else {
        // The browser lost the stream mid-answer (a network or proxy reset throws here).
        await recoverDropped(message, startedAt, { deltas, cause: 'threw', error: err });
      }
    } finally {
      setSending(false);
      abort.current = null;
    }
  }

  async function rate(index: number, value: 'up' | 'down') {
    const turn = turns[index];
    if (!turn?.id || !conversationId) return;
    const next = turn.feedback === value ? null : value;
    setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, feedback: next } : t)));
    try {
      await sendFeedback(conversationId, turn.id, next);
    } catch {
      setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, feedback: turn.feedback ?? null } : t)));
    }
  }

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(input); };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 pb-2">
      <header className="relative overflow-hidden rounded-2xl border border-sky-100 bg-gradient-to-br from-sky-50 via-white to-indigo-50 p-5 shadow-sm">
        <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-sky-300/30 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-16 left-10 h-40 w-40 rounded-full bg-indigo-300/20 blur-3xl" />
        <div className="relative flex items-center gap-4">
          <span className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-lg shadow-sky-500/30">
            <SprocketIcon className="h-7 w-7" aria-hidden="true" />
            {!off && status.data?.enabled && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald-500" aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-gray-900">
              Sprocket <Sparkles className="h-4 w-4 text-indigo-500" aria-hidden="true" />
            </h1>
            <p className="text-sm text-gray-600">Ask about your work: orders, payments, leads, tasks, products. It looks things up for you and never changes anything.</p>
          </div>
        </div>
      </header>

      {status.isPending ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : status.isError ? (
        <p role="alert" className="text-sm text-red-700">{errorMessage(status.error, 'Could not reach Sprocket.')}</p>
      ) : off ? (
        <p role="status" className="rounded-2xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-600 shadow-sm">{off}</p>
      ) : (
        <>
          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-sm transition-colors ${onCall ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50' : 'border-gray-200 bg-white'}`}>
            <div className="flex min-w-0 items-center gap-3">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${onCall ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
                <Phone className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className={`text-sm font-semibold ${onCall ? 'text-emerald-900' : 'text-gray-900'}`}>
                  {onCall ? 'Call mode is on' : 'On a customer call?'}
                </p>
                <p className="text-xs text-gray-500">
                  {onCall
                    ? 'Short answers to read out: one line, a few points and where it came from.'
                    : 'Turn this on for quick, read-out answers while you talk.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={onCall}
              onClick={toggleCall}
              className="group inline-flex shrink-0 items-center gap-2.5 rounded-full py-1 pl-3 pr-1 text-sm font-medium text-gray-700"
            >
              On a call
              <span className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${onCall ? 'bg-emerald-500' : 'bg-gray-300 group-hover:bg-gray-400'}`}>
                <span className={`absolute h-5 w-5 rounded-full bg-white shadow transition-transform ${onCall ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
              </span>
            </button>
          </div>

          {!onCall && <BriefingCard viewer={viewer} />}

          <div className="flex flex-wrap gap-2" aria-label={onCall ? 'Common customer questions' : 'Quick questions'}>
            {(onCall ? CALL_ACTIONS : QUICK_ACTIONS).map((a) => {
              const Icon = CHIP_ICONS[a.label];
              return (
                <button
                  key={a.label}
                  type="button"
                  disabled={sending}
                  onClick={() => void send(a.prompt)}
                  className={`inline-flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-sm font-medium shadow-sm transition hover:-translate-y-px hover:shadow disabled:opacity-50 ${onCall ? 'border-emerald-200 text-emerald-800 hover:bg-emerald-50' : 'border-gray-200 text-gray-700 hover:border-sky-300 hover:text-sky-800'}`}
                >
                  {Icon && <Icon className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />}
                  {a.label}
                </button>
              );
            })}
          </div>

          <section aria-label="Conversation" aria-live="polite" className="space-y-5 rounded-2xl border border-gray-200 bg-gradient-to-b from-white to-gray-50/80 p-4 shadow-sm sm:p-5">
            {turns.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-6 text-center">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-50 text-sky-600"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
                <p className="text-sm font-medium text-gray-800">What do you need to know?</p>
                <p className="max-w-md text-sm text-gray-500">Try “total paid last month”, “orders in the pipeline”, “status of order 12345”, “my late follow-ups” or “what fits a Creta 2023”.</p>
              </div>
            )}
            {turns.map((t, i) => (
              t.role === 'user' ? (
                <div key={t.id ?? `u${i}`} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-gradient-to-br from-sky-600 to-indigo-600 px-4 py-2.5 text-sm text-white shadow-md shadow-sky-600/20">
                    <p className="whitespace-pre-line">{t.text}</p>
                  </div>
                </div>
              ) : (
                <div key={t.id ?? `a${i}`} className="flex gap-2.5">
                  <Avatar call={t.mode === 'call'} />
                  <div className="min-w-0 max-w-[92%] flex-1">
                    <div className={`rounded-2xl rounded-tl-md border px-4 py-3 leading-relaxed shadow-sm ${t.mode === 'call' ? 'text-base' : 'text-sm'} ${t.failed ? 'border-amber-200 bg-amber-50 text-amber-900' : t.mode === 'call' ? 'border-emerald-100 bg-emerald-50/70 text-gray-900' : 'border-gray-100 bg-white text-gray-800'}`}>
                      {t.text && (
                        <SprocketText text={t.pending ? streamingText(t.text) : t.text} refs={t.pending ? [] : t.refs} viewer={viewer} />
                      )}
                      {t.pending && <Typing label={t.activity ?? 'Writing'} />}
                    </div>
                    {!t.pending && !t.failed && t.id && (
                      <div className="mt-1 flex gap-0.5 pl-1">
                        <button type="button" onClick={() => void rate(i, 'up')} aria-label="Helpful" aria-pressed={t.feedback === 'up'}
                          className={`rounded-md p-1 transition ${t.feedback === 'up' ? 'bg-emerald-50 text-emerald-600' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600'}`}>
                          <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => void rate(i, 'down')} aria-label="Not helpful" aria-pressed={t.feedback === 'down'}
                          className={`rounded-md p-1 transition ${t.feedback === 'down' ? 'bg-red-50 text-red-600' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600'}`}>
                          <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            ))}
            <div ref={endRef} />
          </section>

          <div className="sticky bottom-3 z-10">
            {/* The counter sits inside the card: below it, it printed over the page text scrolling behind. */}
            <div data-testid="sprocket-composer" className={`rounded-2xl border bg-white/95 p-2 shadow-lg backdrop-blur transition focus-within:ring-2 ${onCall ? 'border-emerald-200 focus-within:ring-emerald-200' : 'border-gray-200 focus-within:border-sky-300 focus-within:ring-sky-100'}`}>
              <form onSubmit={onSubmit} className="flex items-end gap-2">
                <label htmlFor="sprocket-input" className="sr-only">Ask Sprocket</label>
                <textarea
                  id="sprocket-input"
                  ref={inputRef}
                  rows={onCall ? 1 : 2}
                  maxLength={2000}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); } }}
                  placeholder={onCall ? 'What did the customer ask? e.g. creta 2023 roof rail stock' : 'Ask Sprocket… e.g. total paid last month'}
                  className="flex-1 resize-none border-0 bg-transparent px-2 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  aria-label="Send"
                  className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-md transition hover:brightness-110 disabled:opacity-40 disabled:shadow-none ${onCall ? 'bg-gradient-to-br from-emerald-500 to-teal-600' : 'bg-gradient-to-br from-sky-500 to-indigo-600'}`}
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                </button>
              </form>
              <div className="mt-1 flex items-center justify-between px-2 text-[11px] text-gray-400">
                <span className="hidden sm:inline">Enter to send · Shift + Enter for a new line</span>
                {shownUsage && <p>{shownUsage.remaining} of {shownUsage.cap} messages left today</p>}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
