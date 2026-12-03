'use client';

import { useEffect, useRef } from 'react';

/**
 * "Open this list on that item" — the target side of the links in lib/entityLinks.ts
 * (`?focus=<id>`). The list marks each row with `data-focus-id`; once the focused
 * row is on screen it is scrolled into view, once, and the caller rings it with
 * FOCUS_RING. Ids are database ids, so anything else in `focus` is ignored.
 */
export const FOCUS_RING = 'ring-2 ring-blue-500 ring-offset-2';

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The usable focus id from an address value, or '' (missing, blank or not an id). */
export function cleanFocusId(value: string | null | undefined): string {
  const id = (value ?? '').trim();
  return SAFE_ID.test(id) ? id : '';
}

/** Scrolls `[data-focus-id=id]` into view the first time `present` is true for that id. */
export function useScrollToFocus(id: string, present: boolean): void {
  const done = useRef('');
  useEffect(() => {
    if (!id || !present || done.current === id || !SAFE_ID.test(id)) return;
    const el = document.querySelector(`[data-focus-id="${id}"]`);
    if (!el) return;
    done.current = id;
    // jsdom (tests) and very old browsers have no scrollIntoView.
    if (typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [id, present]);
}
