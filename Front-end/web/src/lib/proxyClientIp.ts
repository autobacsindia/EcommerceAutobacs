/**
 * Tell the backend which visitor a proxied API call belongs to.
 *
 * Browsers call `/api/v1/*` on this site and Vercel forwards the call to the
 * backend. From the backend's side every such call then arrives from one of a
 * few Vercel addresses, so its rate limiter counted all shoppers and all staff
 * as one visitor and refused everybody at once when the site was busy
 * (2026-12-07). We forward the visitor's own address, plus the shared secret
 * that proves the header was written by this server and not typed by a caller.
 *
 * The backend reads these in middleware/rate-limit/clientIp.js. Header names
 * must match trustedClient.js there.
 */

export const PROXY_KEY_HEADER = 'x-storefront-proxy-key';
export const PROXY_CLIENT_IP_HEADER = 'x-storefront-client-ip';

const IP_CHARS = /^[0-9a-fA-F:.]{3,45}$/;

/**
 * The visitor's address as the hosting platform reports it. On Vercel both
 * headers are written by the platform itself (a value sent by the browser is
 * overwritten), so they cannot be forged from outside.
 */
export function visitorIp(headers: Headers): string | null {
  const candidate =
    headers.get('x-real-ip')?.trim() ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    '';
  return IP_CHARS.test(candidate) ? candidate : null;
}

/**
 * Mutates `headers` (the copy sent on to the backend).
 *
 * Whatever the browser sent under our two header names is always removed, so a
 * caller can never hand the backend its own "proof". They are then set only
 * when we hold the secret AND know the visitor's address; otherwise the call
 * goes on exactly as before and the backend falls back to the proxy address.
 */
export function applyProxyClientIp(headers: Headers, secret = process.env.INTERNAL_API_KEY): void {
  headers.delete(PROXY_KEY_HEADER);
  headers.delete(PROXY_CLIENT_IP_HEADER);

  const ip = visitorIp(headers);
  if (!secret || !ip) return;

  headers.set(PROXY_KEY_HEADER, secret);
  headers.set(PROXY_CLIENT_IP_HEADER, ip);
}
