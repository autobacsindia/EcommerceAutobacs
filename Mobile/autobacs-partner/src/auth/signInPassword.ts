/**
 * The password typed on the sign-in screen, held IN MEMORY ONLY so the
 * "Choose your password" screen (procurement-made login) does not ask for the
 * temporary password a second time. The server still checks it: we just send
 * what the supplier already typed.
 *
 * Never written to storage. Gone when the app closes, on sign-out, and once the
 * new password is saved. If it is gone (app was closed in between), the screen
 * falls back to asking for the temporary password.
 */
let held: { email: string; password: string } | null = null;

export function rememberSignInPassword(email: string, password: string): void {
  held = password ? { email: email.trim().toLowerCase(), password } : null;
}

/** The held password, only if it belongs to this account's email. */
export function signInPasswordFor(email: string | undefined | null): string | null {
  if (!held || !email) return null;
  return held.email === email.trim().toLowerCase() ? held.password : null;
}

export function forgetSignInPassword(): void {
  held = null;
}
