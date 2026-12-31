'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { errorMessage } from '@/components/staff/sales/types';
import type { Undo } from './CompanyEventPopup';

export type SnackMessage = { text: string; undo?: Undo };
const SHOWN_MS = 12_000;

/** "Saved" and "Cancelled · Undo", at the bottom of the screen. It waits while the pointer or the keyboard is on it. */
export default function Snack({ message, onDone }: { message: SnackMessage | null; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!message || held || busy) return undefined;
    const timer = setTimeout(() => onDone(''), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [message, held, busy, onDone]);
  const undo = async () => {
    if (!message?.undo || busy) return;
    setBusy(true);
    try { onDone((await message.undo()).outcome === 'saved' ? 'Undone.' : 'Nothing to undo.'); }
    catch (e) { onDone(errorMessage(e, 'Could not undo. Check your internet.')); }
    finally { setBusy(false); setHeld(false); }
  };
  return (
    <div className={message ? 'pointer-events-none fixed inset-x-3 bottom-24 z-40 flex justify-center sm:bottom-6' : 'sr-only'}>
      {/* Only the message takes clicks, not the strip it sits in. The live region stays in the page, or a screen reader misses the first message. */}
      <div onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
        className={message ? 'pointer-events-auto flex max-w-full items-center gap-3 rounded-lg bg-[#1f2937] px-4 py-2.5 text-sm text-[#ffffff] shadow-xl' : ''}>
        <p role="status" className="min-w-0 break-words">{message?.text}</p>
        {message?.undo && <button type="button" disabled={busy} onClick={undo} className="shrink-0 rounded px-2 py-1 font-semibold text-[#86efac] hover:bg-[#374151] disabled:opacity-60">Undo</button>}
        {message && <button type="button" aria-label="Close message" onClick={() => onDone('')} className="-mr-1 shrink-0 rounded p-1 hover:bg-[#374151]"><X aria-hidden className="h-4 w-4" /></button>}
      </div>
    </div>
  );
}
