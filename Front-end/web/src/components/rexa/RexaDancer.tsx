'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { XMAS_SPIN, bodyImage, type RexaLook } from './rexaMoods';

/** How long each turn-around view shows while she spins. */
export const SPIN_FRAME_MS = 110;
/** A spin every few seconds; she grooves in between. */
export const SPIN_EVERY_MS = 4800;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Rexa full-body on the welcome screen. She sways to her own beat (CSS) and,
 * in her Christmas look, does a full 360° turn every few seconds by flipping
 * through four drawn views (front, three-quarter, side, back) — a turn-around
 * sprite, so it reads as 3D with no 3D engine or model download. Tap her to
 * make her spin. Reduced motion: she stands still, front on.
 *
 * Fixed box, so nothing around her moves (no layout shift). All four views are
 * in the DOM from the start (~32 KB), so a spin never flashes an empty frame.
 */
export default function RexaDancer({ look, className = '' }: { look: RexaLook; className?: string }) {
  const canSpin = look === 'christmas';
  const [frame, setFrame] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const spin = useCallback(() => {
    if (!canSpin || timer.current || prefersReducedMotion()) return;
    setSpinning(true);
    let i = 0;
    timer.current = setInterval(() => {
      i += 1;
      if (i >= XMAS_SPIN.length) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setFrame(0);
        setSpinning(false);
        return;
      }
      setFrame(i);
    }, SPIN_FRAME_MS);
  }, [canSpin]);

  useEffect(() => {
    if (!canSpin || prefersReducedMotion()) return undefined;
    const first = setTimeout(spin, 900);
    const every = setInterval(spin, SPIN_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [canSpin, spin]);

  const rest = bodyImage(look);
  const current = canSpin ? XMAS_SPIN[frame] : rest;
  // The distinct pictures, each rendered once; the current one is shown (mirrored if needed).
  const sources = canSpin ? Array.from(new Set(XMAS_SPIN.map((f) => f.src))) : [rest.src];

  return (
    <button
      type="button"
      onClick={spin}
      aria-label="Rexa, the Autobacs shopping assistant. Tap to make her spin"
      data-testid="rexa-dancer"
      data-look={look}
      data-frame={frame}
      data-spinning={spinning ? 'true' : 'false'}
      className={`group relative block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d8232a] rounded-[22px] ${className}`}
    >
      {/* Floor shadow: shrinks as she bounces. */}
      <span aria-hidden="true" className="absolute bottom-0 left-1/2 h-3 w-[70%] -translate-x-1/2 rounded-[50%] bg-black/30 blur-[3px] motion-safe:animate-[rexa-shadow_1.6s_ease-in-out_infinite]" />
      <span
        className={`absolute inset-0 origin-bottom [perspective:600px] ${
          spinning ? 'motion-safe:animate-[rexa-hop_770ms_ease-in-out]' : 'motion-safe:animate-[rexa-groove_1.6s_ease-in-out_infinite]'
        }`}
      >
        {sources.map((src) => (
          <Image
            key={src}
            src={src}
            alt=""
            fill
            sizes="120px"
            priority={src === rest.src}
            className={`object-contain object-bottom transition-transform duration-100 ${current.src === src ? 'opacity-100' : 'opacity-0'}`}
            style={current.src === src && current.flip ? { transform: 'scaleX(-1)' } : undefined}
          />
        ))}
      </span>
    </button>
  );
}
