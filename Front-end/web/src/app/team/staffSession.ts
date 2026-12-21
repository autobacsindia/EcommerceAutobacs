/**
 * The signed-in staff member, re-read from the backend (/auth/me: signature,
 * sessionVersion, role and staff status from the database). Shared by the /team
 * layout, the per-team layouts under it, /hr and /admin. Server-only.
 */

import { cache } from 'react';
import { cookies } from 'next/headers';

export type MeResponse = {
  /** The backend could not answer (down, slow, 5xx, 429): NOT proof that the person is signed out. */
  unavailable?: true;
  success?: boolean;
  user?: {
    id: string;
    name?: string;
    email?: string;
    role?: string;
    staff?: { team: string; teamLabel: string; isHead: boolean; roleLabel?: string | null; canSell?: boolean } | null;
    /** Set on company accounts (config/staff.js on the API), whose password the admin manages. */
    username?: string | null;
  };
};

/** A hung backend must not hang every staff page until the function limit. */
const AUTH_CHECK_TIMEOUT_MS = 8000;

/**
 * null = the backend says this session is not valid → send them to login.
 * `unavailable` = it could not say. Signing in again cannot help then, so callers
 * show PanelUnavailable; either way the panel itself is never rendered.
 * Wrapped in React `cache()`, so nested layouts share one /auth/me call per request.
 */
export const fetchMe = cache(async (): Promise<MeResponse | null> => {
  const cookieStore = await cookies();
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
  try {
    const res = await fetch(`${apiUrl}/api/v1/auth/me`, {
      headers: { Cookie: cookieStore.toString(), 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(AUTH_CHECK_TIMEOUT_MS),
    });
    if (res.ok) return (await res.json()) as MeResponse;
    if (res.status === 401 || res.status === 403) return null;
    console.error(`[Staff session] Backend auth check answered ${res.status}`);
  } catch (error) {
    console.error(`[Staff session] Backend auth check failed | ${error instanceof Error ? error.message : 'Unknown'}`);
  }
  return { unavailable: true };
});
