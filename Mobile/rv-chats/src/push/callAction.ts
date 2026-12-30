/**
 * "Answer" / "Decline" pressed on the incoming-call notification.
 *
 * The button can be pressed while the app is closed: the app then starts, and
 * only a moment later learns about the ringing call (GET /chat/calls/live). So
 * the press is parked here, and the call screen acts on it once that same call
 * is ringing on screen. A press is good for one call and expires with the ring,
 * so a stale press can never answer a later call. Pure — tests/callAction.test.ts.
 */
export type CallAction = 'answer' | 'decline';

/** The notification's button ids (the 'call' category, registered in ./push.ts). */
export const CALL_CATEGORY = 'call';
export const ANSWER_ACTION = 'answer';
export const DECLINE_ACTION = 'decline';

/** A ring lasts 30 s on the server; allow for a slow cold start on a cheap phone. */
export const PENDING_MS = 45_000;

const ID = /^[a-f\d]{24}$/i;

export function actionOf(actionIdentifier: string | null | undefined): CallAction | null {
  if (actionIdentifier === ANSWER_ACTION) return 'answer';
  if (actionIdentifier === DECLINE_ACTION) return 'decline';
  return null;
}

export function createPendingCallAction(now: () => number = Date.now) {
  let pending: { callId: string; action: CallAction; at: number } | null = null;
  const listeners = new Set<() => void>();
  return {
    set(callId: unknown, action: CallAction | null): void {
      if (!action || typeof callId !== 'string' || !ID.test(callId)) return;
      pending = { callId, action, at: now() };
      // The call may already be ringing on screen (the app was open): tell it now.
      listeners.forEach((l) => l());
    },
    /** Called after every press is parked; returns the unsubscribe. */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Is a press waiting for this call? (Leaves it in place.) */
    has(callId: string, action: CallAction): boolean {
      return !!pending && pending.callId === callId && pending.action === action && now() - pending.at <= PENDING_MS;
    },
    /** The press for this call, once (then it is gone). */
    take(callId: string | null | undefined): CallAction | null {
      if (!pending || !callId) return null;
      const p = pending;
      if (now() - p.at > PENDING_MS) {
        pending = null;
        return null;
      }
      if (p.callId !== callId) return null;
      pending = null;
      return p.action;
    },
  };
}

export const pendingCallAction = createPendingCallAction();
