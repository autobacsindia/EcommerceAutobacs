import crypto from 'crypto';
import { getClientIp, getClientIpKey } from '../middleware/rate-limit/clientIp.js';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/**
 * The device an admin request comes from, hashed. Login stores it and every admin
 * request is compared with it, so BOTH sides must read it here: the website is
 * proxied by Vercel, whose shared addresses change between requests, and hashing
 * those made ordinary work look like a session that had moved.
 */
export const adminSessionContext = (req) => ({
  ip: getClientIp(req) || 'unknown',
  ipHash: sha256(getClientIpKey(req) || 'unknown'),
  uaHash: sha256(req.headers?.['user-agent'] || 'unknown'),
});
