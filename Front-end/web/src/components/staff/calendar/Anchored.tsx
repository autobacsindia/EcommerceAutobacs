'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const WIDTH = 448;
const GAP = 8;

/** Beside the thing that was clicked: right of it, else left, else over it; always fully on screen. */
export function placeBeside(anchor: { left: number; right: number; top: number }, box: { width: number; height: number }, screen: { width: number; height: number }) {
  const right = anchor.right + GAP;
  const left = anchor.left - GAP - box.width;
  const wanted = right + box.width + GAP <= screen.width ? right : left >= GAP ? left : (anchor.left + anchor.right - box.width) / 2;
  const keep = (at: number, size: number, room: number) => Math.max(GAP, Math.min(at, room - size - GAP));
  return { left: keep(wanted, box.width, screen.width), top: keep(anchor.top, box.height, screen.height) };
}

/** A window beside `anchor`, over a page that stays readable. A click outside or Escape closes it. */
export default function Anchored({ anchor, label, onClose, children }: { anchor: DOMRect; label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    // Its height changes: an event loads, the form opens.
    const place = () => setAt(placeBeside(anchor, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
    place();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    watch?.observe(el);
    window.addEventListener('resize', place);
    return () => { watch?.disconnect(); window.removeEventListener('resize', place); };
  }, [anchor]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // On <body> with the panel's theme classes, like the centred window (tasks/Overlays.tsx).
  return createPortal(
    <div className="panel-theme admin-panel tk-theme !bg-transparent fixed inset-0 z-50">
      <div className="absolute inset-0" onClick={onClose} aria-hidden />
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} style={{ width: WIDTH, maxWidth: 'calc(100vw - 16px)', left: at?.left ?? 0, top: at?.top ?? 0, opacity: at ? 1 : 0 }}
        className="absolute rounded-2xl border border-gray-200 bg-white shadow-2xl">{children}</div>
    </div>,
    document.body,
  );
}
