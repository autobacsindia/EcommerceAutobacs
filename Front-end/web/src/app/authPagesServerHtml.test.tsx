/**
 * @jest-environment node
 */

/**
 * /login and /register must arrive with their form already in the HTML.
 *
 * Both were client pages that read the URL with useSearchParams() inside
 * `<Suspense fallback={<div className="min-h-screen" />}>`. On a route Next can
 * prerender, that hook skips server rendering for the whole boundary, so the HTML
 * was the empty fallback: 26 visible characters, no inputs (curl, live site,
 * 2026-12-08). The form appeared only after every script had run — a blank screen
 * for about 4 s on a slow phone.
 *
 * These render on the server the way Next does and assert what is in the HTML.
 */

import fs from 'fs';
import path from 'path';
import { renderToString } from 'react-dom/server';
import LoginClient from './login/LoginClient';
import RegisterClient from './register/RegisterClient';
import LoginPage from './login/page';
import RegisterPage from './register/page';
import { pickAuthPageParams } from '@/lib/authPageParams';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  // Reading the URL on the client is exactly what emptied the HTML. If either
  // form reaches for it again, fail loudly here rather than silently on the site.
  useSearchParams: () => {
    throw new Error('useSearchParams() must not be used by the sign-in / sign-up forms');
  },
}));
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ login: jest.fn(), register: jest.fn(), error: null, clearError: jest.fn() }),
}));
jest.mock('@/lib/hooks/useRateLimitTimer', () => ({ useRateLimitTimer: () => null }));
jest.mock('@/lib/utils/navigation', () => ({ navigateTo: jest.fn() }));

const inputs = (html: string) => [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]);

describe('/login server HTML', () => {
  it('contains the sign-in form, not an empty placeholder', () => {
    const html = renderToString(<LoginClient />);
    expect(inputs(html).some((i) => /type="password"/.test(i))).toBe(true);
    expect(inputs(html).length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('href="/register"');
  });

  it('carries the offer and destination into the sign-up link from the first byte', () => {
    const html = renderToString(<LoginClient redirect="/checkout" offer="not-a-real-offer" />);
    // The destination survives; an unrecognised offer is dropped, never echoed.
    expect(html).toContain('href="/register?redirect=%2Fcheckout"');
    expect(html).not.toContain('not-a-real-offer');
  });

  it('never sends the sign-up link to another site', () => {
    const html = renderToString(<LoginClient redirect="https://evil.example/x" />);
    expect(html).toContain('href="/register"');
    expect(html).not.toContain('evil.example');
  });

  it('shows the session-expired notice in the HTML', () => {
    expect(renderToString(<LoginClient reason="refresh_failed" />)).toContain('Your session expired');
    expect(renderToString(<LoginClient reason="<b>anything</b>" />)).not.toContain('anything');
  });
});

describe('/register server HTML', () => {
  it('contains the sign-up form, not an empty placeholder', () => {
    const html = renderToString(<RegisterClient />);
    expect(inputs(html).some((i) => /type="password"/.test(i))).toBe(true);
    expect(inputs(html).length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('href="/login"');
  });

  it('keeps the destination on the sign-in link', () => {
    const html = renderToString(<RegisterClient redirect="/checkout" />);
    expect(html).toContain('href="/login?redirect=%2Fcheckout"');
  });
});

describe('the server pages', () => {
  it('pass the URL parameters down as props', async () => {
    const login = await LoginPage({ searchParams: Promise.resolve({ redirect: '/checkout', offer: 'onam', reason: 'refresh_failed' }) });
    expect(login.type).toBe(LoginClient);
    expect(login.props).toEqual({ redirect: '/checkout', offer: 'onam', reason: 'refresh_failed' });

    const register = await RegisterPage({ searchParams: Promise.resolve({ redirect: ['/orders', '/x'] }) });
    expect(register.type).toBe(RegisterClient);
    expect(register.props).toEqual({ redirect: '/orders', offer: undefined, reason: undefined });
  });

  it('are server components and the forms do not read the URL themselves', () => {
    const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
    for (const page of ['login/page.tsx', 'register/page.tsx']) {
      expect(read(page)).not.toMatch(/['"]use client['"]/);
    }
    for (const form of ['login/LoginClient.tsx', 'register/RegisterClient.tsx']) {
      expect(read(form)).not.toMatch(/\buseSearchParams\s*\(/);
    }
  });
});

describe('pickAuthPageParams', () => {
  it('takes the first value of a repeated parameter and ignores empties', () => {
    expect(pickAuthPageParams({ redirect: ['/a', '/b'], offer: '', other: 'x' })).toEqual({
      redirect: '/a',
      offer: undefined,
      reason: undefined,
    });
    expect(pickAuthPageParams(undefined)).toEqual({ redirect: undefined, offer: undefined, reason: undefined });
  });

  it('passes the social sign-in error code through', () => {
    expect(pickAuthPageParams({ error: ['social_staff_not_allowed', 'x'] }).error).toBe('social_staff_not_allowed');
  });
});
