/**
 * Links from the app to the company website. The address comes from app.json
 * (`extra.webUrl`), never a hard-coded host in a screen.
 */
import Constants from 'expo-constants';

/** The website address, without a trailing slash; '' when it is not set or not https. */
export function webBase(raw: unknown = (Constants.expoConfig?.extra as { webUrl?: string } | undefined)?.webUrl): string {
  const url = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  return /^https:\/\/[^\s/]+$/.test(url) ? url : '';
}

/**
 * Where someone with an EMAIL login sets a new password. Company username
 * logins have no reset page: HR or the team head resets those.
 */
export function forgotPasswordUrl(base: string = webBase()): string | null {
  return base ? `${base}/forgot-password` : null;
}
