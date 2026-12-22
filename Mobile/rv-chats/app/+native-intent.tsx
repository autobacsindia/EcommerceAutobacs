/**
 * Links that open the app but are not screens.
 *   rvchats://auth/google?code=…  the Google sign-in return, read by the sign-in screen itself.
 *   rvchats://expo-sharing        something shared from another app: useShareIn opens "Send to…"
 *                                 once someone is signed in and the app is unlocked, so here
 *                                 the app only starts normally, or stays where it is.
 */
import { isGoogleReturnPath } from '../src/auth/googleLink';
import { isSharePath } from '../src/share/shared';

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (isSharePath(path)) return initial ? '/' : null;
  return isGoogleReturnPath(path) ? '/login' : path;
}
