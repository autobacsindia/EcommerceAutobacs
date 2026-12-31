/**
 * Keeps the floating "Contact us" button off the buttons that sell.
 *
 * Two things on a product page own the phone screen's bottom edge, and the
 * floating button must never sit on either:
 *
 *  - the sticky buy bar (StickyCartBar) — it reports its live height here, and
 *    the button lifts that far (0 when the bar is hidden, and on desktop where
 *    the bar is `md:hidden` and measures 0);
 *  - the in-page Add to cart / Buy now / wishlist block (BuyBox) — it reports
 *    whether it is on screen, and the button steps aside while it is.
 *
 * A tiny external store rather than context: the reporters and the button live
 * in different trees (product page vs root layout), and neither should re-render
 * the other's parents. Server snapshot is "nothing to avoid", so SSR and the
 * first client render agree and the button paints where it always did.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

export interface FloatingClearance {
  /** Height in px of the sticky buy bar while it is showing, else 0. */
  buyBarHeight: number;
  /** True while any buy-button block is on screen. */
  buyButtonsInView: boolean;
}

const NOTHING: FloatingClearance = { buyBarHeight: 0, buyButtonsInView: false };

let state: FloatingClearance = NOTHING;
const listeners = new Set<() => void>();
const blockersInView = new Set<object>();

function emit(next: FloatingClearance) {
  if (next.buyBarHeight === state.buyBarHeight && next.buyButtonsInView === state.buyButtonsInView) return;
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setBuyBarHeight(px: number): void {
  emit({ ...state, buyBarHeight: Math.max(0, Math.round(px)) });
}

export function setBuyButtonsInView(token: object, inView: boolean): void {
  if (inView) blockersInView.add(token);
  else blockersInView.delete(token);
  emit({ ...state, buyButtonsInView: blockersInView.size > 0 });
}

/** Test-only: back to a clean page. */
export function resetFloatingClearance(): void {
  blockersInView.clear();
  emit(NOTHING);
}

export function useFloatingClearance(): FloatingClearance {
  return useSyncExternalStore(subscribe, () => state, () => NOTHING);
}

/**
 * Put on the element holding Add to cart / Buy now / wishlist: while any of it
 * is on screen the floating Contact button steps aside.
 */
export function useKeepFloatingButtonsClear<T extends Element>(): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const token = {};
    const io = new IntersectionObserver(([entry]) => setBuyButtonsInView(token, !!entry?.isIntersecting));
    io.observe(el);
    return () => {
      io.disconnect();
      setBuyButtonsInView(token, false);
    };
  }, []);
  return ref;
}

/**
 * Put on the sticky buy bar: reports its rendered height (it grows a line in a
 * sale) so the Contact button sits just above it. `shown` is the bar's own
 * visibility flag (it renders nothing while hidden); reports 0 when hidden.
 */
export function useReportBuyBarHeight<T extends HTMLElement>(shown: boolean): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    setBuyBarHeight(el.offsetHeight);
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => setBuyBarHeight(el.offsetHeight));
      ro.observe(el);
    }
    return () => {
      ro?.disconnect();
      setBuyBarHeight(0);
    };
  }, [shown]);
  return ref;
}

/** What a floating control must never sit on: form fields, their submit button, and anything marked. */
export const KEEP_CLEAR = [
  'main form input:not([type="hidden"])',
  'main form select',
  'main form textarea',
  'main form button[type="submit"]',
  '[data-keep-clear]',
].join(',');

/**
 * Put on a floating control: true while it would sit on a form, so it can fade
 * out and let the shopper reach the field, then come back when the form has
 * scrolled past. The control keeps its place in the layout while faded, so its
 * own position stays measurable and nothing shifts.
 *
 * An IntersectionObserver whose root is cut down to the control's own rectangle
 * does the work: no scroll listener. Forms that appear later (a step, a popup, a
 * client navigation) are picked up by a debounced MutationObserver.
 * `moveKey` is anything that moves the control: its zone is measured again.
 */
export function useStepAside<T extends HTMLElement>(ref: RefObject<T | null>, moveKey: unknown): boolean {
  const [aside, setAside] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    let io: IntersectionObserver | undefined;
    let watched: Element[] = [];
    let watchedFrom: T | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let remeasure = false;

    const watch = () => {
      const el = ref.current;
      const force = remeasure || el !== watchedFrom;
      remeasure = false;
      watchedFrom = el;
      const targets = [...document.querySelectorAll(KEEP_CLEAR)].filter((t) => !el?.contains(t));
      if (!force && targets.length === watched.length && targets.every((t, i) => t === watched[i])) return;
      io?.disconnect();
      watched = targets;
      const zone = el?.getBoundingClientRect();
      // Nothing to avoid, or the control is not drawn at this width (display: none).
      if (!zone || !zone.width || !targets.length) { setAside(false); return; }
      const { clientWidth: w, clientHeight: h } = document.documentElement;
      const inset = [zone.top, w - zone.right, h - zone.bottom, zone.left].map((px) => `${-Math.max(0, Math.floor(px))}px`).join(' ');
      const covered = new Set<Element>();
      io = new IntersectionObserver((entries) => {
        entries.forEach((e) => (e.isIntersecting ? covered.add(e.target) : covered.delete(e.target)));
        setAside(covered.size > 0);
      }, { rootMargin: inset });
      targets.forEach((t) => io!.observe(t));
    };
    const later = (moved: boolean) => { remeasure ||= moved; clearTimeout(timer); timer = setTimeout(watch, 250); };

    watch();
    later(true); // once more when a lift or slide has finished moving it
    const mo = new MutationObserver(() => later(false));
    mo.observe(document.body, { childList: true, subtree: true });
    const onResize = () => later(true);
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(timer);
      io?.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [ref, moveKey]);
  return aside;
}

/** Classes for a control that is stepping aside: invisible, untappable, out of the tab order. */
export const ASIDE = 'pointer-events-none invisible opacity-0';
