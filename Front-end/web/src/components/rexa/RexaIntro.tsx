'use client';

import { useEffect } from 'react';

/** Santa Rexa waving hello: 4 s, 12 fps animated webp with a clear background (~620 KB). */
export const REXA_INTRO_SRC = '/images/rexa/xmas/intro.webp';
export const REXA_INTRO_MS = 4000;
const SEEN_KEY = 'rexa:intro-seen';

/**
 * Plays the intro once per tab: the first time the chat opens in the Christmas
 * look. Reduced motion never plays it. Storage failures (private mode) just
 * mean it may play again, never an error.
 */
export function shouldPlayIntro(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return window.sessionStorage.getItem(SEEN_KEY) !== '1';
  } catch {
    return true;
  }
}

export function markIntroSeen(): void {
  try { window.sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* ignore */ }
}

/**
 * Rexa's intro on the welcome screen (desktop panel and the phone sheet alike).
 * Loaded only when the chat opens, never with the page, so it costs nothing
 * on first paint. Fixed box: nothing around it moves. Tap to skip.
 */
export default function RexaIntro({ onDone, className = '' }: { onDone: () => void; className?: string }) {
  useEffect(() => {
    markIntroSeen();
    const t = setTimeout(onDone, REXA_INTRO_MS);
    return () => clearTimeout(t);
  }, [onDone]);

  return (
    <button
      type="button"
      onClick={onDone}
      aria-label="Rexa waving hello. Tap to skip"
      data-testid="rexa-intro"
      className={`relative block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8232a] rounded-[22px] ${className}`}
    >
      {/* Animated webp: next/image would re-encode it, so a plain img with fixed size. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={REXA_INTRO_SRC}
        alt=""
        width={192}
        height={400}
        decoding="async"
        className="h-full w-full object-contain object-bottom drop-shadow-[0_14px_18px_rgba(15,17,17,0.35)]"
      />
    </button>
  );
}
