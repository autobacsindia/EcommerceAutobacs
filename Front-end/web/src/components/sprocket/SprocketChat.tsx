'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Sentry from '@sentry/nextjs';
import { Loader2, Phone, RefreshCw, Send, ThumbsDown, ThumbsUp } from 'lucide-react';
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
] as const;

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
    <section aria-label="Today's briefing" className="rounded-xl border border-sky-100 bg-gradient-to-br from-sky-50 to-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-sky-900">
          <SprocketIcon className="h-4 w-4" aria-hidden="true" /> Today with Sprocket
        </h2>
        {canRefresh && (
          <button
            type="button"
            onClick={() => refresh.mutate()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-sky-700 hover:bg-sky-100"
            title="Make a fresh briefing (uses one of today's messages)"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </button>
        )}
      </div>
      {body}
    </section>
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
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <header className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sky-100 text-sky-700">
          <SprocketIcon className="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Sprocket</h1>
          <p className="text-sm text-gray-500">Your work assistant. It looks things up for you — it never changes anything.</p>
        </div>
      </header>

      {status.isPending ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : status.isError ? (
        <p role="alert" className="text-sm text-red-700">{errorMessage(status.error, 'Could not reach Sprocket.')}</p>
      ) : off ? (
        <p role="status" className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-600">{off}</p>
      ) : (
        <>
          <div className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${onCall ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200 bg-white'}`}>
            <div className="min-w-0">
              <p className={`text-sm font-medium ${onCall ? 'text-emerald-900' : 'text-gray-800'}`}>
                {onCall ? 'Call mode is on' : 'On a customer call?'}
              </p>
              <p className="text-xs text-gray-500">
                {onCall
                  ? 'Short answers to read out: one line, a few points and where it came from.'
                  : 'Turn this on for quick, read-out answers while you talk.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={onCall}
              onClick={toggleCall}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium ${onCall ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}
            >
              <Phone className="h-4 w-4" aria-hidden="true" /> On a call
            </button>
          </div>

          {!onCall && <BriefingCard viewer={viewer} />}

          <div className="flex flex-wrap gap-2" aria-label={onCall ? 'Common customer questions' : 'Quick questions'}>
            {(onCall ? CALL_ACTIONS : QUICK_ACTIONS).map((a) => (
              <button
                key={a.label}
                type="button"
                disabled={sending}
                onClick={() => void send(a.prompt)}
                className={`rounded-full border bg-white px-3 py-1 text-sm disabled:opacity-50 ${onCall ? 'border-emerald-200 text-emerald-800 hover:bg-emerald-50' : 'border-sky-200 text-sky-800 hover:bg-sky-50'}`}
              >
                {a.label}
              </button>
            ))}
          </div>

          <section aria-label="Conversation" aria-live="polite" className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
            {turns.length === 0 && (
              <p className="text-sm text-gray-500">Ask about your tasks, follow-ups, leads, an order number, or what fits a car.</p>
            )}
            {turns.map((t, i) => (
              t.role === 'user' ? (
                <div key={t.id ?? `u${i}`} className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-sky-600 px-3 py-2 text-sm text-white">
                  <p className="whitespace-pre-line">{t.text}</p>
                </div>
              ) : (
                <div key={t.id ?? `a${i}`} className="max-w-[90%]">
                  <div className={`rounded-2xl rounded-bl-sm px-3 py-2 leading-relaxed ${t.mode === 'call' ? 'text-base' : 'text-sm'} ${t.failed ? 'bg-amber-50 text-amber-900' : t.mode === 'call' ? 'border border-emerald-100 bg-emerald-50/60 text-gray-900' : 'bg-gray-50 text-gray-800'}`}>
                    {t.text && (
                      <SprocketText text={t.pending ? streamingText(t.text) : t.text} refs={t.pending ? [] : t.refs} viewer={viewer} />
                    )}
                    {t.pending && (
                      <p className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> {t.activity ?? 'Writing'}…
                      </p>
                    )}
                  </div>
                  {!t.pending && !t.failed && t.id && (
                    <div className="mt-1 flex gap-1 pl-1">
                      <button type="button" onClick={() => void rate(i, 'up')} aria-label="Helpful" aria-pressed={t.feedback === 'up'}
                        className={`rounded p-1 ${t.feedback === 'up' ? 'text-emerald-600' : 'text-gray-400 hover:text-gray-600'}`}>
                        <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button type="button" onClick={() => void rate(i, 'down')} aria-label="Not helpful" aria-pressed={t.feedback === 'down'}
                        className={`rounded p-1 ${t.feedback === 'down' ? 'text-red-600' : 'text-gray-400 hover:text-gray-600'}`}>
                        <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              )
            ))}
            <div ref={endRef} />
          </section>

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
              placeholder={onCall ? 'What did the customer ask? e.g. creta 2023 roof rail stock' : 'Ask Sprocket… e.g. status of order 12345'}
              className="flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send"
              className="inline-flex h-10 items-center gap-1 rounded-lg bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
            </button>
          </form>
          {shownUsage && (
            <p className="text-right text-xs text-gray-400">{shownUsage.remaining} of {shownUsage.cap} messages left today</p>
          )}
        </>
      )}
    </div>
  );
}
