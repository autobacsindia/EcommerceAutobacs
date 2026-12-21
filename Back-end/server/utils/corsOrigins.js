/**
 * Is this browser Origin an https subdomain of our site?
 *
 * https only: anyone on the same Wi-Fi can answer for an http:// address, so
 * trusting http://anything.<our domain> with credentials would let them read a
 * signed-in customer's data. Compared as parsed host names, never as text.
 */
export function isHttpsSubdomainOf(origin, siteUrl) {
  if (!siteUrl) return false;
  try {
    const { protocol, hostname, port } = new URL(origin);
    return protocol === 'https:' && port === '' && hostname.endsWith(`.${new URL(siteUrl).hostname}`);
  } catch {
    return false;
  }
}
