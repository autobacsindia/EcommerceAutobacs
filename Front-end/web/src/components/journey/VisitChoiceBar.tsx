'use client';

import Link from 'next/link';
import { useFloatingClearance } from '@/lib/floatingClearance';
import { setVisitChoice } from '@/lib/journey/choice';

/** Nothing competes with logging in or finishing an order. */
const QUIET = /^\/(cart|checkout|login|register|forgot-password|reset-password|verify-email|auth|order|orders|privacy)(\/|$)/;

/**
 * The short cookie question (owner asked for the usual short form, 2027-01-02). It must
 * still say what a yes means and that other trackers are not covered: a yes to something
 * unsaid is not a yes. Details are one tap away. Two equal buttons, no pre-ticked answer, and the shop works the same either way. It floats, so it never moves
 * the page. On phones it leaves the right edge to the contact buttons and sits above the
 * buy bar. Not a dialog: it does not take focus or block anything.
 */
export default function VisitChoiceBar({ pathname }: { pathname: string }) {
  const { buyBarHeight, buyButtonsInView } = useFloatingClearance();
  if (QUIET.test(pathname) || buyButtonsInView) return null;
  const button = 'h-11 flex-1 rounded-md border px-4 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a5c33] focus-visible:ring-offset-2';
  return (
    <section
      aria-label="Cookies"
      data-testid="visit-choice"
      style={{ transform: `translateY(-${buyBarHeight}px)` }}
      className="fixed bottom-[calc(16px_+_env(safe-area-inset-bottom))] left-3 z-40 w-[calc(100vw_-_84px)] max-w-[340px] rounded-xl border border-hairline bg-white p-3 font-display text-ink shadow-lg shadow-black/15 md:left-6"
    >
      <p className="text-sm font-semibold leading-snug">We use cookies to remember your visits and improve our shop.</p>
      <p className="mt-1 text-[13px] leading-snug text-ink/70">
        Google, Facebook and Clarity are separate.{' '}
        <Link href="/privacy#cookies" className="underline underline-offset-2">Cookie details</Link>
      </p>
      <div className="mt-2.5 flex gap-2">
        <button type="button" onClick={() => setVisitChoice('yes')} className={`${button} border-[#0a5c33] bg-[#0a5c33] text-[#fff] hover:bg-[#084a29]`}>Accept</button>
        <button type="button" onClick={() => setVisitChoice('no')} className={`${button} border-hairline bg-white text-ink hover:border-ink/40`}>No thanks</button>
      </div>
    </section>
  );
}
