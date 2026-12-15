'use client';

import { useEffect, useState } from 'react';

/** Santa Rexa waving, on a loop: 4 s, 12 fps animated webp with a clear background (~620 KB). */
export const REXA_VIDEO_SRC = '/images/rexa/xmas/intro.webp';
/** Its first frame, for visitors who turn motion off. */
export const REXA_STILL_SRC = '/images/rexa/xmas/intro-still.webp';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Santa Rexa on the welcome screen (desktop panel and phone sheet alike): the
 * 3D wave loops for as long as the welcome screen shows. Loaded only when the
 * chat opens, never with the page, so nothing on first paint. Fixed box: no
 * layout shift. Reduced motion: her still picture.
 */
export default function RexaVideo({ className = '' }: { className?: string }) {
  // Decided after mount so the server HTML and the first client render match.
  const [still, setStill] = useState(false);
  useEffect(() => { setStill(prefersReducedMotion()); }, []);

  return (
    <span className={`relative block ${className}`} data-testid="rexa-video" data-still={still ? 'true' : 'false'}>
      {/* Animated webp: next/image would re-encode it, so a plain img with a fixed size. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={still ? REXA_STILL_SRC : REXA_VIDEO_SRC}
        alt="Rexa, the Autobacs shopping assistant, waving hello"
        width={192}
        height={400}
        decoding="async"
        className="h-full w-full object-contain object-bottom drop-shadow-[0_14px_18px_rgba(15,17,17,0.35)]"
      />
    </span>
  );
}
