'use client';

import { useCallback, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Dialog } from '@/components/tasks/Overlays';
import Anchored from './Anchored';

/** Narrower than this, a pop-up is a centred window. */
const BESIDE_FROM_PX = 768;
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[contenteditable="true"],[tabindex="0"]';

/** The calendar's pop-up: focus goes in, stays in, and returns to what opened it. With `anchor` it opens beside that place on a wide screen. */
export default function Popup({ title, anchor, onClose, children }: { title: string; anchor?: DOMRect | null; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const back = useRef<Element | null>(null);
  if (back.current === null && typeof document !== 'undefined') back.current = document.activeElement;
  useEffect(() => () => { if (back.current instanceof HTMLElement && back.current.isConnected) back.current.focus(); }, []);
  // Dialog mounts its children a moment later (portal), so focus on arrival, not in an effect.
  const setBox = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus();
  }, []);

  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  };

  const beside = !!anchor && typeof window !== 'undefined' && window.innerWidth >= BESIDE_FROM_PX;
  const content = (
      <div ref={setBox} tabIndex={-1} onKeyDown={trap} className="max-h-[84vh] overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl outline-none sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="min-w-0 break-words text-lg font-semibold text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-m-1 rounded-lg p-2 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
  );
  return beside ? <Anchored anchor={anchor} label={title} onClose={onClose}>{content}</Anchored> : <Dialog open seeThrough onClose={onClose} label={title}>{content}</Dialog>;
}

export const BTN = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50';
export const PRIMARY = `${BTN} bg-[#0a6b3b] text-[#ffffff] hover:bg-[#085730]`;
export const PLAIN = `${BTN} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
export const DANGER = `${BTN} border border-red-300 bg-white text-red-700 hover:bg-red-50`;
export const FIELD = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900';
export const LABEL = 'block text-sm font-medium text-gray-800';
export const Problem = ({ children }: { children: ReactNode }) => (children ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{children}</p> : null);
