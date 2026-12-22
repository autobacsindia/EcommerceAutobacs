/**
 * Origin of the backend for the few calls a browser makes to it directly instead of
 * through /api (see livePresence.ts). Used by the caller AND by the CSP, so the two
 * cannot disagree. '' when the variable is malformed: calls then stay on our own origin.
 */
export function apiOrigin(raw: string | undefined = process.env.NEXT_PUBLIC_API_URL): string {
  try {
    return new URL((raw || 'http://127.0.0.1:8080').trim()).origin;
  } catch {
    return '';
  }
}
