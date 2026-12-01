'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { X } from 'lucide-react';

export interface SantaSavingRow {
  label: string;
  amount: number;
  total: boolean;
  /** Shown struck through: a fee that would have been charged and was waived. */
  struck?: boolean;
}

/**
 * "Santa gave you a gift!" — the Christmas celebration for an offer or coupon the
 * SERVER has just confirmed. Callers mount it only after the quote comes back with
 * the saving applied (never on the tap), and pass the server's own figures: this
 * renders numbers, it never computes one. The "You saved" count-up only animates
 * the display toward the server total and always lands on it exactly; readers and
 * tests get the final figure straight away.
 *
 * Artwork (owner's own design, 376.webp, 2026-12-01): Santa pointing at the glowing
 * gift with the "Merry Christmas" ribbon on top, the snow bank with gifts and a
 * candy cane at the bottom. Two small pre-sized WebPs in /public.
 *
 * Never blocks checkout: closes itself after 6 s, on Escape, on the backdrop, on
 * "Continue" and on the ×. Under reduced motion it simply appears: no snow, glow,
 * sparkles or count-up.
 */
export default function SantaGiftCelebration({
  rows,
  note,
  format,
  onClose,
  reduced,
}: {
  rows: SantaSavingRow[];
  /** One plain line under the figures, e.g. "Every delivery fee is ₹0 on this order." */
  note?: string;
  format: (n: number) => string;
  onClose: () => void;
  reduced: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const t = window.setTimeout(onClose, 6000);
    return () => { window.removeEventListener('keydown', onKey); window.clearTimeout(t); };
  }, [onClose]);

  const lines = rows.filter((r) => !r.total);
  const total = rows.find((r) => r.total);

  // Portalled to <body>: page wrappers create their own stacking layers, and the
  // sticky site header would otherwise sit on top of the dimmed backdrop.
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={`xg-root fixed inset-0 z-[9995] flex items-center justify-center p-4${reduced ? ' xg-still' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="santa-gift-title"
      data-testid="santa-gift"
    >
      <style>{XG_CSS}</style>
      <button type="button" aria-label="Dismiss" className="absolute inset-0 bg-[#04111d]/75" onClick={onClose} />
      {!reduced && (
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          {Array.from({ length: 26 }, (_, i) => (
            <span
              key={i}
              className="xg-flake"
              style={{
                left: `${(i * 37) % 100}%`,
                fontSize: `${8 + (i % 4) * 4}px`,
                animationDuration: `${3 + (i % 5) * 0.5}s`,
                animationDelay: `${(i % 7) * 0.25}s`,
              }}
            >
              {i % 3 === 0 ? '❄' : '•'}
            </span>
          ))}
        </div>
      )}

      <div className="xg-card relative flex max-h-[calc(100dvh-32px)] w-full max-w-[400px] flex-col overflow-y-auto overflow-x-hidden rounded-[22px] text-center text-white">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-20 rounded-full p-1.5 text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#f4c752]">
          <X size={22} strokeWidth={2.5} />
        </button>

        {/* Santa, the glowing gift and the "Merry Christmas" ribbon. */}
        <div className="xg-art relative" aria-hidden>
          <Image
            src="/images/christmas/santa-gift.webp"
            alt=""
            width={762}
            height={416}
            unoptimized
            priority
            className="block h-auto w-full"
          />
          <span className="xg-glow" />
          {SPARKLES.map(([x, y, s, d], i) => (
            <span key={i} className="xg-spark" style={{ left: `${x}%`, top: `${y}%`, width: `${s}px`, height: `${s}px`, animationDelay: `${d}s` }} />
          ))}
          <span className="xg-inner-snow" />
        </div>

        <h2 id="santa-gift-title" className="xg-title mt-2 flex items-center justify-center gap-3 px-4 font-display text-[clamp(21px,6vw,27px)] font-extrabold leading-tight">
          <span aria-hidden className="text-[0.8em] text-white/90">❄</span>
          Santa gave you a gift!
          <span aria-hidden className="text-[0.8em] text-white/70">❄</span>
        </h2>

        <dl className="mt-3 space-y-2 px-7 text-left font-display text-[15px]">
          {lines.map((r) => (
            <div key={r.label} className="flex items-center justify-between gap-3">
              <dt className="flex items-center gap-3 text-white/95">
                {r.struck ? <TruckIcon /> : <TagIcon />}
                {r.label}
              </dt>
              <dd className={r.struck ? 'text-white/75 line-through decoration-white/80' : 'text-white'}>{format(r.amount)}</dd>
            </div>
          ))}
        </dl>

        {total && (
          <div className="xg-pill relative mx-5 mt-4 rounded-full px-6 py-2.5 font-display">
            <dl className="flex items-center justify-between gap-3">
              <dt className="text-[19px] font-extrabold text-[#f4c752]">You saved</dt>
              <dd className="text-[clamp(22px,6.4vw,28px)] font-extrabold text-[#f4c752]">
                <span className="sr-only">{format(total.amount)}</span>
                <CountUp value={total.amount} format={format} still={reduced} />
              </dd>
            </dl>
            <span aria-hidden className="xg-pill-star xg-pill-star-l" />
            <span aria-hidden className="xg-pill-star xg-pill-star-r" />
          </div>
        )}

        {note && <p className="mt-3 px-5 font-display text-[14px] text-white/90">{note}</p>}

        {/* Continue sits on the snow bank (gifts left, candy cane right). */}
        <div className="relative mt-2">
          <Image
            src="/images/christmas/santa-snowbank.webp"
            alt=""
            aria-hidden
            width={762}
            height={172}
            unoptimized
            className="block h-auto w-full"
          />
          <button
            type="button"
            onClick={onClose}
            className="xg-continue absolute left-[13%] right-[13%] top-[6%] flex h-[54%] items-center justify-center gap-2 rounded-full font-display text-[17px] font-extrabold uppercase tracking-[0.03em] text-white"
          >
            Continue <span aria-hidden>→</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** [left %, top %, size px, delay s] — sparkles around the gift (as % of the art). */
const SPARKLES: [number, number, number, number][] = [
  [57, 20, 12, 0], [84, 18, 9, 0.5], [88, 44, 11, 0.9], [60, 52, 8, 1.3], [74, 12, 10, 0.3], [80, 66, 8, 1.1],
];

/** Counts the display up to the server figure; ends on exactly that figure. */
function CountUp({ value, format, still }: { value: number; format: (n: number) => string; still: boolean }) {
  const [shown, setShown] = useState(still ? value : 0);
  useEffect(() => {
    if (still || typeof window === 'undefined' || !window.requestAnimationFrame) { setShown(value); return; }
    let raf = 0;
    const start = performance.now();
    const dur = 1100;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      // Whole rupees while counting; the last frame is the server's exact figure.
      setShown(k < 1 ? Math.floor(value * eased) : value);
      if (k < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [value, still]);
  return <span aria-hidden>{format(shown)}</span>;
}

function TruckIcon() {
  return (
    <svg aria-hidden viewBox="0 0 28 22" width="24" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" className="shrink-0">
      <path d="M2 4h14v11H2zM16 8h5l4 4v3h-9z" />
      <circle cx="7" cy="17" r="2.5" fill="#031e10" />
      <circle cx="20" cy="17" r="2.5" fill="#031e10" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" className="shrink-0">
      <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
      <circle cx="8" cy="8" r="1.6" />
    </svg>
  );
}

const XG_CSS = `
.xg-card { background: linear-gradient(180deg, #05301a 0%, #031e10 45%, #021a0d 100%);
  border: 3px solid #f4c752; box-shadow: 0 0 0 1px rgba(255, 226, 140, 0.5), 0 0 34px rgba(244, 199, 82, 0.35), 0 30px 60px rgba(0, 0, 0, 0.6);
  animation: xgPop 420ms cubic-bezier(0.16,1,0.3,1); scrollbar-width: none; }
.xg-art { overflow: hidden; }
.xg-glow { position: absolute; left: 68%; top: 36%; width: 46%; aspect-ratio: 1; transform: translate(-50%, -50%); border-radius: 50%; pointer-events: none; mix-blend-mode: screen;
  background: radial-gradient(circle, rgba(255, 236, 160, 0.75), rgba(244, 199, 82, 0.3) 35%, transparent 68%); opacity: 0.45; }
.xg-spark { position: absolute; pointer-events: none; transform: translate(-50%, -50%) scale(0.6); opacity: 0;
  background: radial-gradient(circle, #fff 0 18%, transparent 20%), linear-gradient(90deg, transparent 44%, #fff6c8 50%, transparent 56%), linear-gradient(0deg, transparent 44%, #fff6c8 50%, transparent 56%); }
.xg-inner-snow { position: absolute; left: 0; right: 0; top: -200px; height: calc(100% + 200px); pointer-events: none; opacity: 0.7;
  background-image: radial-gradient(circle, #fff 0 1.4px, transparent 2px), radial-gradient(circle, rgba(255,255,255,.8) 0 1px, transparent 1.6px);
  background-size: 70px 90px, 46px 64px; background-position: 12px 8px, 30px 40px; }
.xg-pill { position: relative; background: linear-gradient(180deg, rgba(5, 48, 26, 0.9), rgba(2, 26, 13, 0.9));
  border: 2px solid #f4c752; box-shadow: 0 0 18px rgba(244, 199, 82, 0.55), inset 0 0 12px rgba(244, 199, 82, 0.18); }
.xg-pill-star { position: absolute; width: 16px; height: 16px; pointer-events: none;
  background: radial-gradient(circle, #fff 0 15%, transparent 18%), linear-gradient(90deg, transparent 44%, #fff2b0 50%, transparent 56%), linear-gradient(0deg, transparent 44%, #fff2b0 50%, transparent 56%); }
.xg-pill-star-l { left: -6px; top: 60%; }
.xg-pill-star-r { right: -4px; top: -6px; }
.xg-continue { background: linear-gradient(180deg, #ef2b3f 0%, #c8102e 55%, #a50c22 100%);
  box-shadow: inset 0 0 0 2px rgba(244, 199, 82, 0.75), inset 0 2px 0 rgba(255, 255, 255, 0.25), 0 8px 18px rgba(0, 0, 0, 0.45); transition: filter .15s; }
.xg-continue:hover { filter: brightness(1.08); }
.xg-continue:focus-visible { outline: 3px solid #f4c752; outline-offset: 3px; }
.xg-flake { position: absolute; top: -20px; display: block; line-height: 1; color: #fff; opacity: 0.85; animation-name: xgFall; animation-timing-function: linear; animation-iteration-count: infinite; }
.xg-glow { animation: xgGlow 1.6s ease-in-out infinite alternate; }
.xg-spark { animation: xgSpark 1.8s ease-in-out infinite; }
.xg-inner-snow { animation: xgSnow 9s linear infinite; }
.xg-pill { animation: xgPill 2.2s ease-in-out infinite alternate; }
.xg-pill-star { animation: xgSpark 1.6s ease-in-out infinite; }
.xg-pill-star-r { animation-delay: .8s; }
.xg-still .xg-card, .xg-still .xg-glow, .xg-still .xg-spark, .xg-still .xg-inner-snow, .xg-still .xg-pill, .xg-still .xg-pill-star { animation: none; }
.xg-still .xg-spark { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .xg-root * { animation: none !important; } .xg-spark { opacity: 0; } }
@keyframes xgPop { from { opacity: 0; transform: translateY(14px) scale(0.94); } to { opacity: 1; transform: none; } }
@keyframes xgFall { 0% { transform: translateY(0) rotate(0); } 100% { transform: translateY(105vh) rotate(240deg); } }
@keyframes xgGlow { from { opacity: 0.25; transform: translate(-50%, -50%) scale(0.85); } to { opacity: 0.7; transform: translate(-50%, -50%) scale(1.08); } }
@keyframes xgSpark { 0%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(0.4) rotate(0); } 50% { opacity: 1; transform: translate(-50%, -50%) scale(1) rotate(45deg); } }
@keyframes xgSnow { from { transform: translateY(0); } to { transform: translateY(180px); } }
@keyframes xgPill { from { box-shadow: 0 0 12px rgba(244, 199, 82, 0.4), inset 0 0 10px rgba(244, 199, 82, 0.15); } to { box-shadow: 0 0 26px rgba(244, 199, 82, 0.75), inset 0 0 14px rgba(244, 199, 82, 0.25); } }
`;
