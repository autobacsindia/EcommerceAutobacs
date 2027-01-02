/**
 * Department Google accounts the server may act as (sales@ → Google Calendar).
 * Staff never sign in to Google: an admin signs in to the account once, and the server
 * keeps a pass for the one service that was allowed.
 *
 * One OAuth client of its own, on an "Internal" consent screen. NOT the client customers
 * sign in with (GOOGLE_CLIENT_ID): that one is public and asks for a name and email only.
 *
 * Every service is a separate pass. Google cancels a pass that can touch Gmail whenever the
 * account's password changes, so a Gmail permission must never be added to the calendar pass.
 */
export const GOOGLE_SERVICES = Object.freeze({
  calendar: Object.freeze({
    label: 'Calendar and Meet',
    // Events on calendars this account owns. Cannot read email, files or contacts.
    scope: 'https://www.googleapis.com/auth/calendar.events.owned',
  }),
});
export const GOOGLE_SERVICE_KEYS = Object.freeze(Object.keys(GOOGLE_SERVICES));

/** Needed to check that the right account was signed in to. */
export const IDENTITY_SCOPES = Object.freeze(['openid', 'email']);

export const CONNECT_TTL_MS = 10 * 60_000;
export const PEOPLE_MAX = 100;
export const CONNECTIONS_MAX = 50;
/** A connection that worked before and has not answered for this long is reported. */
export const STALE_MS = 24 * 3600_000;

const clean = (v) => String(v ?? '').trim();

/** Read per call, so tests and a restart with new settings both work. null = not set up yet. */
export function googleClient() {
  const id = clean(process.env.GOOGLE_WORKSPACE_CLIENT_ID);
  const secret = clean(process.env.GOOGLE_WORKSPACE_CLIENT_SECRET);
  const site = clean(process.env.FRONTEND_URL).replace(/\/+$/, '');
  if (!id || !secret || !site) return null;
  return { id, secret, redirectUri: `${site}/admin/google-accounts/return` };
}
export const workspaceDomain = () => clean(process.env.GOOGLE_WORKSPACE_DOMAIN).toLowerCase() || 'autobacsindia.com';
