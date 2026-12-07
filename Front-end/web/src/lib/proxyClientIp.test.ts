/**
 * @jest-environment node
 */

/**
 * Regression for the 2026-12-07 "site keeps loading" incident: every browser
 * API call reached the backend from a shared Vercel address, so the backend's
 * rate limiter refused all shoppers and staff together. The storefront must
 * forward each visitor's own address, with the secret that proves it.
 */
jest.mock('jose', () => ({ jwtVerify: jest.fn() }));

import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import {
  applyProxyClientIp,
  visitorIp,
  PROXY_CLIENT_IP_HEADER,
  PROXY_KEY_HEADER,
} from './proxyClientIp';

const SECRET = 'test-secret-that-is-long-enough-000';

describe('visitorIp', () => {
  it('uses x-real-ip first', () => {
    expect(visitorIp(new Headers({ 'x-real-ip': '49.36.1.10', 'x-forwarded-for': '1.1.1.1' }))).toBe('49.36.1.10');
  });

  it('falls back to the first x-forwarded-for entry', () => {
    expect(visitorIp(new Headers({ 'x-forwarded-for': '106.51.2.20, 10.0.0.1' }))).toBe('106.51.2.20');
  });

  it('accepts IPv6', () => {
    expect(visitorIp(new Headers({ 'x-real-ip': '2401:4900:1c5a::1' }))).toBe('2401:4900:1c5a::1');
  });

  it.each([[''], ['unknown'], ['49.36.1.10\r\nx-evil: 1'], ['rate_limit:global:1.2.3.4']])(
    'rejects %j',
    (value) => {
      const headers = new Headers();
      // Headers.set refuses raw CR/LF, so store that case pre-trimmed like a proxy would.
      headers.set('x-real-ip', value.replace(/[\r\n]/g, ' '));
      expect(visitorIp(headers)).toBeNull();
    },
  );

  it('returns null when the platform sent no address', () => {
    expect(visitorIp(new Headers())).toBeNull();
  });
});

describe('applyProxyClientIp', () => {
  it('forwards the visitor address together with the secret', () => {
    const headers = new Headers({ 'x-real-ip': '49.36.1.10' });
    applyProxyClientIp(headers, SECRET);
    expect(headers.get(PROXY_CLIENT_IP_HEADER)).toBe('49.36.1.10');
    expect(headers.get(PROXY_KEY_HEADER)).toBe(SECRET);
  });

  it('two visitors get two different forwarded addresses', () => {
    const a = new Headers({ 'x-real-ip': '49.36.1.10' });
    const b = new Headers({ 'x-real-ip': '106.51.2.20' });
    applyProxyClientIp(a, SECRET);
    applyProxyClientIp(b, SECRET);
    expect(a.get(PROXY_CLIENT_IP_HEADER)).not.toBe(b.get(PROXY_CLIENT_IP_HEADER));
  });

  it('removes values a browser sent under our header names', () => {
    const headers = new Headers({
      'x-real-ip': '49.36.1.10',
      [PROXY_CLIENT_IP_HEADER]: '8.8.8.8',
      [PROXY_KEY_HEADER]: 'guess',
    });
    applyProxyClientIp(headers, SECRET);
    expect(headers.get(PROXY_CLIENT_IP_HEADER)).toBe('49.36.1.10');
    expect(headers.get(PROXY_KEY_HEADER)).toBe(SECRET);
  });

  it('without the secret it sends neither header, and still strips forged ones', () => {
    const headers = new Headers({ 'x-real-ip': '49.36.1.10', [PROXY_CLIENT_IP_HEADER]: '8.8.8.8' });
    applyProxyClientIp(headers, undefined);
    expect(headers.get(PROXY_CLIENT_IP_HEADER)).toBeNull();
    expect(headers.get(PROXY_KEY_HEADER)).toBeNull();
  });

  it('never sends the secret without an address', () => {
    const headers = new Headers();
    applyProxyClientIp(headers, SECRET);
    expect(headers.get(PROXY_KEY_HEADER)).toBeNull();
  });
});

describe('middleware wiring for the API proxy', () => {
  const original = process.env.INTERNAL_API_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = original;
  });

  // Next encodes request-header overrides on the response as
  // `x-middleware-request-<name>`; that is what the proxied call is sent with.
  const forwarded = (res: Response, name: string) => res.headers.get(`x-middleware-request-${name}`);

  it('adds the visitor address to a proxied API call and keeps the secret off the browser response', async () => {
    process.env.INTERNAL_API_KEY = SECRET;
    const req = new NextRequest(
      new Request('https://shop.test/api/v1/products?limit=24', {
        headers: { 'x-real-ip': '49.36.1.10', origin: 'https://shop.test', [PROXY_CLIENT_IP_HEADER]: '8.8.8.8' },
      }),
    );

    const res = await middleware(req);

    expect(forwarded(res, PROXY_CLIENT_IP_HEADER)).toBe('49.36.1.10');
    expect(forwarded(res, PROXY_KEY_HEADER)).toBe(SECRET);
    expect(forwarded(res, 'origin')).toBeNull();
  });

  it('does not add them to page requests', async () => {
    process.env.INTERNAL_API_KEY = SECRET;
    const req = new NextRequest(new Request('https://shop.test/products', { headers: { 'x-real-ip': '49.36.1.10' } }));

    const res = await middleware(req);

    expect(forwarded(res, PROXY_KEY_HEADER)).toBeNull();
    expect(forwarded(res, PROXY_CLIENT_IP_HEADER)).toBeNull();
  });
});
