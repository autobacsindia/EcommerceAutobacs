'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { AuthPageParams } from '@/lib/authPageParams';
import Link from 'next/link';
import { currentYearIST } from '@/lib/datetime';
import { useAuth } from '@/context/AuthContext';
import { safeInternalPath } from '@/lib/utils';
import { LEGAL_LINKS, BRAND_NAME, FACEBOOK_LOGIN_ENABLED } from '@/lib/constants';
import { useRateLimitTimer } from '@/lib/hooks/useRateLimitTimer';
import { navigateTo } from '@/lib/utils/navigation';
import BrandLogo from '@/components/layout/BrandLogo';
import { Loader2, AlertCircle, CheckCircle } from 'lucide-react';
import { FcGoogle } from 'react-icons/fc';
import { note } from '@/lib/journey/notes';
import { FaFacebook } from 'react-icons/fa';
import OfferStrip from '@/components/offer/OfferStrip';
import { getOffer } from '@/lib/offers';
import { PasswordInput } from '@/components/ui/PasswordInput';
import AccountTypeFields from '@/components/account/AccountTypeFields';
import {
  EMPTY_BUSINESS_FORM, businessFormErrors, toAccountTypePayload,
  type AccountChoice, type BusinessForm,
} from '@/lib/accountType';
import useIsMounted from '@/lib/hooks/useIsMounted';

/**
 * The form itself. It takes the URL's parameters as PROPS from the server page
 * (./page.tsx) and must never read them with the useSearchParams hook: on this route that
 * hook made Next skip server rendering for everything under the Suspense boundary,
 * so the HTML a visitor received was an empty <div> and the form only appeared
 * once every script had downloaded and run — about 4 s of blank screen on a slow
 * phone (measured live, 2026-12-08). authPagesServerHtml.test.tsx guards this.
 */
export default function RegisterClient({ redirect, offer }: AuthPageParams = {}) {
  const router = useRouter();
  // Where to land after registering. Sanitised to an internal path to avoid
  // open-redirect; defaults to home. Mirrors the login page's behaviour so the
  // checkout gate (?redirect=/checkout) round-trips through either screen.
  const redirectTo = safeInternalPath(redirect) ?? '/';
  // The promotion this registration was reached from (see the login screen for the
  // full note). Unrecognised values resolve to null and are never echoed onward.
  const offerKey = getOffer(offer)?.key ?? null;

  // Mirrors the login screen: the "Sign In" link keeps both the offer and the
  // destination, so bouncing between the two screens never loses the promotion.
  const loginHref = (() => {
    const qs = new URLSearchParams();
    if (offerKey) qs.set('offer', offerKey);
    if (redirectTo !== '/') qs.set('redirect', redirectTo);
    const query = qs.toString();
    return query ? `/login?${query}` : '/login';
  })();
  const { register, error, clearError } = useAuth();
  const ready = useIsMounted(); // see the note in useIsMounted: no press before the page's code is running
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  // "Business or personal?" (owner 2026-11-30). No default: the customer picks.
  const [accountChoice, setAccountChoice] = useState<AccountChoice | null>(null);
  const [businessForm, setBusinessForm] = useState<BusinessForm>(EMPTY_BUSINESS_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [rateLimitResetTime, setRateLimitResetTime] = useState<number | null>(null);
  const timeUntilRetry = useRateLimitTimer(rateLimitResetTime);

  const validateForm = () => {
    const errors: Record<string, string> = {};
    if (!formData.name) errors.name = 'Enter your name';
    if (!formData.email) {
      errors.email = 'Enter your email';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      errors.email = 'Enter a valid email address';
    }
    if (!formData.password) {
      errors.password = 'Enter your password';
    } else if (formData.password.length < 8) {
      errors.password = 'Password must be at least 8 characters';
    }
    if (formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }
    if (!accountChoice) errors.choice = 'Choose Personal or Business';
    if (accountChoice === 'business') Object.assign(errors, businessFormErrors(businessForm));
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
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;
    try {
      setIsLoading(true);
      await register(formData.name, formData.email, formData.password, toAccountTypePayload(accountChoice!, businessForm));
      setRegistered(true);
      // A new account lands on its profile (owner, 2026-12-17) unless it came from a page, e.g. /checkout.
      setTimeout(() => router.push(redirectTo !== '/' ? redirectTo : '/profile'), 2000);
    } catch (err: any) {
      if (err.status === 429 && err.rateLimitInfo?.resetTime) {
        setRateLimitResetTime(err.rateLimitInfo.resetTime);
      }
      console.error('Registration failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSocialLogin = (provider: 'google' | 'facebook') => {
    note('login_away');
    navigateTo(`/api/v1/auth/${provider}`);
  };

  const inputClass = (field: string) =>
    `w-full px-3 py-2 bg-obsidian-raised text-ink border rounded-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold transition-colors font-display placeholder:text-ink-muted ${
      validationErrors[field] ? 'border-red-500' : 'border-hairline'
    }`;

  return (
    <div className="min-h-screen bg-obsidian-deep flex flex-col items-center">
      {/* Logo */}
      <div className="py-8">
        {/* The wordmark is white, so it sits on the header's dark plate on this light page. */}
        <BrandLogo className="mx-auto rounded-2xl bg-[#121414] px-7 py-3 shadow-sm" />
      </div>

      {/* Register Card */}
      <div className="w-full max-w-87.5 sm:max-w-100">
        <div className="bg-obsidian border border-hairline rounded-lg p-6 sm:p-8">
          <OfferStrip offer={offerKey} />

          <h1 className="text-3xl font-display font-bold text-ink tracking-[-0.01em] mb-6">Create Account</h1>

          {registered && (
            <div className="mb-4 p-3 bg-green-500/10 border border-green-500/40 rounded-lg flex items-start gap-2">
              <CheckCircle className="w-5 h-5 text-green-700 shrink-0 mt-0.5" />
              <p className="text-sm text-green-700 font-display">Account created! Check your email to verify your account.</p>
            </div>
          )}

          {(error || (timeUntilRetry !== null && timeUntilRetry > 0)) && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/40 rounded-lg flex items-start gap-2">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="text-sm text-red-600 font-display">
                {timeUntilRetry !== null && timeUntilRetry > 0
                  ? `Too many attempts. Please try again in ${Math.ceil(timeUntilRetry)}s`
                  : error}
              </div>
            </div>
          )}

          <form method="post" onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="name" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-1">
                Your name
              </label>
              <input
                id="name"
                name="name"
                type="text"
                placeholder="First and last name"
                value={formData.name}
                onChange={handleChange}
                className={inputClass('name')}
              />
              {validationErrors.name && (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.name}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="email" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-1">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                value={formData.email}
                onChange={handleChange}
                className={inputClass('email')}
              />
              {validationErrors.email && (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.email}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-1">
                Password
              </label>
              <PasswordInput
                id="password"
                name="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={formData.password}
                onChange={handleChange}
                className={inputClass('password')}
              />
              {validationErrors.password ? (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.password}
                </p>
              ) : (
                <p className="mt-1 text-xs text-ink-muted font-display">Passwords must be at least 8 characters.</p>
              )}
            </div>

            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-1">
                Re-enter password
              </label>
              <PasswordInput
                id="confirmPassword"
                name="confirmPassword"
                autoComplete="new-password"
                value={formData.confirmPassword}
                onChange={handleChange}
                className={inputClass('confirmPassword')}
              />
              {validationErrors.confirmPassword && (
                <p className="mt-1 text-xs text-red-600 font-display flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> {validationErrors.confirmPassword}
                </p>
              )}
            </div>

            <AccountTypeFields
              idPrefix="register"
              choice={accountChoice}
              onChoice={(c) => {
                setAccountChoice(c);
                setValidationErrors((prev) => { const n = { ...prev }; delete n.choice; return n; });
              }}
              business={businessForm}
              onBusiness={(b) => {
                setBusinessForm(b);
                setValidationErrors((prev) => { const n = { ...prev }; delete n.legalName; delete n.gstin; return n; });
              }}
              errors={validationErrors}
            />

            <button
              type="submit"
              disabled={!ready || isLoading || (timeUntilRetry !== null && timeUntilRetry > 0)}
              className="w-full bg-gold hover:opacity-90 text-white font-display font-bold py-2.5 px-4 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Continue'}
            </button>
          </form>

          <div className="mt-6 text-xs text-ink-muted font-display">
            By creating an account, you agree to Autobacs India&apos;s{' '}
            <Link href={LEGAL_LINKS.terms.href} className="text-gold hover:text-ink transition-colors">
              {LEGAL_LINKS.terms.label}
            </Link>{' '}
            and{' '}
            <Link href={LEGAL_LINKS.privacy.href} className="text-gold hover:text-ink transition-colors">
              {LEGAL_LINKS.privacy.label}
            </Link>
            .
          </div>

          {/* Social login */}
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

          {/* Already have an account */}
          <div className="mt-8">
            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-hairline" />
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-obsidian text-ink-muted font-display">Already have an account?</span>
              </div>
            </div>
            <div className="mt-4">
              <Link
                href={loginHref}
                className="block w-full bg-obsidian-raised hover:bg-obsidian-raised border border-hairline hover:border-gold text-ink font-display font-bold text-[15px] py-2.5 px-4 rounded-full transition-all text-center"
              >
                Sign In
              </Link>
            </div>
          </div>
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
