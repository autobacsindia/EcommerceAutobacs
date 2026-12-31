'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { socialLoginErrorMessage, type AuthPageParams } from '@/lib/authPageParams';
import Link from 'next/link';
import { currentYearIST } from '@/lib/datetime';
import { useAuth } from '@/context/AuthContext';
import { useRateLimitTimer } from '@/lib/hooks/useRateLimitTimer';
import { navigateTo } from '@/lib/utils/navigation';
import { safeInternalPath } from '@/lib/utils';
import { LEGAL_LINKS, BRAND_NAME, FACEBOOK_LOGIN_ENABLED } from '@/lib/constants';
import Image from 'next/image';
import { brand } from '@/components/home/redesign/homeContent';
import { Loader2, AlertCircle } from 'lucide-react';
import { FcGoogle } from 'react-icons/fc';
import { note } from '@/lib/journey/notes';
import { FaFacebook } from 'react-icons/fa';
import OfferStrip from '@/components/offer/OfferStrip';
import { getOffer } from '@/lib/offers';
import { PasswordInput } from '@/components/ui/PasswordInput';
import useIsMounted from '@/lib/hooks/useIsMounted';

/**
 * The form itself. It takes the URL's parameters as PROPS from the server page
 * (./page.tsx) and must never read them with the useSearchParams hook: on this route that
 * hook made Next skip server rendering for everything under the Suspense boundary,
 * so the HTML a visitor received was an empty <div> and the form only appeared
 * once every script had downloaded and run — about 4 s of blank screen on a slow
 * phone (measured live, 2026-12-08). authPagesServerHtml.test.tsx guards this.
 */
export default function LoginClient({ reason, redirect, offer, error: errorCode }: AuthPageParams = {}) {
  const router = useRouter();
  const { login, error, clearError } = useAuth();

  const reasonMessages: Record<string, string> = {
    refresh_failed: 'Your session expired. Please sign in again.',
  };
  const reasonBanner = reason ? reasonMessages[reason] ?? null : null;
  // Shown until the visitor types, then the live form error takes over.
  const [socialError, setSocialError] = useState<string | null>(() => socialLoginErrorMessage(errorCode));
  // Where to send the user after a successful login. Sanitized to an internal path
  // to avoid open-redirect; defaults to home.
  const redirectTo = safeInternalPath(redirect) ?? '/';
  /**
   * The promotion this sign-in was reached from, e.g. the Onam counter QR sending the
   * customer to /login?offer=onam&redirect=/onam. Resolved through getOffer so an
   * unrecognised value becomes null here and is never echoed onward — the parameter
   * arrives from a URL anyone can type.
   */
  const offerKey = getOffer(offer)?.key ?? null;

  /**
   * "Create your account" has to carry BOTH the offer and the destination. A customer
   * who scanned a promotion QR and has no account yet taps this link, and dropping
   * either param strands them on a generic sign-up form with no way back to the offer.
   */
  const registerHref = (() => {
    const qs = new URLSearchParams();
    if (offerKey) qs.set('offer', offerKey);
    if (redirectTo !== '/') qs.set('redirect', redirectTo);
    const query = qs.toString();
    return query ? `/register?${query}` : '/register';
  })();
  const ready = useIsMounted(); // see the note in useIsMounted: no press before the page's code is running
  const [formData, setFormData] = useState({ email: '', password: '' });
  const [isLoading, setIsLoading] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [rateLimitResetTime, setRateLimitResetTime] = useState<number | null>(null);
  const timeUntilRetry = useRateLimitTimer(rateLimitResetTime);

  const validateForm = () => {
    const errors: Record<string, string> = {};
    const id = formData.email.trim();
    if (!id) {
      errors.email = 'Enter your email or username';
    } else if (id.includes('@')
      ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)
      // Company staff logins (no '@') — the same rule the API applies.
      : !/^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/i.test(id)) {
      errors.email = id.includes('@') ? 'Enter a valid email address' : 'Enter a valid email or username';
    }
    if (!formData.password) errors.password = 'Enter your password';
    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (validationErrors[name]) {
      setValidationErrors(prev => { const n = { ...prev }; delete n[name]; return n; });
    }
    if (error) clearError();
    if (socialError) setSocialError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    try {
      setIsLoading(true);
      const signedIn = await login(formData.email.trim(), formData.password);
      // With no page to return to, staff land on their panel and customers on their
      // profile (owner, 2026-12-17). A ?redirect= (e.g. /checkout) always wins.
      router.push(redirectTo !== '/' ? redirectTo : signedIn?.role === 'staff' ? '/team' : '/profile');
    } catch (err: any) {
      // Migrated WooCommerce accounts (ADR-005) have no password yet — send them to set one.
      if (err.rawData?.code === 'PASSWORD_RESET_REQUIRED') {
        router.push(`/forgot-password?migrated=1&email=${encodeURIComponent(formData.email)}`);
        return;
      }
      if (err.status === 429 && err.rateLimitInfo?.resetTime) {
        setRateLimitResetTime(err.rateLimitInfo.resetTime);
      }
      console.error('Login failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSocialLogin = (provider: 'google' | 'facebook') => {
    note('login_away');
    // Carry the post-login destination through the OAuth round-trip (backend
    // packs it into the OAuth `state` param and echoes it back at the callback).
    const suffix = redirectTo !== '/' ? `?redirect=${encodeURIComponent(redirectTo)}` : '';
    navigateTo(`/api/v1/auth/${provider}${suffix}`);
  };

  return (
    <div className="min-h-screen bg-obsidian-deep flex flex-col items-center">
      {/* Logo */}
      <div className="py-8">
        {/* The wordmark is white, so it sits on the header's dark plate on this light page. */}
        <Link href="/" className="block mx-auto rounded-2xl bg-[#121414] px-7 py-3 shadow-sm">
          <Image
            src={brand.logo}
            alt={brand.logoAlt}
            width={960}
            height={226}
            priority
            className="object-contain h-14 w-auto mx-auto"
          />
        </Link>
      </div>

      {/* Login Card */}
      <div className="w-full max-w-87.5 sm:max-w-100">
        <div className="bg-obsidian border border-hairline rounded-lg p-6 sm:p-8">
          <OfferStrip offer={offerKey} />

          <h1 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-6">Sign In</h1>

          {reasonBanner && (
            <div className="mb-4 p-3 bg-yellow-500/10 border border-yellow-500/40 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-5 h-5 text-yellow-700 shrink-0 mt-0.5" />
              <div className="text-sm text-yellow-700 font-display">{reasonBanner}</div>
            </div>
          )}

          {socialError && !error && (
            <div
              role="alert"
              className="mb-4 p-3 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-2"
            >
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-600 font-display">{socialError}</div>
            </div>
          )}

          {(error || (timeUntilRetry !== null && timeUntilRetry > 0)) && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-600 font-display">
                {timeUntilRetry !== null && timeUntilRetry > 0
                  ? `Too many attempts. Please try again in ${Math.ceil(timeUntilRetry / 1000)} seconds.`
                  : error}
              </div>
            </div>
          )}

          <form method="post" onSubmit={handleSubmit}>
            <div className="mb-4">
              <label htmlFor="email" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-1">
                Email or username
              </label>
              <input
                id="email"
                type="text"
                name="email"
                value={formData.email}
                onChange={handleChange}
                className={`w-full px-3 py-2 bg-obsidian-raised text-ink border rounded-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold transition-colors font-display placeholder:text-ink-muted
                  ${validationErrors.email ? 'border-red-500' : 'border-hairline'}`}
              />
              {validationErrors.email && (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.email}
                </p>
              )}
            </div>

            <div className="mb-6">
              <div className="flex justify-between items-center mb-1">
                <label htmlFor="password" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em]">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="inline-block -my-2 py-2 text-xs text-gold hover:text-ink transition-colors"
                >
                  Forgot Password
                </Link>
              </div>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="current-password"
                value={formData.password}
                onChange={handleChange}
                className={`w-full px-3 py-2 bg-obsidian-raised text-ink border rounded-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold transition-colors font-display placeholder:text-ink-muted
                  ${validationErrors.password ? 'border-red-500' : 'border-hairline'}`}
              />
              {validationErrors.password && (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.password}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={!ready || isLoading || (timeUntilRetry !== null && timeUntilRetry > 0)}
              className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-2.5 px-4 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Continue'}
            </button>
          </form>

          <div className="mt-6 text-xs text-ink-muted font-display">
            By continuing, you agree to Autobacs India&apos;s{' '}
            <Link href={LEGAL_LINKS.terms.href} className="text-gold hover:text-ink transition-colors">
              {LEGAL_LINKS.terms.label}
            </Link>{' '}
            and{' '}
            <Link href={LEGAL_LINKS.privacy.href} className="text-gold hover:text-ink transition-colors">
              {LEGAL_LINKS.privacy.label}
            </Link>
            .
          </div>

          {/* Divider */}
          <div className="mt-6">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-hairline" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-obsidian text-ink-muted font-display">Or continue with</span>
              </div>
            </div>

            <div className={`mt-4 grid gap-3 ${FACEBOOK_LOGIN_ENABLED ? 'grid-cols-2' : ''}`}>
              <button
                type="button"
                onClick={() => handleSocialLogin('google')}
                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-obsidian-raised border border-hairline rounded-lg hover:border-gold text-sm font-display font-bold text-ink/70 hover:text-ink transition-all"
              >
                <FcGoogle className="w-5 h-5" />
                <span>Google</span>
              </button>
              {FACEBOOK_LOGIN_ENABLED && (
                <button
                  type="button"
                  onClick={() => handleSocialLogin('facebook')}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-obsidian-raised border border-hairline rounded-lg hover:border-gold text-sm font-display font-bold text-ink/70 hover:text-ink transition-all"
                >
                  <FaFacebook className="w-5 h-5 text-gold" />
                  <span>Facebook</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* New to Autobacs */}
        <div className="my-6 text-center">
          <div className="relative mb-4">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-hairline" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="px-2 bg-obsidian-deep text-ink-muted font-display">New to Autobacs?</span>
            </div>
          </div>
          <Link
            href={registerHref}
            className="block w-full bg-obsidian hover:bg-obsidian-raised border border-hairline hover:border-gold text-ink font-display font-bold text-[15px] py-2.5 px-4 rounded-full transition-all text-center"
          >
            Create your Autobacs account
          </Link>
        </div>
      </div>

      {/* Footer */}
      <div className="w-full border-t border-hairline mt-auto bg-obsidian">
        <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-center justify-center space-y-4">
            <div className="flex space-x-8 text-xs text-gold">
              {/* Was `/conditions` — a second, contradictory terms page. Now permanently redirects (308) to /terms. */}
              <Link href={LEGAL_LINKS.terms.href} className="hover:text-ink transition-colors">{LEGAL_LINKS.terms.label}</Link>
              <Link href={LEGAL_LINKS.privacy.href} className="hover:text-ink transition-colors">{LEGAL_LINKS.privacy.label}</Link>
              <Link href="/help" className="hover:text-ink transition-colors">Help</Link>
            </div>
            <p className="text-xs text-ink-muted font-display" suppressHydrationWarning>
              Copyright © {currentYearIST()} {BRAND_NAME}. All rights reserved
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
