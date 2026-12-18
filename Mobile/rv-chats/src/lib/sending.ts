/**
 * Why a send failed, and whether trying again by itself can help.
 * Pure — tests/sending.test.ts.
 */
import { ApiError, errorMessage } from '../api/http';

/**
 * A refusal the server will repeat (file too big, the quoted message is gone,
 * not allowed to @all): show its sentence and do not resend it automatically.
 * No network, a timeout, "too many requests" and server faults are worth
 * another go, so they return null and the message resends when back online.
 */
export function refusalReason(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  if (err.transient || err.status === 401 || err.status === 408) return null;
  if (err.status < 400 || err.status >= 500) return null;
  return errorMessage(err);
}

/** The longest message the box accepts (the server's own limit). */
export const MAX_TEXT = 20000;

/**
 * What the message box's round button does right now.
 *
 * `ready` is false while the chat's messages have not loaded (or failed to):
 * a send then has nowhere to show its "sending" / "Tap to try again" bubble,
 * and the box has already let go of the draft, so a failed send would vanish
 * without trace. Until then the words stay in the box and Send waits.
 */
export function sendButton(ready: boolean, text: string, fileCount: number, hasVoice: boolean): 'send' | 'disabled' | 'mic' {
  const body = text.trim();
  if (hasVoice && ready && !text.length && fileCount === 0) return 'mic';
  return ready && (!!body || fileCount > 0) && text.length <= MAX_TEXT ? 'send' : 'disabled';
}
