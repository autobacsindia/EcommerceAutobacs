'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

const STARTS_AFTER_PX = 5;

/**
 * Dragging with a mouse or a pen. `at` says what lies under the pointer, for the preview; `drop`
 * gets the last of those. Escape lets go without a change. A finger scrolls the page, so on a
 * phone an event is moved with its Edit button, as with the keyboard.
 */
export function useDrag<S>() {
  const [preview, setPreview] = useState<S | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const begin = useCallback((e: ReactPointerEvent, at: (x: number, y: number) => S | null, drop: (last: S) => void) => {
    if (e.button !== 0 || e.pointerType === 'touch' || stop.current) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let last: S | null = null;
    let on = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - x0, ev.clientY - y0) < STARTS_AFTER_PX) return;
      if (!on) document.body.style.userSelect = 'none';
      on = true;
      last = at(ev.clientX, ev.clientY);
      setPreview(last);
    };
    const finish = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', key, true);
      document.body.style.userSelect = '';
      stop.current = null;
      setPreview(null);
    };
    // The browser still sends a click after a drag: it must not open the event.
    const swallow = () => {
      const eat = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
    };
    const up = () => { finish(); if (on) { swallow(); if (last) drop(last); } };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !on) return;
      ev.stopPropagation();
      finish();
      window.addEventListener('pointerup', swallow, { once: true });
    };
    stop.current = finish;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', key, true);
  }, []);
  return { preview, begin };
}

/** The day whose cell or column is under the pointer; with `y` left out, only sideways. */
export function dayAt(root: HTMLElement | null, x: number, y?: number): { day: string; top: number } | null {
  for (const el of root?.querySelectorAll<HTMLElement>('[data-day]') ?? []) {
    const box = el.getBoundingClientRect();
    if (x >= box.left && x < box.right && (y === undefined || (y >= box.top && y < box.bottom))) return { day: el.dataset.day!, top: box.top };
  }
  return null;
}
