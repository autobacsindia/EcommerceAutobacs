/**
 * The URL parameters the sign-in and sign-up screens understand, as the server
 * page hands them to the client form.
 *
 * They are passed RAW. The form still sanitises each one exactly as before
 * (`safeInternalPath` for `redirect`, `getOffer` for `offer`, a fixed message map
 * for `reason`) — these arrive from a URL anyone can type, so nothing here is
 * trusted or echoed.
 */
export interface AuthPageParams {
  reason?: string;
  redirect?: string;
  offer?: string;
  /** A code the backend's Google/Facebook callback sends back, e.g. `social_email_unverified`. */
  error?: string;
}

type RawSearchParams = Record<string, string | string[] | undefined>;

/** `?a=1&a=2` reaches a page as an array; the forms read the first value, as `URLSearchParams.get` did. */
function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v !== '' ? v : undefined;
}

export function pickAuthPageParams(raw: RawSearchParams | undefined): AuthPageParams {
  return {
    reason: first(raw?.reason),
    redirect: first(raw?.redirect),
    offer: first(raw?.offer),
    error: first(raw?.error),
  };
}

/**
 * What to show for each `?error=` code the Google/Facebook sign-in callbacks
 * redirect back with (routes/auth.js). Fixed text only: the callback also sends a
 * `message` parameter, but anyone can type a URL, so it is never shown — a crafted
 * link must not be able to put words like "call this number" on our sign-in page.
 */
const SOCIAL_LOGIN_ERRORS: Record<string, string> = {
  google_cancelled: 'Google sign-in was cancelled. Please try again.',
  facebook_cancelled: 'Facebook sign-in was cancelled. Please try again.',
  facebook_no_email:
    'Facebook did not share an email address. Please sign in with your email or Google instead.',
  social_email_unverified:
    'An account with this email already exists. Please sign in with your email and password.',
  social_staff_not_allowed:
    'Staff accounts must sign in with Google (verified email) or their email and password.',
  social_account_blocked: 'This account can no longer sign in. Please contact your manager.',
};

const GENERIC_SOCIAL_LOGIN_ERROR = "Sign-in didn't complete. Please try again.";

/** The banner text for an `?error=` code, or null when there is no code. */
export function socialLoginErrorMessage(code: string | undefined): string | null {
  if (!code) return null;
  return Object.prototype.hasOwnProperty.call(SOCIAL_LOGIN_ERRORS, code)
    ? SOCIAL_LOGIN_ERRORS[code]
    : GENERIC_SOCIAL_LOGIN_ERROR;
}
