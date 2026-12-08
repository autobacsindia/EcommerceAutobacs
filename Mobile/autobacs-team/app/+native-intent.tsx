/**
 * Links that open the app but are not screens. The Google sign-in return
 * (`autobacsteam://auth/google?code=…`) is read by the sign-in screen itself;
 * without this the router would look for a screen called "auth/google".
 */
import { isGoogleReturnPath } from '../src/auth/googleLink';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return isGoogleReturnPath(path) ? '/login' : path;
}
