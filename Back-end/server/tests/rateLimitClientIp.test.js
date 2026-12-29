import { jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getClientIp, getClientIpKey, getProxiedClientIp } from '../middleware/rate-limit/clientIp.js';
import express from 'express';
import request from 'supertest';
import expressRateLimit from 'express-rate-limit';
import { GLOBAL_SITE_MAX, globalIdentity } from '../middleware/rate-limit/apiLimiters.js';
import { signToken } from '../utils/jwtSecretManager.js';
import jwt from 'jsonwebtoken';
import * as limiters from '../middleware/rate-limit/index.js';
import { applyLocalEmergencyLimit } from '../middleware/rate-limit/emergencyLimiter.js';
import { paymentIdentityKey } from '../routes/razorpay.js';

/**
 * House rule: rate-limit by the real client IP. Behind Cloudflare `req.ip` is the
 * edge, so a limiter keyed on it puts every visitor in the country in ONE bucket —
 * it either never trips or trips for everyone at once.
 *
 * The limiter middleware returns early under NODE_ENV=test, so these tests drive
 * the key generators directly (exposed as `limiter.keyGenerator`). The shape of
 * every test: two visitors behind the same Cloudflare edge (same `req.ip`, different
 * `cf-connecting-ip`) must land in different buckets.
 */

const EDGE_IP = '172.68.10.1'; // one Cloudflare edge, shared by everyone below
const VISITOR_A = '49.36.1.10';
const VISITOR_B = '106.51.2.20';

const viaCloudflare = (clientIp, extra = {}) => ({
  ip: EDGE_IP,
  headers: { 'cf-connecting-ip': clientIp },
  connection: { remoteAddress: EDGE_IP },
  cookies: {},
  body: {},
  ...extra,
});

describe('getClientIp', () => {
  it('prefers cf-connecting-ip over req.ip', () => {
    expect(getClientIp(viaCloudflare(VISITOR_A))).toBe(VISITOR_A);
  });

  it('falls back to req.ip when there is no Cloudflare header (local dev, direct hits)', () => {
    expect(getClientIp({ ip: VISITOR_B, headers: {} })).toBe(VISITOR_B);
  });

  it('falls back to the socket address when req.ip is also missing', () => {
    expect(getClientIp({ headers: {}, connection: { remoteAddress: VISITOR_A } })).toBe(VISITOR_A);
  });

  it('tolerates a request with no headers object', () => {
    expect(getClientIp({ ip: VISITOR_A })).toBe(VISITOR_A);
  });
});

/**
 * Regression — 2026-12-07 "website keeps loading". Browsers reach this API
 * through the storefront's Vercel proxy, so `cf-connecting-ip` is a Vercel
 * egress address shared by every shopper and staff member. The global limiter
 * counted them as one visitor and refused 193 requests in three minutes.
 */
describe('visitors behind the storefront (Vercel) proxy', () => {
  const VERCEL_EGRESS = '76.76.21.9'; // what Cloudflare reports for everyone below
  const SECRET = 'test-secret-that-is-long-enough-000';
  const original = process.env.INTERNAL_API_KEY;

  beforeEach(() => { process.env.INTERNAL_API_KEY = SECRET; });
  afterAll(() => {
    if (original === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = original;
  });

  const viaStorefront = (visitor, { key = SECRET, extra = {} } = {}) => ({
    ip: EDGE_IP,
    headers: {
      'cf-connecting-ip': VERCEL_EGRESS,
      ...(visitor === undefined ? {} : { 'x-storefront-client-ip': visitor }),
      ...(key === null ? {} : { 'x-storefront-proxy-key': key }),
    },
    connection: { remoteAddress: EDGE_IP },
    cookies: {},
    body: {},
    ...extra,
  });

  it('two shoppers on the same Vercel address land in different global buckets', () => {
    const { keyGenerator } = limiters.globalApiRateLimit;
    const a = keyGenerator(viaStorefront(VISITOR_A));
    const b = keyGenerator(viaStorefront(VISITOR_B));

    expect(a).toBe(`rate_limit:global:${VISITOR_A}`);
    expect(b).toBe(`rate_limit:global:${VISITOR_B}`);
    expect(a).not.toContain(VERCEL_EGRESS);
  });

  it('the browsing limiter separates them too', () => {
    const { keyGenerator } = limiters.publicBrowsingRateLimit;
    expect(keyGenerator(viaStorefront(VISITOR_A))).not.toBe(keyGenerator(viaStorefront(VISITOR_B)));
  });

  it('accepts a forwarded IPv6 address', () => {
    expect(getClientIp(viaStorefront('2401:4900:1c5a::1'))).toBe('2401:4900:1c5a::1');
  });

  it.each([
    ['no secret', { key: null }],
    ['a wrong secret', { key: 'x'.repeat(SECRET.length) }],
    ['a secret of the wrong length', { key: 'short' }],
  ])('ignores a forwarded address sent with %s (anyone can type a header)', (_name, opts) => {
    const req = viaStorefront('8.8.8.8', opts);
    expect(getProxiedClientIp(req)).toBeUndefined();
    expect(getClientIp(req)).toBe(VERCEL_EGRESS);
  });

  it('ignores it when INTERNAL_API_KEY is unset or too short to be a secret', () => {
    delete process.env.INTERNAL_API_KEY;
    expect(getClientIp(viaStorefront(VISITOR_A, { key: '' }))).toBe(VERCEL_EGRESS);
    expect(getClientIp(viaStorefront(VISITOR_A))).toBe(VERCEL_EGRESS);

    process.env.INTERNAL_API_KEY = 'short';
    expect(getClientIp(viaStorefront(VISITOR_A, { key: 'short' }))).toBe(VERCEL_EGRESS);
  });

  it.each([
    [''], ['unknown'], ['not-an-ip'], ['1.2.3.4:rate_limit:login'], ['1.2.3.4, 5.6.7.8'], ['x'.repeat(200)],
  ])('falls back to cf-connecting-ip when the forwarded value is %j', (value) => {
    expect(getClientIp(viaStorefront(value))).toBe(VERCEL_EGRESS);
  });

  it('a header array (sent twice) is not trusted', () => {
    const req = viaStorefront(VISITOR_A);
    req.headers['x-storefront-client-ip'] = [VISITOR_A, VISITOR_B];
    expect(getClientIp(req)).toBe(VERCEL_EGRESS);
  });

  it('a direct caller without the proxy headers is unchanged', () => {
    expect(getClientIp(viaCloudflare(VISITOR_B))).toBe(VISITOR_B);
  });

  it('a signed-in user is still keyed on their user id', () => {
    const { keyGenerator } = limiters.checkoutRateLimit;
    expect(keyGenerator(viaStorefront(VISITOR_A, { extra: { user: { id: 'u1' } } }))).toBe('rate_limit:checkout:u1');
  });

});

/**
 * Regression — 2026-12-07 "too many requests" across the staff panels
 * (Careers, Accounts, GTM). The whole office shares one connection, and the
 * site-wide limiter runs before auth, so every staff member spent the same
 * 500-request bucket. Signed-in people now get a bucket each.
 */
describe('site-wide limiter: signed-in people each get their own bucket', () => {
  const OFFICE_IP = '103.21.40.5';
  const STAFF_A = '64a000000000000000000001';
  const STAFF_B = '64a000000000000000000002';
  const token = (id, opts = { expiresIn: '15m' }) => signToken({ id, sessionVersion: 0 }, opts);
  const fromOffice = (extra = {}) => ({ ...viaCloudflare(OFFICE_IP), ...extra });
  const { keyGenerator } = limiters.globalApiRateLimit;

  it('two staff on the same office connection are counted separately (cookie sign-in)', () => {
    const a = keyGenerator(fromOffice({ cookies: { accessToken: token(STAFF_A) } }));
    const b = keyGenerator(fromOffice({ cookies: { accessToken: token(STAFF_B) } }));

    expect(a).toBe(`rate_limit:global:user:${STAFF_A}`);
    expect(b).toBe(`rate_limit:global:user:${STAFF_B}`);
  });

  it('works for the mobile apps too (Bearer token)', () => {
    const req = fromOffice();
    req.headers.authorization = `Bearer ${token(STAFF_A)}`;
    expect(globalIdentity(req)).toBe(`user:${STAFF_A}`);
  });

  it('one person on two connections is still one bucket', () => {
    const t = token(STAFF_A);
    expect(keyGenerator({ ...viaCloudflare(VISITOR_A), cookies: { accessToken: t } }))
      .toBe(keyGenerator({ ...viaCloudflare(VISITOR_B), cookies: { accessToken: t } }));
  });

  it('a signed-out visitor is still counted by address', () => {
    expect(keyGenerator(fromOffice())).toBe(`rate_limit:global:${OFFICE_IP}`);
  });

  it.each([
    ['a token signed with someone else\'s secret', () => jwt.sign({ id: STAFF_A }, 'not-our-secret-not-our-secret-xx')],
    ['an unsigned (alg none) token', () => jwt.sign({ id: STAFF_A }, '', { algorithm: 'none' })],
    ['an expired token', () => token(STAFF_A, { expiresIn: -10 })],
    ['a token whose id is not a user id', () => token('rate_limit:login:x')],
    ['garbage', () => 'abc.def.ghi'],
    ['an oversized blob', () => 'a.'.repeat(4000)],
    ['a non-string', () => ({ id: STAFF_A })],
  ])('%s earns no bucket of its own — falls back to the address', (_name, make) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(keyGenerator(fromOffice({ cookies: { accessToken: make() } }))).toBe(`rate_limit:global:${OFFICE_IP}`);
    console.error.mockRestore();
  });

  it('background polls use the same per-person identity', () => {
    const req = fromOffice({ cookies: { accessToken: token(STAFF_A) } });
    expect(globalIdentity(req)).toBe(`user:${STAFF_A}`);
  });

  it('the strict limiters are untouched: login is still keyed on address (+ email)', () => {
    const body = { email: 'a@example.com' };
    const withToken = limiters.loginRateLimit.keyGenerator(fromOffice({ body, cookies: { accessToken: token(STAFF_A) } }));
    expect(withToken).toContain(OFFICE_IP);
    expect(withToken).not.toContain(STAFF_A);
  });

  it('the backstop is not looser than the browsing limit it sits above', () => {
    expect(GLOBAL_SITE_MAX).toBeGreaterThanOrEqual(1000);
    expect(GLOBAL_SITE_MAX).toBeLessThanOrEqual(300 * 15); // publicBrowsing: 300/min
  });
});

describe('core limiters key anonymous visitors on the real client IP', () => {
  // Limiters whose anonymous key is "<prefix>:<ip>" — the prefix is unchanged so
  // the Redis counters already in production keep their meaning.
  const cases = [
    ['publicBrowsingRateLimit', 'rate_limit:public:'],
    ['paymentConfigRateLimit', 'rate_limit:payment-config:'],
    ['authenticatedUserRateLimit', 'rate_limit:user:'],
    ['checkoutRateLimit', 'rate_limit:checkout:'],
    ['returnsRateLimit', 'rate_limit:returns:'],
    ['spinRateLimit', 'rate_limit:spin:'],
    ['globalApiRateLimit', 'rate_limit:global:'],
    ['adminRouteRateLimit', 'rate_limit:admin:'],
    ['reviewSubmitRateLimit', 'rate_limit:review_submit:'],
    ['questionSubmitRateLimit', 'rate_limit:question_submit:'],
    ['questionAnswerRateLimit', 'rate_limit:question_answer:'],
    ['searchRateLimit', 'rate_limit:search:'],
    ['searchBurstLimit', 'rate_limit:search_burst:'],
    ['registerRateLimit', 'rate_limit:register:'],
    ['loginRateLimit', 'rate_limit:login:'],
    ['refreshTokenRateLimit', 'rate_limit:refresh:'],
    ['resetPasswordRateLimit', 'rate_limit:reset_password:'],
    ['magicLinkVerifyRateLimit', 'rate_limit:magic_link_verify:'],
    ['verifyEmailRateLimit', 'rate_limit:verify_email:'],
  ];

  it.each(cases)('%s: same edge, different visitors → different buckets', (name, prefix) => {
    const keyGenerator = limiters[name]?.keyGenerator;
    expect(typeof keyGenerator).toBe('function');

    const keyA = keyGenerator(viaCloudflare(VISITOR_A));
    const keyB = keyGenerator(viaCloudflare(VISITOR_B));

    expect(keyA).not.toBe(keyB);
    expect(keyA).toBe(`${prefix}${VISITOR_A}`);
    expect(keyA).not.toContain(EDGE_IP);
  });

  it('a signed-in user is still keyed on their user id, not their IP', () => {
    const { keyGenerator } = limiters.checkoutRateLimit;
    expect(keyGenerator(viaCloudflare(VISITOR_A, { user: { id: 'u1' } }))).toBe('rate_limit:checkout:u1');
  });

  it('limiters keyed on IP + email still separate visitors behind one edge', () => {
    const { keyGenerator } = limiters.authenticationRateLimit;
    const body = { email: 'a@example.com' };
    expect(keyGenerator(viaCloudflare(VISITOR_A, { body })))
      .not.toBe(keyGenerator(viaCloudflare(VISITOR_B, { body })));
  });

  it('limiters without a custom keyGenerator expose undefined (core default key applies)', () => {
    expect(limiters.apiRateLimit.keyGenerator).toBeUndefined();
  });

  // Regression, 2026-12-29: these shared one counter per visitor, so a careers
  // applicant retrying a dropped upload got "Too many contact form submissions".
  it('each public form counts on its own, per visitor', () => {
    const forms = [
      'contactFormRateLimit', 'consultationRateLimit', 'supportSubmitRateLimit', 'wishlistRateLimit',
      'careersUploadRateLimit', 'careersSubmitRateLimit', 'careersCleanupRateLimit',
    ].map((name) => limiters[name].keyGenerator);
    const keys = forms.map((key) => key(viaCloudflare(VISITOR_A)));
    expect(new Set(keys).size).toBe(forms.length);
    forms.forEach((key, i) => {
      expect(keys[i]).toContain(VISITOR_A);
      expect(key(viaCloudflare(VISITOR_B))).not.toBe(keys[i]);
      expect(key(viaCloudflare(VISITOR_A, { user: { id: 'u1' } }))).toMatch(/^rate_limit:[a-z-]+:u1$/);
    });
  });

  it('the careers routes use the careers limiters, not the contact form one', () => {
    const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../routes/careers.js'), 'utf8');
    expect(src).not.toMatch(/contactFormRateLimit|consultationRateLimit/);
    expect(src).toMatch(/upload-signature', careersUploadRateLimit/);
    expect(src).toMatch(/applications', careersSubmitRateLimit/);
    expect(src).toMatch(/cleanup', careersCleanupRateLimit/);
  });
});

describe('razorpay payment limiters (express-rate-limit)', () => {
  it('guests without a session cookie are split by real client IP', () => {
    expect(paymentIdentityKey(viaCloudflare(VISITOR_A))).toBe(`ip:${VISITOR_A}`);
    expect(paymentIdentityKey(viaCloudflare(VISITOR_A)))
      .not.toBe(paymentIdentityKey(viaCloudflare(VISITOR_B)));
  });

  it('keeps identity precedence: user > guest session > IP', () => {
    expect(paymentIdentityKey(viaCloudflare(VISITOR_A, { user: { id: 'u1' }, cookies: { guest_session: 'g1' } }))).toBe('u1');
    expect(paymentIdentityKey(viaCloudflare(VISITOR_A, { cookies: { guest_session: 'g1' } }))).toBe('g1');
  });

  it('does not throw when cookie-parser has not populated req.cookies', () => {
    expect(paymentIdentityKey({ ip: VISITOR_B, headers: {} })).toBe(`ip:${VISITOR_B}`);
  });
});

describe('IPv6 visitors are grouped by /64 network (express-rate-limit limiters)', () => {
  const V6_A1 = '2405:201:1:2:aaaa:bbbb:cccc:1';
  const V6_A2 = '2405:201:1:2:ffff:eeee:dddd:9'; // same /64 as A1, rotated host bits
  const V6_B = '2405:201:1:3::1'; // neighbouring /64 — a different device

  it('two addresses in the same /64 share one bucket', () => {
    expect(getClientIpKey(viaCloudflare(V6_A1))).toBe(getClientIpKey(viaCloudflare(V6_A2)));
    expect(getClientIpKey(viaCloudflare(V6_A1))).toBe('2405:201:1:2::/64');
  });

  it('a neighbouring /64 is a different bucket', () => {
    expect(getClientIpKey(viaCloudflare(V6_A1))).not.toBe(getClientIpKey(viaCloudflare(V6_B)));
  });

  it('IPv4 keys are unchanged and still come from cf-connecting-ip, not the edge', () => {
    expect(getClientIpKey(viaCloudflare(VISITOR_A))).toBe(VISITOR_A);
    expect(getClientIpKey(viaCloudflare(VISITOR_A))).not.toBe(getClientIpKey(viaCloudflare(VISITOR_B)));
  });

  it('passes through a missing address instead of throwing', () => {
    expect(getClientIpKey({ headers: {} })).toBeUndefined();
  });

  it('the payment limiter key rotates no more than the /64 for guests', () => {
    expect(paymentIdentityKey(viaCloudflare(V6_A1))).toBe(paymentIdentityKey(viaCloudflare(V6_A2)));
    expect(paymentIdentityKey(viaCloudflare(V6_A1))).toBe('ip:2405:201:1:2::/64');
  });

  it('express-rate-limit raises no ERR_ERL_KEY_GEN_IPV6 warning and counts rotated addresses together', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const app = express();
      app.use(expressRateLimit({
        windowMs: 60_000, limit: 1, standardHeaders: true, legacyHeaders: false,
        keyGenerator: getClientIpKey,
      }));
      app.get('/', (_req, res) => res.send('ok'));

      const first = await request(app).get('/').set('cf-connecting-ip', V6_A1);
      const rotated = await request(app).get('/').set('cf-connecting-ip', V6_A2);
      const other = await request(app).get('/').set('cf-connecting-ip', V6_B);
      expect(first.status).toBe(200);
      expect(rotated.status).toBe(429);
      expect(other.status).toBe(200);

      const logged = [...errSpy.mock.calls, ...warnSpy.mock.calls].flat().map(String).join('\n');
      expect(logged).not.toMatch(/KEY_GEN_IPV6/);
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});

describe('emergency (Redis-down) limiter', () => {
  const mockRes = () => {
    const res = {};
    res.set = jest.fn(() => res);
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    return res;
  };

  it('one noisy visitor behind an edge does not block a different visitor behind the same edge', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const noisy = '203.0.113.7';
    const quiet = '203.0.113.8';

    // Exhaust the noisy visitor's 10 req/s emergency allowance.
    let lastRes;
    for (let i = 0; i < 11; i += 1) {
      lastRes = mockRes();
      applyLocalEmergencyLimit(viaCloudflare(noisy), lastRes, () => {});
    }
    expect(lastRes.status).toHaveBeenCalledWith(429);

    const next = jest.fn();
    const res = mockRes();
    applyLocalEmergencyLimit(viaCloudflare(quiet), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('regression guard: no limiter keys on bare req.ip', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = [
    ...fs.readdirSync(path.join(root, 'middleware/rate-limit'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(root, 'middleware/rate-limit', f)),
    ...fs.readdirSync(path.join(root, 'routes'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join(root, 'routes', f)),
  ];

  it.each(files.map((f) => [path.relative(root, f), f]))('%s', (_rel, file) => {
    const src = fs.readFileSync(file, 'utf8');

    // A keyGenerator line that reads req.ip directly bypasses getClientIp.
    const offending = src
      .split('\n')
      .filter((line) => /keyGenerator/.test(line) && /\breq\.ip\b/.test(line));
    expect(offending).toEqual([]);

    // express-rate-limit's DEFAULT key is req.ip, so every limiter built from it
    // must pass an explicit keyGenerator.
    if (/from ['"]express-rate-limit['"]/.test(src) && /rateLimit\(\{/.test(src)) {
      const blocks = src.split(/=\s*rateLimit\(\{/).slice(1);
      blocks.forEach((block) => {
        const body = block.slice(0, block.indexOf('});'));
        expect(body).toMatch(/keyGenerator/);
      });
      // ...and key IPv6 by network, through getClientIpKey (ipKeyGenerator),
      // never the bare getClientIp, or the library warns ERR_ERL_KEY_GEN_IPV6.
      expect(src).not.toMatch(/\bgetClientIp\(|keyGenerator:\s*getClientIp\b/);
    }
  });
});
