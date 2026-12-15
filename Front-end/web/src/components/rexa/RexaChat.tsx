'use client';

/**
 * Rexa — the AI shopping assistant on the storefront (launcher + glass panel).
 *
 * Loaded only when the server says Rexa is on (see AssistantSlot), as its own
 * chunk, after the page is idle: nothing here is in the first paint, so it cannot
 * move LCP or CLS. Everything floating is `position: fixed`.
 *
 * Money is never the model's: prices appear only on product cards, which the
 * server builds from the catalogue read (`cards` event). The text is streamed,
 * and the server holds back any rupee amount no lookup returned.
 *
 * Phones: no launcher of its own — ContactFab's Chat button (WhatsApp / Call /
 * Chat, owner rule) shows Rexa's face and opens this as a full-screen sheet.
 * Desktop: Rexa's face at bottom-right, panel above the contact column.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowRight, ArrowUp, X, Sparkles, MessageCircle, LogIn, Package, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { isHelpBotSuppressed, OPEN_HELP_BOT_EVENT } from '@/components/help/helpBotVisibility';
import { whatsappLink } from '@/lib/contactInfo';
import { formatRupees } from '@/lib/formatRupees';
import { capture } from '@/lib/analytics';
import { trackContact } from '@/lib/contactTracking';
import RexaText from './RexaText';
import { MOOD_LABEL, REXA_FULL_IMAGE, moodImage, type RexaLook, type RexaMood } from './rexaMoods';
import { REXA, moodForDraft, wordsFor } from './rexaCharacter';
import RexaDancer from './RexaDancer';
import RexaIntro, { shouldPlayIntro } from './RexaIntro';
import { useRexaLook } from './useRexaLook';
import { isSoundOn, playRexaHello, setSoundOn, stopRexaVoice } from './rexaSound';
import {
  getRexaStatus, safeMore, streamRexa, type HistoryTurn, type RexaMore, type RexaCard, type RexaEvent, type RexaOrderLink, type RexaStatus,
} from './rexaApi';

export type Turn = {
  id: number;
  from: 'you' | 'rexa';
  text: string;
  mood?: RexaMood;
  cards?: RexaCard[];
  more?: RexaMore | null;
  orders?: RexaOrderLink[];
  team?: boolean;
  signIn?: boolean;
  pending?: boolean;
  error?: boolean;
};

export const STARTERS = REXA.starters;

/** Her face after a good answer: never the same vibe every time. */
const CHEER: RexaMood[] = ['happy', 'sass', 'laugh', 'cool', 'greeting'];
export function moodAfterReply({ sorry, cards, id }: { sorry: boolean; cards: number; id: number }): RexaMood {
  if (sorry) return 'sorry';
  if (cards > 0) return 'wow';
  return CHEER[Math.abs(id) % CHEER.length];
}
export const RIDES = REXA.rides;

export const CHAT_STORAGE_KEY = 'rexa:chat';
const MAX_KEPT_TURNS = 30;
const MAX_CHARS = 500;
/** Earlier messages sent back with a question (the server keeps at most 12). */
const HISTORY_SENT = 8;

const STOCK_LABEL: Record<string, { text: string; tone: string }> = {
  in: { text: 'In stock', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  low: { text: 'Few left', tone: 'bg-amber-50 text-amber-700 ring-amber-200' },
  backorder: { text: 'Backorder', tone: 'bg-sky-50 text-sky-700 ring-sky-200' },
  out: { text: 'Out of stock', tone: 'bg-neutral-100 text-neutral-500 ring-neutral-200' },
};

function loadTurns(): Turn[] {
  try {
    const raw = window.sessionStorage.getItem(CHAT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Turn[]) : [];
    return Array.isArray(parsed) ? parsed.filter((t) => !t.pending).slice(-MAX_KEPT_TURNS) : [];
  } catch {
    return [];
  }
}

/** The browser's copy of the chat, as plain text for the next question. */
export function historyFrom(turns: Turn[]): HistoryTurn[] {
  return turns
    .filter((t) => !t.pending && !t.error && t.text.trim())
    .slice(-HISTORY_SENT)
    .map((t) => ({ role: t.from === 'you' ? 'user' : 'assistant', text: t.text.slice(0, 800) }));
}

/** Her face. `pop`: a quick 3D head-turn each time the mood changes. */
function Face({ mood, size, look, pop = false, className = '' }: { mood: RexaMood; size: number; look: RexaLook; pop?: boolean; className?: string }) {
  return (
    <Image
      key={pop ? mood : undefined}
      src={moodImage(mood, look)}
      alt={MOOD_LABEL[mood]}
      width={size}
      height={size}
      sizes={`${size}px`}
      className={`rounded-full object-cover ${pop ? 'motion-safe:animate-[rexa-pop_420ms_cubic-bezier(0.2,0.8,0.2,1)]' : ''} ${className}`}
    />
  );
}

function ProductCard({ card, onOpen }: { card: RexaCard; onOpen: () => void }) {
  const stock = card.stock ? STOCK_LABEL[card.stock] : null;
  return (
    <Link
      href={card.href}
      onClick={onOpen}
      data-testid="rexa-card"
      className="group flex w-40 shrink-0 snap-start flex-col overflow-hidden rounded-2xl bg-white ring-1 ring-black/5 shadow-[0_6px_20px_-8px_rgba(0,0,0,0.25)] transition motion-safe:hover:-translate-y-0.5 hover:shadow-[0_12px_28px_-10px_rgba(0,0,0,0.35)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8232a]"
    >
      <div className="relative aspect-square w-full bg-gradient-to-b from-neutral-50 to-neutral-100">
        {card.image ? (
          // Product photos come from several hosts (R2, Cloudinary, legacy); sized small and lazy.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.image} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain p-2 transition motion-safe:group-hover:scale-105" />
        ) : (
          <div className="flex h-full items-center justify-center text-neutral-300"><Package className="h-8 w-8" aria-hidden="true" /></div>
        )}
        {card.mrp ? (
          <span className="absolute left-2 top-2 rounded-full bg-[#d8232a] px-2 py-0.5 text-[10px] font-bold text-[#fff]">
            {Math.round(((card.mrp - card.price) / card.mrp) * 100)}% off
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        {card.brand && <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">{card.brand}</span>}
        <span className="line-clamp-2 text-[13px] font-medium leading-snug text-ink">{card.name}</span>
        <span className="mt-auto flex items-baseline gap-1.5 pt-1">
          <span className="text-[15px] font-bold text-ink">{formatRupees(card.price, { exact: true })}</span>
          {card.mrp ? <span className="text-[11px] text-neutral-400 line-through">{formatRupees(card.mrp, { exact: true })}</span> : null}
        </span>
        {stock && <span className={`w-fit rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${stock.tone}`}>{stock.text}</span>}
      </div>
    </Link>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Rexa is typing">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1.5 w-1.5 rounded-full bg-[#d8232a]/70 motion-safe:animate-bounce"
          style={{ animationDelay: `${i * 140}ms` }}
        />
      ))}
    </span>
  );
}

export default function RexaChat({ initialStatus }: { initialStatus?: RexaStatus | null }) {
  const pathname = usePathname();
  const look = useRexaLook();
  const words = wordsFor(look);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [mood, setMood] = useState<RexaMood>('greeting');
  const [phase, setPhase] = useState<'online' | 'thinking' | 'looking'>('online');
  const [status, setStatus] = useState<RexaStatus | null>(initialStatus ?? null);
  const [hovered, setHovered] = useState(false);
  const [soundOn, setSoundOnState] = useState(true);
  const nextId = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const moodTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Restore this tab's chat (sessionStorage) once, after mount: no hydration mismatch.
  useEffect(() => {
    const saved = loadTurns();
    if (saved.length) {
      setTurns(saved);
      nextId.current = Math.max(...saved.map((t) => t.id)) + 1;
      setMood('idle');
    }
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(turns.filter((t) => !t.pending).slice(-MAX_KEPT_TURNS)));
    } catch { /* storage full or private mode: the chat just is not kept */ }
  }, [turns]);

  useEffect(() => { setSoundOnState(isSoundOn()); }, []);

  // Her entrance: she says hi in her own voice when the chat opens (from a tap, so
  // browsers allow it), and stops talking when it closes.
  useEffect(() => {
    if (open) playRexaHello();
    else stopRexaVoice();
  }, [open]);

  // Christmas intro: Santa Rexa waves hello the first time the chat opens in this tab.
  const [intro, setIntro] = useState(false);
  const endIntro = useCallback(() => setIntro(false), []);
  useEffect(() => {
    if (open && look === 'christmas' && shouldPlayIntro()) setIntro(true);
    else if (!open) setIntro(false);
  }, [open, look]);

  // Who is asking (signed in?) — refreshed on open, so signing in shows "Hi Anu".
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    getRexaStatus(ctrl.signal).then(setStatus).catch(() => {});
    return () => ctrl.abort();
  }, [open]);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (moodTimer.current) clearTimeout(moodTimer.current);
  }, []);

  // The phone Contact stack's Chat button and the desktop "Need help?" open this.
  useEffect(() => {
    const openRexa = () => setOpen(true);
    window.addEventListener(OPEN_HELP_BOT_EVENT, openRexa);
    return () => window.removeEventListener(OPEN_HELP_BOT_EVENT, openRexa);
  }, []);

  // Escape closes; focus the field on open; phones: the page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    const small = window.matchMedia?.('(max-width: 639px)').matches;
    const prev = document.body.style.overflow;
    if (small) document.body.style.overflow = 'hidden';
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 150);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      clearTimeout(t);
    };
  }, [open]);

  useEffect(() => {
    const el = logRef.current;
    // Only a conversation scrolls to its end; the welcome screen starts at the top.
    if (open && el && turns.length > 0) el.scrollTop = el.scrollHeight;
  }, [turns, open]);

  const settleMood = useCallback((m: RexaMood) => {
    setMood(m);
    if (moodTimer.current) clearTimeout(moodTimer.current);
    moodTimer.current = setTimeout(() => setMood('idle'), 7000);
  }, []);

  const update = useCallback((id: number, fn: (t: Turn) => Turn) => {
    setTurns((all) => all.map((t) => (t.id === id ? fn(t) : t)));
  }, []);

  const ask = useCallback(async (question: string) => {
    const q = question.trim().slice(0, MAX_CHARS);
    if (!q || busy) return;
    const history = historyFrom(turns);
    const youId = nextId.current++;
    const botId = nextId.current++;
    setTurns((all) => [...all, { id: youId, from: 'you', text: q }, { id: botId, from: 'rexa', text: '', pending: true, mood: 'thinking' }]);
    setDraft('');
    setBusy(true);
    setMood('thinking');
    setPhase('thinking');
    capture('rexa_question', { length: q.length });

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let finalMood: RexaMood = 'happy';
    let cardCount = 0;
    const onEvent = (e: RexaEvent) => {
      switch (e.event) {
        case 'status':
          if (e.data.phase === 'looking') { setPhase('looking'); setMood('looking'); }
          break;
        case 'delta':
          update(botId, (t) => ({ ...t, text: t.text + e.data.text }));
          break;
        case 'replace':
          update(botId, (t) => ({ ...t, text: e.data.text }));
          break;
        case 'cards':
          cardCount = e.data.products?.length ?? 0;
          update(botId, (t) => ({ ...t, cards: e.data.products, more: safeMore(e.data.more) }));
          break;
        case 'orders':
          update(botId, (t) => ({ ...t, orders: e.data.orders }));
          break;
        case 'actions':
          update(botId, (t) => ({ ...t, team: t.team || e.data.team, signIn: t.signIn || e.data.signIn }));
          break;
        case 'done':
          finalMood = moodAfterReply({ sorry: e.data.mood === 'sorry', cards: cardCount, id: botId });
          break;
        case 'error':
          finalMood = 'oh';
          update(botId, (t) => ({ ...t, text: e.data.message, error: true }));
          break;
        default:
          break;
      }
    };
    try {
      await streamRexa({ message: q, history }, onEvent, ctrl.signal);
    } catch {
      if (!ctrl.signal.aborted) {
        finalMood = 'oh';
        update(botId, (t) => ({ ...t, text: t.text || 'Rexa could not answer just now. Please try again.', error: !t.text }));
      }
    } finally {
      update(botId, (t) => ({ ...t, pending: false, mood: finalMood, text: t.text.trim() }));
      setBusy(false);
      setPhase('online');
      settleMood(finalMood);
      abortRef.current = null;
    }
  }, [busy, turns, update, settleMood]);

  // Her face reacts to what the shopper is typing (not while she is answering).
  const onDraft = (value: string) => {
    setDraft(value);
    if (busy) return;
    if (moodTimer.current) clearTimeout(moodTimer.current);
    setMood(moodForDraft(value) ?? (turns.length ? 'idle' : 'greeting'));
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setSoundOnState(next);
    if (!next) stopRexaVoice();
    capture('rexa_sound', { on: next });
  };

  const restart = () => {
    abortRef.current?.abort();
    setTurns([]);
    setMood('greeting');
  };

  if (isHelpBotSuppressed(pathname)) return null;

  const signedIn = status?.signedIn === true;
  const firstName = status?.firstName;
  const typing = !busy && draft.trim().length > 0;
  const phaseText = phase === 'looking' ? 'Raiding the warehouse…' : phase === 'thinking' ? 'Cooking something spicy…' : typing ? 'Ooh, typing… I’m watching 👀' : words.tagline;
  const loginHref = `/login?redirect=${encodeURIComponent(pathname || '/')}`;
  const teamLink = whatsappLink('Hi Autobacs India! I was chatting with Rexa on the website and need help.');

  return (
    <>
      {/* Desktop launcher: Rexa's face. Phones use ContactFab's Chat button. */}
      <button
        type="button"
        onClick={() => { setOpen((o) => !o); capture('rexa_launcher', { open: !open }); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        aria-expanded={open}
        aria-controls="rexa-panel"
        aria-label={open ? 'Close Rexa chat' : 'Chat with Rexa, our shopping assistant'}
        data-testid="rexa-launcher"
        className="group fixed bottom-6 right-4 z-[60] hidden md:flex items-center gap-3 focus:outline-none"
      >
        <span
          className={`pointer-events-none rounded-full bg-[#0f1111]/90 px-4 py-2 text-sm font-semibold text-[#fff] shadow-xl backdrop-blur transition-all duration-300 motion-reduce:transition-none ${
            hovered && !open ? 'translate-x-0 opacity-100' : 'translate-x-2 opacity-0'
          }`}
        >
          Ask Rexa <span aria-hidden="true">✨</span>
        </span>
        <span className="relative flex h-16 w-16 items-center justify-center">
          <span aria-hidden="true" className="absolute inset-0 rounded-full bg-[conic-gradient(from_180deg,#d8232a,#ff7a59,#0f1111,#d8232a)] motion-safe:animate-[spin_6s_linear_infinite] opacity-90" />
          <span className="relative h-[58px] w-[58px] overflow-hidden rounded-full bg-white ring-2 ring-white shadow-xl shadow-black/30 transition motion-safe:group-hover:scale-105">
            {open
              ? <span className="flex h-full w-full items-center justify-center bg-[#0f1111] text-[#fff]"><X className="h-6 w-6" aria-hidden="true" /></span>
              : (
                <span className="block h-full w-full origin-bottom motion-safe:animate-[rexa-bob_2.4s_ease-in-out_infinite]">
                  <Face mood={hovered ? 'greeting' : 'cool'} size={58} look={look} pop />
                </span>
              )}
          </span>
          {!open && <span aria-hidden="true" className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-emerald-500 ring-2 ring-white" />}
        </span>
      </button>

      {open && (
        <div
          id="rexa-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Chat with Rexa"
          data-testid="rexa-panel"
          className="fixed inset-0 z-[70] flex flex-col overflow-hidden bg-white/80 backdrop-blur-2xl backdrop-saturate-150 sm:inset-auto sm:bottom-28 sm:right-4 sm:h-[min(42rem,calc(100dvh-9rem))] sm:w-[25rem] sm:rounded-[28px] sm:border sm:border-white/70 sm:shadow-[0_30px_80px_-20px_rgba(15,17,17,0.45)] motion-safe:animate-[rexa-in_280ms_cubic-bezier(0.2,0.8,0.2,1)]"
        >
          {/* Header */}
          <div className="relative flex items-center gap-3 bg-gradient-to-br from-[#0f1111] via-[#1b1c20] to-[#2a0d0f] px-4 pb-3.5 pt-[calc(14px_+_env(safe-area-inset-top))] text-[#fff] sm:pt-3.5">
            <span aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-[#d8232a]/30 blur-3xl" />
            <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-full ring-2 ring-white/80 shadow-lg" data-testid="rexa-mood" data-mood={mood}>
              <Face mood={mood} size={48} look={look} pop />
            </span>
            <div className="relative min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[15px] font-bold tracking-tight">
                Rexa <Sparkles className="h-3.5 w-3.5 text-[#ff7a59]" aria-hidden="true" />
                <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-widest text-[#fff]/70">AI</span>
              </p>
              <p className="flex items-center gap-1.5 truncate text-xs text-[#fff]/70" aria-live="polite">
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${phase === 'online' ? 'bg-emerald-400' : 'bg-amber-400 motion-safe:animate-pulse'}`} />
                {phaseText}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={soundOn}
              aria-label={soundOn ? 'Mute Rexa' : 'Unmute Rexa'}
              title={soundOn ? 'Sound on' : 'Sound off'}
              data-testid="rexa-sound"
              className="relative rounded-full p-2 text-[#fff]/70 transition hover:bg-white/10 hover:text-[#fff] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              {soundOn ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
            </button>
            {turns.length > 0 && (
              <button type="button" onClick={restart} aria-label="Start a new chat" title="New chat" className="relative rounded-full p-2 text-[#fff]/70 transition hover:bg-white/10 hover:text-[#fff] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close Rexa chat" className="relative rounded-full p-2 text-[#fff]/80 transition hover:bg-white/10 hover:text-[#fff] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Conversation */}
          <div ref={logRef} role="log" aria-live="polite" className="flex-1 overflow-y-auto overscroll-contain bg-[radial-gradient(120%_60%_at_100%_0%,rgba(216,35,42,0.07),transparent_60%),radial-gradient(100%_50%_at_0%_100%,rgba(15,17,17,0.05),transparent_60%)] px-4 py-4">
            {turns.length === 0 ? (
              <div className="flex flex-col items-center pt-1 text-center">
                <div className="relative">
                  <span aria-hidden="true" className="absolute -inset-6 rounded-full bg-[radial-gradient(closest-side,rgba(216,35,42,0.28),transparent)] blur-md" />
                  {look === 'christmas' ? (
                    <>
                      {/* Santa Rexa: dances and spins (turn-around sprite), with a little snow. */}
                      <span aria-hidden="true" className="pointer-events-none absolute -inset-x-8 -top-2 bottom-0 overflow-hidden">
                        {[8, 26, 48, 70, 88].map((left, i) => (
                          <span key={left} className="absolute top-0 text-[10px] text-sky-200 opacity-0 motion-safe:animate-[rexa-snow_3.4s_linear_infinite]" style={{ left: `${left}%`, animationDelay: `${i * 0.7}s` }}>❄</span>
                        ))}
                      </span>
                      {intro
                        ? <RexaIntro onDone={endIntro} className="h-[160px] w-[78px] [@media(min-height:860px)]:h-[196px] [@media(min-height:860px)]:w-[96px]" />
                        : <RexaDancer look="christmas" className="h-[160px] w-[78px] motion-safe:animate-[rexa-in_500ms_ease-out] [@media(min-height:860px)]:h-[196px] [@media(min-height:860px)]:w-[96px]" />}
                    </>
                  ) : (
                    <div className="relative h-[150px] w-[88px] origin-bottom overflow-hidden rounded-[22px] bg-[#c9c9ce] shadow-[0_18px_40px_-14px_rgba(15,17,17,0.55)] ring-4 ring-white motion-safe:animate-[rexa-groove_2.4s_ease-in-out_infinite] [@media(min-height:860px)]:h-[190px] [@media(min-height:860px)]:w-[111px]">
                      <Image src={REXA_FULL_IMAGE} alt="Rexa, the Autobacs shopping assistant" fill sizes="111px" className="object-cover" />
                    </div>
                  )}
                </div>
                <h2 className="mt-4 text-xl font-bold tracking-tight text-ink">
                  {words.greeting(firstName ?? undefined)}
                </h2>
                <p className="mt-1 max-w-[19rem] text-sm leading-relaxed text-neutral-600">
                  {words.intro(signedIn)}
                </p>
                <p className="mt-4 text-[10.5px] font-bold uppercase tracking-[0.18em] text-neutral-400">Pick your ride</p>
                <div className="mt-2 flex flex-wrap justify-center gap-1.5" data-testid="rexa-rides">
                  {RIDES.map((r) => (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => { capture('rexa_ride', { ride: r.label }); ask(r.ask); }}
                      className="rounded-full bg-[#0f1111] px-3 py-1.5 text-xs font-semibold text-[#fff] shadow-sm ring-1 ring-black/10 transition hover:bg-[#d8232a] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8232a] motion-safe:hover:-translate-y-0.5"
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="mt-3 flex w-full flex-col gap-2">
                  {words.starters.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => ask(s)}
                      className="group flex items-center justify-between rounded-2xl bg-white/90 px-4 py-2.5 text-left text-sm font-medium text-ink ring-1 ring-black/5 shadow-sm transition hover:ring-[#d8232a]/40 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8232a]"
                    >
                      {s}
                      <ArrowUp className="h-4 w-4 rotate-45 text-neutral-400 transition group-hover:text-[#d8232a]" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-4">
                {turns.map((t) => (
                  <li key={t.id} className={t.from === 'you' ? 'flex justify-end' : 'flex flex-col gap-2'}>
                    {t.from === 'you' ? (
                      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[#0f1111] px-4 py-2.5 text-sm text-[#fff] shadow-md">{t.text}</p>
                    ) : (
                      <>
                        <div className="flex items-end gap-2">
                          <span className="h-8 w-8 shrink-0 overflow-hidden rounded-full ring-2 ring-white shadow">
                            <Face mood={t.pending ? mood : (t.mood || 'idle')} size={32} look={look} />
                          </span>
                          <div
                            className={`max-w-[85%] rounded-[20px] rounded-bl-md px-4 py-2.5 text-sm leading-relaxed shadow-sm ring-1 ${
                              t.error ? 'bg-amber-50/90 text-amber-900 ring-amber-200' : 'bg-white/95 text-neutral-700 ring-black/5'
                            }`}
                          >
                            {t.text ? <RexaText text={t.text} /> : <TypingDots />}
                          </div>
                        </div>
                        {t.cards?.length ? (
                          <div className="-mx-4 flex snap-x scroll-pl-14 gap-3 overflow-x-auto px-4 pb-2 pl-14 [scrollbar-width:none]" aria-label="Products Rexa found">
                            {t.cards.map((c) => (
                              <ProductCard key={c.id} card={c} onOpen={() => capture('rexa_product_click', { productId: c.id })} />
                            ))}
                            {t.more && (
                              <Link
                                href={t.more.href}
                                onClick={() => { capture('rexa_see_all', { total: t.more?.total ?? null, where: 'tile' }); setOpen(false); }}
                                className="flex w-40 shrink-0 snap-start flex-col items-center justify-center gap-2 rounded-[20px] bg-gradient-to-br from-[#0f1111] to-[#2a0d0f] p-4 text-center text-[#fff] shadow-sm transition hover:shadow-lg"
                              >
                                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#d8232a]"><ArrowRight className="h-5 w-5" aria-hidden="true" /></span>
                                <span className="text-sm font-bold">See all results</span>
                                <span className="text-[11px] text-[#fff]/70">in the store</span>
                              </Link>
                            )}
                          </div>
                        ) : null}
                        {t.cards?.length && t.more ? (
                          <div className="flex items-center justify-between gap-2 pl-10 pr-1">
                            <span className="text-[11px] text-neutral-500">
                              {t.cards.length > 1 ? `${t.cards.length} picks here · swipe for more →` : 'Top pick here'}
                            </span>
                            <Link
                              href={t.more.href}
                              data-testid="rexa-see-all"
                              onClick={() => { capture('rexa_see_all', { total: t.more?.total ?? null, where: 'button' }); setOpen(false); }}
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#d8232a] px-3.5 py-1.5 text-xs font-bold text-[#fff] shadow-md shadow-[#d8232a]/25 transition hover:bg-[#b51d23]"
                            >
                              Show all results <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </Link>
                          </div>
                        ) : null}
                        {(t.orders?.length || t.team || t.signIn) ? (
                          <div className="flex flex-wrap gap-2 pl-10">
                            {t.orders?.map((o) => (
                              <Link key={o.href} href={o.href} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-black/10 transition hover:ring-[#d8232a]/50">
                                <Package className="h-3.5 w-3.5" aria-hidden="true" /> View order {o.ref}
                              </Link>
                            ))}
                            {t.signIn && !signedIn && (
                              <Link href={loginHref} className="inline-flex items-center gap-1.5 rounded-full bg-[#0f1111] px-3 py-1.5 text-xs font-semibold text-[#fff] transition hover:bg-black">
                                <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> Sign in
                              </Link>
                            )}
                            {t.team && (
                              <a
                                href={teamLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => trackContact('whatsapp', pathname)}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#25D366] px-3 py-1.5 text-xs font-semibold text-[#fff] transition hover:bg-[#1fb257]"
                              >
                                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> Talk to our team
                              </a>
                            )}
                          </div>
                        ) : null}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => { e.preventDefault(); ask(draft); }}
            className="border-t border-black/5 bg-white/70 px-3 pb-[calc(10px_+_env(safe-area-inset-bottom))] pt-2.5 backdrop-blur sm:pb-2.5"
          >
            <div className="flex items-end gap-2 rounded-[22px] bg-white px-3 py-1.5 ring-1 ring-black/10 shadow-sm focus-within:ring-2 focus-within:ring-[#d8232a]/50">
              <textarea
                ref={inputRef}
                value={draft}
                rows={1}
                maxLength={MAX_CHARS}
                onChange={(e) => onDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(draft); }
                }}
                placeholder={words.placeholder}
                aria-label="Ask Rexa a question"
                className="max-h-28 min-h-[36px] flex-1 resize-none bg-transparent py-2 text-[16px] text-ink placeholder:text-neutral-400 focus:outline-none sm:text-sm"
              />
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                aria-label="Send"
                className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#d8232a] to-[#a5141a] text-[#fff] shadow-md shadow-[#d8232a]/30 transition enabled:hover:scale-105 disabled:from-neutral-200 disabled:to-neutral-300 disabled:shadow-none motion-reduce:transition-none"
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 flex items-center justify-between gap-2 px-1 text-[10.5px] text-neutral-400">
              <span>Rexa is an AI and can make mistakes. Prices on cards are live.</span>
              <a href={teamLink} target="_blank" rel="noopener noreferrer" onClick={() => trackContact('whatsapp', pathname)} className="shrink-0 font-semibold text-[#128c4a] hover:underline">
                Talk to our team
              </a>
            </p>
          </form>
        </div>
      )}
    </>
  );
}
