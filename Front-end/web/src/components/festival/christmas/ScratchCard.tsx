'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Cart "scratch card": a snowy card the customer scratches (finger or mouse drag
 * on a canvas) to reveal the Christmas gift — ₹0 delivery fees. Pure decoration
 * in front of the existing "Apply Christmas offer" button:
 *
 * - It computes nothing and applies nothing. The words are fixed; the card is
 *   shown only when the SERVER quote says the offer is available, and the fee is
 *   still waived only by the server after Apply (useDeliveryFeeOffer).
 * - Never a gate: "Tap to reveal" (keyboard/screen readers) and "Skip" go
 *   straight to the Apply button. No canvas support → the buttons alone.
 * - Lazy chunk, Christmas cart only. The reveal's small sparkle is CSS and is
 *   off under reduced motion; scratching itself only moves when the user moves.
 */

/** Share of the frost scratched away that counts as revealed. */
export const REVEAL_AT = 0.45;
/** Hold the revealed prize this long before handing over to the Apply button. */
export const HANDOVER_MS = 900;
const BRUSH = 30;

/** Fraction of fully-transparent samples in RGBA data (every `stride`-th pixel). */
export function clearedFraction(data: Uint8ClampedArray, stride = 8): number {
  let clear = 0;
  let total = 0;
  for (let i = 3; i < data.length; i += 4 * stride) {
    total += 1;
    if (data[i] === 0) clear += 1;
  }
  return total ? clear / total : 0;
}

function paintFrost(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#dfe9f5');
  g.addColorStop(0.5, '#f8fbff');
  g.addColorStop(1, '#c9d8ea');
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Snowflakes: fixed pattern (no Math.random → the same card every time).
  ctx.fillStyle = 'rgba(160, 186, 216, 0.55)';
  for (let i = 0; i < 46; i += 1) {
    const x = ((i * 73) % 100) / 100 * w;
    const y = ((i * 41) % 100) / 100 * h;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 + (i % 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#4c6688';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Shrink the line until it fits the card (phones are ~300px wide).
  const line = 'Scratch here for your Christmas gift';
  let size = 18;
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  while (size > 11 && ctx.measureText(line).width > w * 0.88) {
    size -= 1;
    ctx.font = `800 ${size}px system-ui, sans-serif`;
  }
  ctx.fillText(line, w / 2, h / 2);
}

export default function ScratchCard({ onReveal }: { onReveal: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canScratch, setCanScratch] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const revealedRef = useRef(false);
  const handedRef = useRef(false);
  const handOver = () => {
    if (handedRef.current) return;
    handedRef.current = true;
    onReveal();
  };

  const reveal = (immediate = false) => {
    if (revealedRef.current) return;
    revealedRef.current = true;
    setRevealed(true);
    if (immediate) handOver();
  };

  // Hand over to the Apply button a beat after the prize shows.
  useEffect(() => {
    if (!revealed) return;
    const t = window.setTimeout(handOver, HANDOVER_MS);
    return () => window.clearTimeout(t);
    // handOver is ref-guarded; re-running on its identity would only re-arm the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return; // no canvas: the buttons still reveal
    const c = ctx;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    c.scale(dpr, dpr);
    paintFrost(c, w, h);
    setCanScratch(true);

    let last: { x: number; y: number } | null = null;
    let moves = 0;
    const at = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const scratch = (p: { x: number; y: number }) => {
      c.globalCompositeOperation = 'destination-out';
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.lineWidth = BRUSH;
      c.beginPath();
      c.moveTo(last?.x ?? p.x, last?.y ?? p.y);
      c.lineTo(p.x, p.y);
      c.stroke();
      last = p;
      moves += 1;
      if (moves % 6 === 0) {
        try {
          const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
          if (clearedFraction(data) >= REVEAL_AT) reveal();
        } catch {
          /* tainted/unsupported — the buttons still work */
        }
      }
    };
    const down = (e: PointerEvent) => {
      if (revealedRef.current) return;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* old browsers */ }
      last = null;
      scratch(at(e));
    };
    const move = (e: PointerEvent) => {
      if (revealedRef.current || !canvas.hasPointerCapture?.(e.pointerId)) return;
      scratch(at(e));
    };
    const up = () => { last = null; };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    return () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    };
    // reveal is stable in effect (ref-guarded); paint once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className={`xsc${revealed ? ' xsc-open' : ''}`} data-testid="xmas-scratch-card" role="group" aria-label="Christmas scratch card">
      <style>{XSC_CSS}</style>
      <div className="xsc-face">
        <div className="xsc-prize" aria-live="polite">
          <span className="xsc-gift" aria-hidden="true">🎁</span>
          <span>
            <b className="xsc-big">₹0 delivery fees</b>
            <span className="xsc-small">{revealed ? 'Your Christmas gift — tap Apply to claim it' : 'Your Christmas gift is under the snow'}</span>
          </span>
          <span className="xsc-spark xsc-spark-1" aria-hidden="true" />
          <span className="xsc-spark xsc-spark-2" aria-hidden="true" />
        </div>
        <canvas ref={canvasRef} className="xsc-frost" aria-hidden="true" style={{ visibility: canScratch ? 'visible' : 'hidden' }} />
        {!canScratch && !revealed && (
          <div className="xsc-plain" aria-hidden="true">❄ Your Christmas gift is waiting ❄</div>
        )}
      </div>
      {!revealed && (
        <div className="xsc-actions">
          <button type="button" className="xsc-btn" onClick={() => reveal()} data-testid="xmas-scratch-reveal">
            Tap to reveal
          </button>
          <button type="button" className="xsc-skip" onClick={() => reveal(true)} data-testid="xmas-scratch-skip">
            Skip, just apply
          </button>
        </div>
      )}
    </div>
  );
}

const XSC_CSS = `
.xsc { margin-top: 8px; border-radius: 12px; padding: 6px; background: linear-gradient(135deg, #0b6b3a, #c8102e); box-shadow: 0 6px 18px rgba(200, 16, 46, 0.18); }
.xsc-face { position: relative; height: 92px; border-radius: 8px; overflow: hidden; background: #fffaf0; }
.xsc-prize { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 12px; padding: 0 14px; color: #0b5a31; text-align: left; }
.xsc-gift { font-size: 34px; line-height: 1; }
.xsc-big { display: block; font-size: clamp(18px, 5.4vw, 22px); font-weight: 900; color: #c8102e; letter-spacing: -0.01em; }
.xsc-small { display: block; font-size: 12px; font-weight: 600; color: #3f5b4a; }
.xsc-frost, .xsc-plain { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; transition: opacity 0.45s ease; }
.xsc-plain { display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #dfe9f5, #f8fbff 50%, #c9d8ea); color: #4c6688; font-weight: 800; font-size: 14px; }
.xsc-open .xsc-frost, .xsc-open .xsc-plain { opacity: 0; pointer-events: none; }
.xsc-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 4px 0; }
.xsc-btn { white-space: nowrap; border-radius: 999px; background: #fff; color: #c8102e; font-weight: 800; font-size: 13px; padding: 6px 14px; border: 2px solid #f4c752; }
.xsc-skip { white-space: nowrap; color: #fff; font-size: 12px; font-weight: 600; text-decoration: underline; background: none; border: 0; padding: 6px 4px; }
.xsc-btn:focus-visible, .xsc-skip:focus-visible { outline: 3px solid #f4c752; outline-offset: 2px; }
.xsc-spark { position: absolute; width: 18px; height: 18px; opacity: 0; transform: translate(-50%, -50%);
  background: radial-gradient(circle, #fff 0 15%, transparent 18%), linear-gradient(90deg, transparent 42%, #f4c752 50%, transparent 58%), linear-gradient(0deg, transparent 42%, #f4c752 50%, transparent 58%); }
.xsc-spark-1 { left: 18%; top: 28%; } .xsc-spark-2 { left: 84%; top: 70%; }
@media (prefers-reduced-motion: no-preference) {
  .xsc-open .xsc-gift { animation: xsc-hop 0.6s ease-out; }
  .xsc-open .xsc-spark { animation: xsc-spark 0.9s ease-in-out 2; }
  .xsc-open .xsc-spark-2 { animation-delay: 0.25s; }
}
@media (prefers-reduced-motion: reduce) { .xsc-frost, .xsc-plain { transition: none; } }
@keyframes xsc-hop { 0% { transform: scale(0.6); } 60% { transform: scale(1.25) rotate(-8deg); } 100% { transform: none; } }
@keyframes xsc-spark { 0%, 100% { opacity: 0; transform: translate(-50%, -50%) scale(0.4); } 50% { opacity: 1; transform: translate(-50%, -50%) scale(1.1) rotate(45deg); } }
`;
