'use client';

/**
 * The one "it is done" message for the staff and admin panels (owner, 2026-12-30:
 * "a detailed notification explaining exactly what happened").
 *
 *   title   what happened, and to which order / payment / person
 *   detail  the facts worth checking (amount, who, the reason given)
 *   next    what happens now, or who acts next
 *
 * `showActionMessage` puts it on the app's existing <Toaster> (app/layout.tsx), not
 * beside the button, so it stays when the row or dialog that caused it is gone.
 *
 * Rules for callers:
 *   - call it from the success path only, after the server has answered;
 *   - `id` names the record ("payment:<id>"), so a double click, a retry or the next
 *     step on the same record replaces its message instead of adding another;
 *   - promise an email or alert only when the server really sends one;
 *   - never a bank account, UTR, salary figure or other private detail.
 */
import { CheckCircle2, TriangleAlert, X } from 'lucide-react';
import toast from 'react-hot-toast';

export type ActionMessageInput = {
  id: string;
  title: string;
  detail?: string;
  next?: string;
  /** 'warning': the action was saved but something in it did not work, so no green tick. */
  tone?: 'success' | 'warning';
};

/** Long enough to read three short lines; it also waits while the pointer is on it. */
export const ACTION_MESSAGE_MS = 15_000;
/** More than this at once would cover a phone's screen: the oldest goes. */
export const MAX_ACTION_MESSAGES = 3;

export function ActionMessageCard({ title, detail, next, tone = 'success', visible = true, onClose }: Omit<ActionMessageInput, 'id'> & {
  visible?: boolean;
  onClose: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`flex w-[calc(100vw-2rem)] max-w-md items-start gap-3 rounded-xl border border-gray-300 bg-white p-4 text-sm shadow-xl transition-opacity duration-200 motion-reduce:transition-none ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
    >
      {tone === 'warning'
        ? <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
        : <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />}
      <div className="min-w-0 flex-1 space-y-1 break-words">
        <p className="font-semibold text-gray-900">{title}</p>
        {detail && <p className="text-gray-700">{detail}</p>}
        {next && <p className="text-gray-700"><span className="font-medium text-gray-900">Next:</span> {next}</p>}
      </div>
      <button type="button" onClick={onClose} aria-label="Close message"
        className="-m-1.5 shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Ids on screen, oldest first. */
let shown: string[] = [];

export function showActionMessage({ id, title, detail, next, tone }: ActionMessageInput): void {
  const toastId = `action:${id}`;
  shown = [...shown.filter((x) => x !== toastId), toastId];
  while (shown.length > MAX_ACTION_MESSAGES) toast.dismiss(shown.shift());
  toast.custom(
    (t) => <ActionMessageCard title={title} detail={detail} next={next} tone={tone} visible={t.visible} onClose={() => toast.dismiss(t.id)} />,
    // Centred: at the right it would cover the close button of the side drawers.
    { id: toastId, duration: ACTION_MESSAGE_MS, position: 'top-center' },
  );
}

/** A reason somebody typed, quoted and kept short. Its last full stop goes: the sentence around it has one. */
export function quoted(reason: string, max = 160): string {
  const t = reason.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  return t ? `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”` : '';
}
