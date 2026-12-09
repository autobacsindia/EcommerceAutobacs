/**
 * Links that open the app from outside. The only one that is not a screen is
 * the Google sign-in return (rvworkspace://auth/google?code=…): the sign-in
 * screen reads it from the browser sheet itself, so the router must not try to
 * open it as a page ("Unmatched route"). It goes home instead — which is the
 * sign-in screen while signed out. The code is never kept in a route.
 */
import { GOOGLE_RETURN_PATH } from '../src/lib/googleSignIn';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    const clean = path.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/+/, '');
    if (clean === GOOGLE_RETURN_PATH || clean.startsWith(`${GOOGLE_RETURN_PATH}?`)) return '/';
    return path;
  } catch {
    return '/';
  }
}
