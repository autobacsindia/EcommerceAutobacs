'use client';

import { useEffect, useRef, useState } from 'react';
import { SCENE_H, SCENE_W } from '@/components/home/store/ChristmasDecor';

/**
 * "Santa's truck drives in" — the one-shot arrival over the Christmas hero.
 *
 * The truck is painted INTO the owner's scene picture (it is the home page's LCP
 * image), so it cannot be moved on its own without a truck-free background. This
 * plays the arrival on top instead: three translucent copies of the truck (the
 * same picture, clipped to the truck's outline) sweep in from the left and merge
 * into it, the body dips as it brakes, the headlights flash once and snow puffs
 * off the tyres. Then every layer fades out, leaving the untouched picture.
 *
 * Cost and safety:
 * - Lazy chunk (TruckArrivalLoader), mounted after hydration, Christmas only.
 * - The copies use the scene's exact <picture>/srcset, so the browser reuses the
 *   already-downloaded file — no extra bytes — and the LCP element is untouched.
 * - transform/opacity only, absolutely positioned inside the fixed-ratio scene
 *   box: no layout, no shift (CLS 0). pointer-events none, aria-hidden.
 * - Starts only once the copy has decoded, and removes itself when done.
 */

/** Truck outline in % of the scene picture (traced on hero-1774 / hero-mobile). */
const OUTLINE_DESKTOP =
  '35.6% 52.4%, 38.9% 44.8%, 46.2% 40%, 51% 26.7%, 53.6% 21.9%, 53.7% 17.1%, 64.8% 16.5%, 66.4% 21.3%, 66.8% 15.9%, 73.3% 15.2%, 73.3% 22.2%, 75% 16.5%, 77.3% 15.2%, 78.9% 23.8%, 81.2% 36.8%, 82.6% 44.8%, 82.9% 63.5%, 81.1% 74.6%, 80.4% 81.3%, 74.3% 81.3%, 73.6% 75.2%, 65.4% 75.2%, 64.8% 85.7%, 63.1% 89.7%, 57% 89.2%, 56.1% 76.2%, 44.8% 77.5%, 44.5% 85.7%, 36.6% 85.7%, 35.9% 74.6%';
const OUTLINE_MOBILE =
  '0.9% 61.5%, 3.3% 48.1%, 16.7% 40.1%, 25.6% 21.4%, 29.1% 10.2%, 45.6% 9.6%, 48% 16.6%, 48.9% 9.1%, 60.9% 8%, 62.2% 18.7%, 65.1% 9.1%, 68% 24.6%, 71.1% 38%, 73.3% 46.8%, 73.6% 72.2%, 71.7% 86.1%, 70% 93.6%, 60.9% 93.6%, 60% 81.6%, 47.2% 83.4%, 46% 99.5%, 33.3% 100%, 32.2% 88.2%, 15.6% 88.2%, 14.4% 100%, 1.8% 100%, 0.9% 80.2%';

/** [left %, top %, size %] — desktop, then the phone crop. */
const LAMPS: { d: [number, number, number]; m: [number, number, number] }[] = [
  { d: [54.0, 50.5, 7], m: [30.0, 53.5, 12] },
  { d: [37.7, 51.1, 6], m: [4.2, 54.8, 10] },
  { d: [36.6, 66.3, 4], m: [2.4, 74.9, 7] },
  { d: [54.4, 66.3, 4], m: [29.8, 74.9, 7] },
];
const PUFFS: { d: [number, number, number]; m: [number, number, number]; delay: number }[] = [
  { d: [60.9, 86.5, 9], m: [41.1, 94, 16], delay: 0 },
  { d: [40.6, 84.5, 8], m: [8.3, 94, 14], delay: 60 },
  { d: [77.2, 80, 8], m: [66.7, 90, 14], delay: 120 },
  { d: [63.5, 88, 6], m: [45, 96, 10], delay: 180 },
];
/** How far each ghost starts to the left (% of the scene width) and how solid it is. */
const GHOSTS: [number, number][] = [[-38, 0.34], [-24, 0.26], [-11, 0.2]];

/** Total run; the component unmounts itself after this. */
export const ARRIVAL_MS = 2800;

function ScenePicture({ onLoad }: { onLoad?: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // Already cached (the usual case): onLoad may have fired before React attached it.
    if (ref.current?.complete && ref.current.naturalWidth > 0) onLoad?.();
  }, [onLoad]);
  return (
    <picture>
      <source media="(max-width: 1100px)" type="image/avif" srcSet="/images/christmas/hero-mobile.avif" />
      <source media="(max-width: 1100px)" type="image/webp" srcSet="/images/christmas/hero-mobile.webp" />
      <source type="image/avif" srcSet="/images/christmas/hero-1200.avif 1200w, /images/christmas/hero-1774.avif 1774w" sizes="100vw" />
      <img
        ref={ref}
        className="xmh-scene-img"
        src="/images/christmas/hero-1774.webp"
        srcSet="/images/christmas/hero-1200.webp 1200w, /images/christmas/hero-1774.webp 1774w"
        sizes="100vw"
        width={SCENE_W}
        height={SCENE_H}
        alt=""
        decoding="async"
        fetchPriority="low"
        onLoad={onLoad}
      />
    </picture>
  );
}

const spot = ([x, y, s]: [number, number, number]) => ({ '--x': `${x}%`, '--y': `${y}%`, '--s': `${s}%` });

export default function TruckArrival({ onDone }: { onDone?: () => void }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => onDone?.(), ARRIVAL_MS);
    return () => window.clearTimeout(t);
  }, [ready, onDone]);

  // A copy that never decodes (offline, blocked) must not leave an overlay behind.
  useEffect(() => {
    const t = window.setTimeout(() => { if (!ready) onDone?.(); }, 6000);
    return () => window.clearTimeout(t);
  }, [ready, onDone]);

  const markReady = () => setReady(true);

  return (
    <span className={`xta${ready ? ' xta-go' : ''}`} aria-hidden="true" data-testid="xmas-truck-arrival">
      <style>{XTA_CSS}</style>
      {GHOSTS.map(([from, alpha], i) => (
        <span key={i} className="xta-cut xta-ghost" style={{ '--from': `${from}%`, '--a': alpha, animationDelay: `${i * 90}ms` } as React.CSSProperties}>
          <ScenePicture onLoad={i === 0 ? markReady : undefined} />
        </span>
      ))}
      <span className="xta-cut xta-body"><ScenePicture /></span>
      {LAMPS.map((l, i) => (
        <span key={`l${i}`} className="xta-lamp" style={{ ...spot(l.d), '--mx': `${l.m[0]}%`, '--my': `${l.m[1]}%`, '--ms': `${l.m[2]}%` } as React.CSSProperties} />
      ))}
      {PUFFS.map((p, i) => (
        <span key={`p${i}`} className="xta-puff" style={{ ...spot(p.d), '--mx': `${p.m[0]}%`, '--my': `${p.m[1]}%`, '--ms': `${p.m[2]}%`, animationDelay: `${1120 + p.delay}ms` } as React.CSSProperties} />
      ))}
    </span>
  );
}

const XTA_CSS = `
.xta { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.xta-cut { position: absolute; inset: 0; opacity: 0; clip-path: polygon(${OUTLINE_DESKTOP}); will-change: transform, opacity; }
.xta-lamp, .xta-puff { position: absolute; left: var(--x); top: var(--y); width: var(--s); aspect-ratio: 1; border-radius: 50%; opacity: 0; transform: translate(-50%, -50%); }
.xta-lamp { mix-blend-mode: screen; background: radial-gradient(circle, #fffef0 0 12%, rgba(255, 244, 196, 0.85) 26%, rgba(255, 214, 120, 0.35) 48%, transparent 70%); }
.xta-puff { background: radial-gradient(circle, rgba(255, 255, 255, 0.95) 0 22%, rgba(236, 244, 255, 0.6) 45%, transparent 70%); filter: blur(1px); }
@media (max-width: 1100px) {
  .xta-cut { clip-path: polygon(${OUTLINE_MOBILE}); }
  .xta-lamp, .xta-puff { left: var(--mx); top: var(--my); width: var(--ms); }
}
.xta-go .xta-ghost { animation: xta-ghost 1250ms cubic-bezier(0.45, 0.05, 0.3, 1) both; }
.xta-go .xta-body { transform-origin: 40% 85%; animation: xta-body 2200ms cubic-bezier(0.4, 0.1, 0.3, 1) both; }
.xta-go .xta-lamp { animation: xta-lamp 1000ms ease-out 1150ms both; }
.xta-go .xta-puff { animation: xta-puff 1100ms ease-out both; }
@keyframes xta-ghost {
  0% { opacity: 0; transform: translateX(var(--from)); }
  25% { opacity: var(--a); }
  80% { opacity: calc(var(--a) * 0.7); }
  100% { opacity: 0; transform: translateX(0); }
}
@keyframes xta-body {
  0% { opacity: 0; transform: translateX(-16%); }
  30% { opacity: 0.55; transform: translateX(-5%); }
  50% { opacity: 1; transform: translateX(0.5%); }
  60% { opacity: 1; transform: translateX(0) translateY(0.7%) rotate(0.5deg); }
  72% { opacity: 1; transform: translateY(-0.2%) rotate(-0.15deg); }
  84% { opacity: 1; transform: none; }
  100% { opacity: 0; transform: none; }
}
@keyframes xta-lamp {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.6); }
  18% { opacity: 1; transform: translate(-50%, -50%) scale(1.6); }
  40% { opacity: 0.35; transform: translate(-50%, -50%) scale(1.1); }
  55% { opacity: 0.9; transform: translate(-50%, -50%) scale(1.3); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1); }
}
@keyframes xta-puff {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.3); }
  20% { opacity: 0.95; }
  100% { opacity: 0; transform: translate(-120%, -85%) scale(1.9); }
}
@media (prefers-reduced-motion: reduce) { .xta { display: none; } }
`;
