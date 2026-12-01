'use client';

import { useEffect } from 'react';

/**
 * "Thank-you sleigh" for a confirmed Christmas order: Santa's sleigh and two
 * reindeer fly across the top of the screen trailing a "Thank you!" banner and
 * gold stars. Drawn in SVG/CSS (no downloads, no third-party art).
 *
 * Mounted by OrderCelebration only after the server says the order is PAID and
 * only once per order (claimOrderCelebration). Lazy chunk; transform/opacity
 * only; pointer-events none, so the receipt below stays fully usable; hidden
 * under reduced motion. Removes itself when the flight ends.
 */

export const SLEIGH_MS = 4600;

function Reindeer({ x, lead = false }: { x: number; lead?: boolean }) {
  return (
    <g transform={`translate(${x} 0)`} className={lead ? 'xts-deer xts-deer-lead' : 'xts-deer'}>
      {/* antlers */}
      <path d="M58 22 l6-12 M62 14 l6-3 M54 22 l-2-12 M53 14 l-5-4" stroke="#8a5a2b" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      {/* legs: galloping */}
      <path d="M14 52 l-10 12 M20 54 l-4 14 M40 54 l10 10 M46 52 l14 6" stroke="#6b4423" strokeWidth="4" strokeLinecap="round" fill="none" />
      {/* body, neck, head */}
      <ellipse cx="30" cy="46" rx="22" ry="11" fill="#9a6633" />
      <path d="M44 42 q8-10 10-18 l8 2 q-2 12-10 22z" fill="#9a6633" />
      <ellipse cx="61" cy="26" rx="8" ry="5.5" fill="#a8723c" />
      <circle cx="58" cy="24" r="1.3" fill="#1b1b1b" />
      <circle cx="68.5" cy="27" r={lead ? 3.4 : 2} fill={lead ? '#ff2d3f' : '#3a2412'} className={lead ? 'xts-nose' : undefined} />
      <path d="M10 42 q-6 -4 -8 2" stroke="#9a6633" strokeWidth="4" strokeLinecap="round" fill="none" />
      {/* harness */}
      <path d="M38 38 q4 10 0 18" stroke="#c8102e" strokeWidth="3" fill="none" />
      <circle cx="40" cy="47" r="2" fill="#f4c752" />
    </g>
  );
}

function SleighArt() {
  return (
    <svg viewBox="0 0 330 92" width="330" height="92" className="xts-art" aria-hidden="true">
      {/* reins */}
      <path d="M118 46 C160 40 190 44 214 46 M118 50 C170 50 230 48 280 46" stroke="#f4c752" strokeWidth="1.6" fill="none" />
      <Reindeer x={186} />
      <Reindeer x={252} lead />
      {/* sleigh */}
      <path d="M8 34 q0 30 30 34 h70 q14 0 20 -14 l6 -18 q-28 4 -46 -2 l-6 -14 h-40 q-30 0 -34 14z" fill="#d4142b" stroke="#8f0c1d" strokeWidth="2" />
      <path d="M14 50 q40 8 104 0" stroke="#f4c752" strokeWidth="3" fill="none" />
      <path d="M2 76 h112 q18 0 22 -14" stroke="#f4c752" strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M30 68 v8 M92 68 v8" stroke="#f4c752" strokeWidth="3" />
      {/* Santa */}
      <circle cx="62" cy="28" r="15" fill="#e0182f" />
      <circle cx="66" cy="12" r="8" fill="#f6c9a8" />
      <path d="M58 14 q8 18 16 0 q-2 10 -8 12 q-6 -2 -8 -12z" fill="#fff" />
      <path d="M57 8 q8 -14 20 -4 l6 10 -6 0 q-4 -8 -20 -6z" fill="#e0182f" />
      <path d="M56 8 q10 -3 22 0" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <circle cx="84" cy="15" r="3.4" fill="#fff" />
      <circle cx="68" cy="11" r="1" fill="#2a1a10" />
      <path d="M74 26 q10 6 22 18" stroke="#e0182f" strokeWidth="6" strokeLinecap="round" fill="none" />
      {/* gifts in the back */}
      <rect x="18" y="16" width="16" height="16" rx="2" fill="#1f8a4c" />
      <rect x="24.5" y="16" width="3" height="16" fill="#f4c752" />
      <rect x="30" y="10" width="14" height="14" rx="2" fill="#f4c752" />
      <rect x="35.5" y="10" width="3" height="14" fill="#d4142b" />
    </svg>
  );
}

const STARS = Array.from({ length: 11 }, (_, i) => ({
  left: 10 + i * 22,
  top: 22 + ((i * 37) % 70),
  size: 14 + ((i * 5) % 12),
  delay: (i * 0.11).toFixed(2),
}));

export default function ThankYouSleigh({ onDone }: { onDone?: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(() => onDone?.(), SLEIGH_MS);
    return () => window.clearTimeout(t);
  }, [onDone]);

  return (
    <div className="xts" aria-hidden="true" data-testid="xmas-sleigh">
      <style>{XTS_CSS}</style>
      <div className="xts-fly">
        <div className="xts-bob">
          <span className="xts-stars">
            {STARS.map((s, i) => (
              <span key={i} className="xts-star" style={{ left: s.left, top: s.top, width: s.size, height: s.size, animationDelay: `${s.delay}s` }} />
            ))}
          </span>
          <span className="xts-banner"><span>Thank you!</span></span>
          <span className="xts-rope" />
          <SleighArt />
        </div>
      </div>
    </div>
  );
}

const XTS_CSS = `
.xts { position: fixed; left: 0; right: 0; top: clamp(250px, 36vh, 360px); height: 150px; z-index: 9992; pointer-events: none; }
.xts-fly { position: absolute; left: 0; top: 0; display: flex; will-change: transform; animation: xts-fly ${SLEIGH_MS}ms cubic-bezier(0.35, 0.1, 0.5, 0.9) both; }
.xts-bob { position: relative; display: flex; align-items: center; animation: xts-bob 1.1s ease-in-out infinite alternate; }
.xts-art { display: block; width: clamp(220px, 40vw, 330px); height: auto; filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.35)); }
.xts-banner { position: relative; display: inline-flex; align-items: center; padding: 8px 18px 8px 22px; margin-right: 0;
  background: linear-gradient(180deg, #ef2b3f, #c8102e); color: #fff; font: italic 800 clamp(16px, 3.4vw, 22px)/1 Georgia, 'Times New Roman', serif;
  border: 2px solid #f4c752; border-radius: 6px 2px 2px 6px; box-shadow: 0 6px 16px rgba(0, 0, 0, 0.3), 0 0 18px rgba(244, 199, 82, 0.45); white-space: nowrap;
  transform-origin: right center; animation: xts-wave 0.9s ease-in-out infinite alternate; }
.xts-banner::before { content: ''; position: absolute; left: -12px; top: 50%; width: 0; height: 0; margin-top: -14px;
  border-top: 14px solid transparent; border-bottom: 14px solid transparent; border-right: 12px solid #c8102e; }
.xts-rope { width: clamp(18px, 4vw, 36px); height: 2px; background: #f4c752; align-self: center; margin-top: 8px; }
.xts-stars { position: absolute; right: 100%; top: -10px; width: 240px; height: 120px; }
.xts-star { position: absolute; transform: translate(-50%, -50%); opacity: 0; animation: xts-star 1.2s ease-in-out infinite; filter: drop-shadow(0 0 3px #e0a92a) drop-shadow(0 0 6px rgba(244, 199, 82, 0.8));
  background: radial-gradient(circle, #fff 0 15%, transparent 18%), linear-gradient(90deg, transparent 40%, #e9b434 50%, transparent 60%), linear-gradient(0deg, transparent 40%, #e9b434 50%, transparent 60%); }
.xts-nose { animation: xts-glow 0.6s ease-in-out infinite alternate; }
@keyframes xts-fly { from { transform: translateX(-110%); } to { transform: translateX(calc(100vw + 10%)); } }
@keyframes xts-bob { from { transform: translateY(6px) rotate(-1.5deg); } to { transform: translateY(-8px) rotate(1deg); } }
@keyframes xts-wave { from { transform: skewY(-2deg); } to { transform: skewY(2deg); } }
@keyframes xts-star { 0%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(0.4) rotate(0); } 50% { opacity: 1; transform: translate(-50%, -50%) scale(1) rotate(45deg); } }
@keyframes xts-glow { from { opacity: 0.7; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .xts { display: none; } }
`;
