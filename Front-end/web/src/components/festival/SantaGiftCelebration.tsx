'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export interface SantaSavingRow { label: string; amount: number; total: boolean }

/**
 * "Santa gave you a gift!" — the Christmas celebration for an offer or coupon the
 * SERVER has just confirmed. Callers mount it only after the quote comes back with
 * the saving applied (never on the tap), and pass the server's own figures: this
 * renders numbers, it never computes one.
 *
 * Never blocks checkout: closes itself after 6 s, on Escape, on the backdrop, on
 * "Continue" and on the ×. Under reduced motion the box simply appears, with no
 * lid, snow or Santa movement.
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
      <button type="button" aria-label="Dismiss" className="absolute inset-0 bg-[#04111d]/70" onClick={onClose} />
      {!reduced && (
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          {Array.from({ length: 30 }, (_, i) => (
            <span
              key={i}
              className="xg-flake"
              style={{
                left: `${(i * 37) % 100}%`,
                fontSize: `${10 + (i % 4) * 5}px`,
                color: i % 5 === 0 ? '#f4c752' : '#ffffff',
                animationDuration: `${2.2 + (i % 5) * 0.35}s`,
                animationDelay: `${(i % 7) * 0.12}s`,
              }}
            >
              {i % 3 === 0 ? '❄' : '•'}
            </span>
          ))}
        </div>
      )}
      <div className="xg-card relative w-full max-w-sm overflow-hidden rounded-2xl border-2 border-[#f4c752] bg-gradient-to-b from-[#0e3d22] to-[#06210f] p-6 pt-5 text-center text-[#fff] shadow-2xl">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 z-10 text-white/70 hover:text-white">
          <X size={18} />
        </button>
        <div className="xg-scene relative mx-auto h-[118px] w-[220px]" aria-hidden>
          <SantaMini />
          <GiftBox />
        </div>
        <p className="mt-1 text-xs font-display font-bold uppercase tracking-[0.2em] text-[#f4c752]">Merry Christmas</p>
        <h2 id="santa-gift-title" className="mt-1 text-xl font-display font-extrabold">Santa gave you a gift!</h2>
        <dl className="mt-3 space-y-1 text-left text-sm font-display">
          {rows.map((r) => (
            <div key={r.label} className={`flex justify-between gap-3 ${r.total ? 'border-t border-white/20 pt-1.5 text-lg font-extrabold text-[#f4c752]' : 'text-white/85'}`}>
              <dt>{r.total ? 'You saved' : r.label}</dt>
              <dd>{format(r.amount)}</dd>
            </div>
          ))}
        </dl>
        {note && <p className="mt-1 text-xs text-white/75 font-display">{note}</p>}
        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-lg bg-[#c8102e] py-2.5 text-sm font-display font-bold uppercase tracking-wide hover:bg-[#b00e28]"
        >
          Continue
        </button>
      </div>
    </div>,
    document.body,
  );
}

function SantaMini() {
  return (
    <svg className="xg-santa absolute bottom-0 left-2" viewBox="0 0 90 110" width="90" height="110">
      <path d="M22 62c0-10 10-16 23-16s23 6 23 16l3 46H19z" fill="#c8102e" />
      <rect x="19" y="100" width="52" height="8" rx="3" fill="#fff" />
      <rect x="43" y="54" width="5" height="48" fill="#fff" />
      <g className="xg-santa-arm">
        <path d="M66 66c8 0 14-4 18-10" stroke="#c8102e" strokeWidth="9" strokeLinecap="round" fill="none" />
        <circle cx="85" cy="55" r="5" fill="#fff" />
      </g>
      <circle cx="45" cy="32" r="13" fill="#f5c9a6" />
      <path d="M30 34c0 16 7 26 15 26s15-10 15-26c-5 5-9 6-15 6s-10-1-15-6z" fill="#fff" />
      <circle cx="40" cy="30" r="1.6" fill="#222" />
      <circle cx="50" cy="30" r="1.6" fill="#222" />
      <circle cx="45" cy="35" r="2.3" fill="#e89b86" />
      <path d="M31 23c2-14 12-21 24-19 7 1 12 7 15 14-5-3-8-3-10 0l-4 5z" fill="#c8102e" />
      <rect x="29" y="20" width="32" height="7" rx="3.5" fill="#fff" />
      <circle cx="70" cy="19" r="4.5" fill="#fff" />
    </svg>
  );
}

function GiftBox() {
  return (
    <svg className="absolute bottom-0 right-4" viewBox="0 0 100 100" width="100" height="100">
      <defs>
        <radialGradient id="xg-glow-g">
          <stop offset="0" stopColor="#fff6c8" stopOpacity=".95" />
          <stop offset=".45" stopColor="#f4c752" stopOpacity=".55" />
          <stop offset="1" stopColor="#f4c752" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="xg-glow"><circle cx="50" cy="40" r="34" fill="url(#xg-glow-g)" /></g>
      <rect x="16" y="50" width="68" height="48" rx="4" fill="#c8102e" />
      <rect x="45" y="50" width="10" height="48" fill="#f4c752" />
      <g className="xg-lid">
        <rect x="11" y="38" width="78" height="14" rx="3" fill="#e0253f" />
        <rect x="45" y="38" width="10" height="14" fill="#f4c752" />
        <path d="M50 38c-12-14-26-6-14 0M50 38c12-14 26-6 14 0" stroke="#f4c752" strokeWidth="4" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  );
}

const XG_CSS = `
.xg-card { animation: xgPop 380ms cubic-bezier(0.16,1,0.3,1); }
.xg-flake { position: absolute; top: -20px; display: block; line-height: 1; animation-name: xgFall; animation-timing-function: linear; animation-fill-mode: forwards; }
.xg-lid { transform-box: fill-box; transform-origin: 0% 100%; animation: xgLid 700ms 450ms cubic-bezier(.3,1.5,.5,1) both; }
.xg-glow { transform-box: fill-box; transform-origin: center; animation: xgGlow 900ms 600ms ease-out both; }
.xg-santa { animation: xgSantaIn 500ms 100ms cubic-bezier(.2,.8,.2,1) both; }
.xg-santa-arm { transform-box: view-box; transform-origin: 66px 66px; animation: xgWave 900ms 600ms ease-in-out 2; }
.xg-still .xg-card, .xg-still .xg-lid, .xg-still .xg-glow, .xg-still .xg-santa, .xg-still .xg-santa-arm { animation: none; }
@media (prefers-reduced-motion: reduce) { .xg-root * { animation: none !important; } }
@keyframes xgPop { from { opacity: 0; transform: translateY(12px) scale(0.95); } to { opacity: 1; transform: none; } }
@keyframes xgFall { 0% { transform: translateY(0) rotate(0); opacity: 1; } 100% { transform: translateY(85vh) rotate(240deg); opacity: 0; } }
@keyframes xgLid { from { transform: none; } to { transform: translate(-6px, -20px) rotate(-24deg); } }
@keyframes xgGlow { from { opacity: 0; transform: scale(.4); } to { opacity: 1; transform: scale(1); } }
@keyframes xgSantaIn { from { opacity: 0; transform: translateX(-24px); } to { opacity: 1; transform: none; } }
@keyframes xgWave { 0%,100% { transform: rotate(0); } 50% { transform: rotate(-18deg); } }
`;
