'use client';

/**
 * The help bot — the floating button bottom-right and the panel it opens.
 *
 * It answers from the site's own FAQ and from live product data, never from a
 * language model. See `lib/help/intents.ts` for why: a bot that paraphrases a
 * shipping threshold or a return window is stating policy it might get wrong,
 * and on a shop that is a legal problem rather than a tone one. Every reply
 * here is either a literal FAQ sentence or a link to the page that owns the
 * answer, and product results come from the same API the search bar uses — so
 * a price in this panel is the price the server would charge.
 *
 * It does not need an account, it never collects personal details, and the one
 * thing it cannot answer it hands to a human on WhatsApp.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { MessageCircle, Send, X, Search, ExternalLink, ArrowRight } from 'lucide-react';
import { isHelpBotSuppressed, OPEN_HELP_BOT_EVENT } from './helpBotVisibility';
import apiClient from '@/lib/api';
import { capture } from '@/lib/analytics';
import { usePreOrderFaqs } from '@/lib/help/usePreOrderFaqs';
import { trackContact } from '@/lib/contactTracking';
import HelpfulVote from '@/components/faq/HelpfulVote';
import { ASIDE, useFloatingClearance, useStepAside } from '@/lib/floatingClearance';
import { whatsappLink } from '@/lib/contactInfo';
import { STARTERS, answerFor, type Action } from '@/lib/help/intents';

interface Suggestion {
  id: string;
  text: string;
  slug?: string;
  type?: string;
  imageUrl?: string;
}

interface Turn {
  id: number;
  from: 'you' | 'bot';
  text: string;
  actions?: Action[];
  followUps?: string[];
  products?: Suggestion[];
  searching?: boolean;
}

/** Where a chat bubble would be in the way or out of place. */
const GREETING =
  "Hi! I can help you find a part, check an order, or explain delivery and returns. What do you need?";

export default function HelpBot() {
  const pathname = usePathname();
  const launcher = useRef<HTMLButtonElement>(null);
  const onForm = useStepAside(launcher, pathname);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { buyBarHeight } = useFloatingClearance();
  const preOrderFaqs = usePreOrderFaqs();

  const push = useCallback((turn: Omit<Turn, 'id'>) => {
    const id = nextId.current++;
    setTurns((t) => [...t, { ...turn, id }]);
    return id;
  }, []);

  /** Answer a question: match an intent, then fill in live data if it asked. */
  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q) return;
      push({ from: 'you', text: q });
      setDraft('');
      capture('help_bot_question', { question: q });

      const answer = answerFor(q, preOrderFaqs);
      const id = push({
        from: 'bot',
        text: answer.text,
        actions: answer.actions,
        followUps: answer.followUps,
        searching: answer.search,
      });

      if (!answer.search) return;

      // Live catalogue, the same endpoint the search bar uses — so the bot can
      // never offer a product that is not really there.
      try {
        const data = await apiClient.get<{ suggestions?: Suggestion[] }>(
          `/products/suggestions?q=${encodeURIComponent(q)}&limit=5`,
        );
        const products = (data.suggestions ?? []).filter((s) => s.type === 'product' && s.slug);
        setTurns((t) =>
          t.map((turn) =>
            turn.id === id
              ? {
                  ...turn,
                  searching: false,
                  products,
                  text: products.length
                    ? turn.text
                    : `I couldn't find anything for “${q}”. Our team can look properly for you.`,
                  actions: products.length
                    ? [{ label: `See all results for “${q}”`, href: `/products/search?q=${encodeURIComponent(q)}` }]
                    : [{ label: 'Ask on WhatsApp', href: whatsappLink(`Hi, I'm looking for: ${q}`), external: true }],
                }
              : turn,
          ),
        );
      } catch {
        setTurns((t) =>
          t.map((turn) =>
            turn.id === id
              ? {
                  ...turn,
                  searching: false,
                  text: "I couldn't reach the catalogue just now. Our team can help straight away.",
                  actions: [{ label: 'Ask on WhatsApp', href: whatsappLink(`Hi, I'm looking for: ${q}`), external: true }],
                }
              : turn,
          ),
        );
      }
    },
    [push, preOrderFaqs],
  );

  // Greet once, the first time it is opened.
  useEffect(() => {
    if (open && turns.length === 0) push({ from: 'bot', text: GREETING });
  }, [open, turns.length, push]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, open]);

  // Escape closes, and focus goes to the field on open — basic panel manners.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => inputRef.current?.focus(), 120);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(t);
    };
  }, [open]);

  // Lets another control open the bot from outside this component.
  useEffect(() => {
    const openBot = () => setOpen(true);
    window.addEventListener(OPEN_HELP_BOT_EVENT, openBot);
    return () => window.removeEventListener(OPEN_HELP_BOT_EVENT, openBot);
  }, []);

  if (isHelpBotSuppressed(pathname)) return null;

  const showStarters = turns.length <= 1;
  // Phones have no launcher here: ContactFab's Chat button (in its WhatsApp /
  // Call / Chat stack) opens this panel, so the panel sits just above that stack
  // (16px + 148px + 12px gap), lifted further by the sticky buy bar when it shows
  // (a transform, so no layout shift; the height cap uses the same lift).
  // Desktop: launcher bottom-6, panel bottom-28, as before.
  const panelBottom = 'bottom-[calc(176px_+_env(safe-area-inset-bottom))] md:bottom-28';

  return (
    <>
      {/* Launcher */}
      <button
        ref={launcher}
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) {
            capture('help_bot_open');
            trackContact('chat', pathname);
          }
        }}
        aria-expanded={open}
        aria-controls="help-bot-panel"
        aria-label={open ? 'Close help' : 'Open help'}
        // Desktop only: on phones ContactFab's Chat button opens the chat.
        className={`fixed bottom-6 right-4 z-[60] hidden md:flex h-14 w-14 items-center justify-center rounded-full bg-[#0a5c33] text-[#fff] shadow-lg ring-[3px] ring-white shadow-xl shadow-black/30 transition hover:bg-[#084a29] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#6fdc9c] ${onForm && !open ? ASIDE : ''}`}
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>

      {open && (
        <div
          id="help-bot-panel"
          ref={panelRef}
          role="dialog"
          aria-modal="false"
          aria-label="Help"
          style={{ ['--fab-lift' as string]: `${buyBarHeight}px`, transform: `translateY(-${buyBarHeight}px)` }}
          className={`fixed inset-x-3 ${panelBottom} z-[60] flex max-h-[min(34rem,calc(100dvh-14rem-var(--fab-lift)))] flex-col overflow-hidden rounded-2xl border border-hairline bg-white shadow-2xl sm:inset-x-auto sm:right-4 sm:w-[23rem]`}
        >
          <header className="flex items-center gap-3 bg-[#121414] px-4 py-3 text-[#fff]">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0a5c33]">
              <MessageCircle className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-[15px] font-bold tracking-[-0.01em]">Autobacs Help</p>
              <p className="truncate text-[11.5px] text-[#fff]/70">Real answers, from our own pages</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close help"
              className="rounded p-1 text-[#fff]/70 transition hover:bg-[#fff]/10 hover:text-[#fff]"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          <div className="flex-1 space-y-3.5 overflow-y-auto bg-gold-soft px-4 py-4">
            {turns.map((t) => (
              <div key={t.id} className={t.from === 'you' ? 'flex justify-end' : ''}>
                <div
                  className={
                    t.from === 'you'
                      ? 'max-w-[85%] rounded-2xl rounded-br-sm bg-[#0a5c33] px-4 py-2.5 text-[14.5px] leading-[1.45] text-[#fff] shadow-sm'
                      : 'max-w-[92%] rounded-2xl rounded-bl-sm border border-hairline bg-white px-4 py-3 text-[14.5px] leading-[1.55] text-ink shadow-sm'
                  }
                >
                  {t.text}

                  {t.searching && (
                    <p className="mt-2 flex items-center gap-2 text-[12px] text-ink-muted">
                      <Search className="h-3.5 w-3.5 animate-pulse" /> Searching the catalogue…
                    </p>
                  )}

                  {!!t.products?.length && (
                    <ul className="mt-2.5 space-y-1.5">
                      {t.products.map((p) => (
                        <li key={p.id}>
                          <Link
                            href={`/products/${p.slug}`}
                            onClick={() => setOpen(false)}
                            className="flex items-center gap-2 rounded-xl border border-hairline bg-obsidian px-3 py-2.5 transition hover:border-[#0a5c33] hover:bg-white"
                          >
                            <span className="line-clamp-2 flex-1 text-[13px] leading-[1.35] text-ink">{p.text}</span>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gold" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}

                  {!!t.actions?.length && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {t.actions.map((a) =>
                        a.external ? (
                          <a
                            key={a.label}
                            href={a.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-[#0a5c33] px-3.5 py-2 text-[12.5px] font-semibold text-[#fff] transition hover:bg-[#084a29]"
                          >
                            {a.label} <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <Link
                            key={a.label}
                            href={a.href}
                            onClick={() => setOpen(false)}
                            className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[#0a5c33] px-3.5 py-2 text-[12.5px] font-semibold text-gold transition hover:bg-[#0a5c33] hover:text-[#fff]"
                          >
                            {a.label}
                          </Link>
                        ),
                      )}
                    </div>
                  )}

                  {!!t.followUps?.length && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {t.followUps.map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => ask(f)}
                          className="rounded-full bg-white px-2.5 py-1 text-[11.5px] text-ink-muted ring-1 ring-[#dfe3e2] transition hover:text-gold hover:ring-[#0a5c33]"
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {/* The chips people see before typing anything. */}
            {showStarters && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {STARTERS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => ask(s)}
                    className="rounded-full border border-hairline bg-white px-3.5 py-2 text-[13px] font-medium text-ink shadow-sm transition hover:border-[#0a5c33] hover:bg-gold-soft hover:text-gold"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {/* After two answers (the greeting is not one). */}
            {turns.filter((t) => t.from === 'bot' && !t.searching).length > 2 && (
              <HelpfulVote item="chat-help-bot" question="Was this conversation helpful?" newTab className="rounded-2xl border border-hairline bg-white px-4 py-3" />
            )}

            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(draft);
            }}
            className="flex items-center gap-2 border-t border-hairline px-3 py-2.5"
          >
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask about a part, order or delivery"
              aria-label="Ask a question"
              className="min-w-0 flex-1 rounded-full border border-hairline bg-obsidian px-4 py-2.5 text-[14px] text-ink placeholder:text-ink-muted focus:border-[#0a5c33] focus:outline-none focus:ring-2 focus:ring-[#0a5c33]/20"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label="Send"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0a5c33] text-[#fff] transition hover:bg-[#084a29] disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>

        </div>
      )}
    </>
  );
}
