/**
 * Plain logic for "Sign in with Apple" (no native imports, so it runs under `npm test`).
 * The native part is ./appleSignIn.ts.
 */

/** iOS's code when the customer closes the Apple sheet. */
export const APPLE_CANCEL_CODE = 'ERR_REQUEST_CANCELED';

/** Backing out of Apple is a choice, not a failure: no red message. */
export function isAppleCancel(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === APPLE_CANCEL_CODE;
}

/** The server's refusal codes (POST /auth/apple/app), in plain words. */
export function appleErrorMessage(code: string | undefined, serverMessage?: string): string {
  switch (code) {
    case 'NO_EMAIL':
      return 'Apple did not share an email address. Please sign in with email or Google instead.';
    case 'ALREADY_LINKED':
      return 'This email is already linked to a different Apple ID. Please sign in with your email instead.';
    case 'NOT_ALLOWED':
      return 'This account cannot sign in here. Please contact us.';
    case 'UNAVAILABLE':
      return 'Apple sign-in is not available right now. Please try again in a moment.';
    default:
      return serverMessage || 'Apple sign-in did not finish. Please try again.';
  }
}

/** "First Last" pieces iOS gives on the first sign-in only; nulls dropped. */
export function applePersonName(fullName: { givenName?: string | null; familyName?: string | null } | null | undefined) {
  if (!fullName) return undefined;
  const givenName = fullName.givenName?.trim() || undefined;
  const familyName = fullName.familyName?.trim() || undefined;
  return givenName || familyName ? { givenName, familyName } : undefined;
}
