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
