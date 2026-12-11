'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import HelpBot from '@/components/help/HelpBot';
import { loadOptionalChunk } from '@/lib/loadOptionalChunk';
import { getRexaStatus } from './rexaApi';
import { setRexaAvailability, useRexaAvailability, getRexaAvailability } from './rexaAvailability';

/**
 * The one help slot in the root layout: Rexa (the AI assistant) when the server
 * says she is on, otherwise the FAQ help bot exactly as before.
 *
 * No cost to the first paint: the status call waits for the page to go idle or
 * for the first tap/scroll/keypress, and Rexa's code is its own chunk that only
 * downloads when she is on. Nothing renders before the answer, and both
 * launchers are `position: fixed`, so there is no layout shift. The answer is
 * remembered for the tab, so later pages show the right launcher at once.
 *
 * Root layout = above every error boundary: if Rexa's chunk fails to download,
 * the page carries on without her (lib/loadOptionalChunk.ts).
 */
const RexaChat = dynamic(
  loadOptionalChunk(() => import('./RexaChat'), {
    onGiveUp: (err) => console.warn('[rexa] chunk failed to load; continuing without the chat', err),
  }),
  { ssr: false },
);

const INTERACTIONS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;

/** Runs `fn` once: on the first interaction or when the browser is idle, whichever is first. */
export function whenIdleOrInteract(fn: () => void, timeoutMs = 3500): () => void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    cleanup();
    fn();
  };
  const hasIdle = typeof window.requestIdleCallback === 'function';
  const idleId = hasIdle ? window.requestIdleCallback(run, { timeout: timeoutMs }) : undefined;
  const timer = hasIdle ? undefined : setTimeout(run, 1500);
  INTERACTIONS.forEach((e) => window.addEventListener(e, run, { once: true, passive: true }));
  function cleanup() {
    if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
    if (timer) clearTimeout(timer);
    INTERACTIONS.forEach((e) => window.removeEventListener(e, run));
  }
  return () => { done = true; cleanup(); };
}

export default function AssistantSlot() {
  const availability = useRexaAvailability();

  useEffect(() => {
    if (getRexaAvailability() !== 'unknown') return undefined;
    const ctrl = new AbortController();
    const cancel = whenIdleOrInteract(() => {
      getRexaStatus(ctrl.signal)
        .then((s) => setRexaAvailability(s.enabled ? 'on' : 'off'))
        .catch(() => { if (!ctrl.signal.aborted) setRexaAvailability('off'); });
    });
    return () => { cancel(); ctrl.abort(); };
  }, []);

  if (availability === 'on') return <RexaChat />;
  if (availability === 'off') return <HelpBot />;
  return null;
}
