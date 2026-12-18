import { ipKeyGenerator } from 'express-rate-limit';
import { isValidIP } from './ipValidator.js';
import { isTrustedStorefrontProxy, PROXY_CLIENT_IP_HEADER } from './trustedClient.js';

/**
 * The real client IP for rate-limit keys.
 *
 * Behind Cloudflare `req.ip` is the edge, so a limiter keyed on it puts every
 * visitor in one shared bucket and silently does nothing. `cf-connecting-ip` is
 * the visitor. app.js also rewrites `req.ip` from that header, but a limiter
 * must not depend on middleware ordering it cannot see — read the header here.
 *
 * ONE MORE HOP: a browser does not call this API directly. It calls
 * `www…/api/v1/*`, which Vercel proxies here, so Cloudflare sees *Vercel* as the
 * client and `cf-connecting-ip` is one of a few Vercel egress addresses shared
 * by every shopper and every staff member. Keyed on that, the limiters tripped
 * for everyone at once (2026-12-07: 193 requests refused in three minutes, on
 * product, cart and delivery-fee calls from unrelated phones). The storefront
 * middleware therefore forwards the visitor's address, and it is believed ONLY
 * when the request also carries the shared secret — anyone can type a header,
 * so an unproven one is ignored and the old behaviour applies.
 *
 * Every limiter keys through this one function so the house rule
 * ("rate-limit by real client IP") has exactly one implementation.
 *
 * @param {import('express').Request} req
 * @returns {string|undefined}
 */
export const getClientIp = (req) =>
  getProxiedClientIp(req) ||
  req.headers?.['cf-connecting-ip'] || req.ip || req.connection?.remoteAddress;

/**
 * IPv6 prefix length used for rate-limit buckets.
 *
 * One IPv6 device is usually handed a whole /64, so keying on the full address
 * lets a single phone or script dodge a limit by rotating the last 64 bits.
 * express-rate-limit's default groups by /56, but Indian mobile carriers hand out
 * one /64 per device from shared blocks, so a /56 could pool unrelated shoppers
 * into one bucket on the checkout path. /64 closes the rotation trick without
 * that risk.
 */
export const IPV6_SUBNET = 64;

/**
 * The real client IP (see getClientIp) in the form a rate-limit key should use:
 * IPv4 unchanged, IPv6 reduced to its /64 network via express-rate-limit's own
 * `ipKeyGenerator`. Use this for every limiter built on `express-rate-limit`,
 * which otherwise warns `ERR_ERL_KEY_GEN_IPV6` and leaves the rotation gap open.
 *
 * @param {import('express').Request} req
 * @returns {string|undefined}
 */
export const getClientIpKey = (req) => {
  const ip = getClientIp(req);
  return ip ? ipKeyGenerator(ip, IPV6_SUBNET) : ip;
};

/**
 * The visitor address forwarded by our own storefront proxy, or undefined when
 * the request did not come through it (or the address is not a usable IP).
 *
 * @param {import('express').Request} req
 * @returns {string|undefined}
 */
export function getProxiedClientIp(req) {
  const forwarded = req.headers?.[PROXY_CLIENT_IP_HEADER];
  if (!forwarded || typeof forwarded !== 'string') return undefined;
  if (!isTrustedStorefrontProxy(req)) return undefined;

  const ip = forwarded.trim();
  return isStrictIp(ip) ? ip : undefined;
}

// isValidIP alone accepts "host:port"-style strings; a forwarded address goes
// straight into a Redis key, so hold it to plain IPv4/IPv6 characters as well.
const isStrictIp = (ip) => ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(ip) && isValidIP(ip);
