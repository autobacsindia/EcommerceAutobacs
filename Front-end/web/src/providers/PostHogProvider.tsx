'use client';

import { useEffect, Suspense } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { flushWaitingAnalytics, stopAnalytics, whenAnalyticsReady } from '@/lib/analytics';
import { mayRemember, onChoiceChange } from '@/lib/journey/choice';
import { loadPostHog, readyPostHog } from '@/lib/posthogLoader';
import { cleanEvent } from '@/lib/trackingPrivacy';
import { isSurveyPath } from '@/components/survey/surveyPath';

/**
 * PostHog Provider — forward-looking product/behavioral analytics (ADR-005).
 *
 * Captures pageviews + the e-commerce funnel (see src/lib/analytics.ts). Requests are
 * reverse-proxied through /ingest (next.config rewrites) so adblockers don't drop events.
 *
 * Setup:
 *   1. Create a project at https://us.posthog.com
 *   2. Add NEXT_PUBLIC_POSTHOG_KEY (Project API Key) to env (Railway + .env.local)
 *   3. (optional) NEXT_PUBLIC_POSTHOG_UI_HOST — defaults to https://us.posthog.com
 *
 * While the feature "Customer behaviour" is on, it starts only for visitors who said OK
 * (lib/journey/choice.ts). Off, or before that feature existed: it starts for everyone.
 *
 * No key → no-op (analytics simply disabled), so local/dev runs are unaffected.
 */
const ANALYTICS_START_MAX_WAIT_MS = 4000;

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return; // disabled until configured
    // Never on the anonymous staff survey (components/survey/surveyPath.ts). If PostHog
    // already started on another page, the survey root's `ph-no-capture` masks it.
    if (isSurveyPath(window.location.pathname)) return;

    if (readyPostHog()) return;

    let cancelled = false;
    let started = false;
    let due = false; // the page has settled; only the visitor's answer is missing
    let idleId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;

    const clearPending = () => {
      window.removeEventListener('load', startWhenIdle);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer) clearTimeout(timer);
      if (deadline) clearTimeout(deadline);
    };

    const start = () => {
      if (cancelled || started) return;
      due = true;
      if (mayRemember() !== true) return;
      started = true;
      clearPending();
      // The library itself is fetched only now (see lib/posthogLoader.ts), not with
      // the page's first-load JavaScript. A failed fetch leaves events queued (bounded)
      // and the page untouched; analytics must never be able to break a page.
      loadPostHog()
        .then((posthog) => {
          if (cancelled || posthog.__loaded || mayRemember() !== true) return;
          posthog.init(key, {
            // Reverse-proxy through our own domain (see next.config.ts rewrites).
            api_host: '/ingest',
            ui_host: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST || 'https://us.posthog.com',
            capture_pageview: false,      // handled manually below (App Router SPA navigation)
            capture_pageleave: true,
            // Real-user Core Web Vitals (LCP/INP/CLS/FCP) — the free replacement for
            // Vercel Speed Insights. Shows up under Web Analytics / Web Vitals in the
            // PostHog dashboard, no extra dependency or cost.
            capture_performance: { web_vitals: true },
            // No private links, emails or phone numbers, and no text from the page.
            before_send: cleanEvent,
            mask_all_text: true,
            persistence: 'localStorage+cookie',
            loaded: () => {
              // They said no once and OK since.
              if (posthog.has_opted_out_capturing?.()) posthog.opt_in_capturing();
              flushWaitingAnalytics(posthog);
            },
          });
        })
        .catch(() => {
          /* analytics is optional: an unreachable chunk must not surface as a page error */
        });
    };

    // PostHog (225 KB library + ~60 KB more while it starts up) is fetched here. On a phone on 4G that
    // competed with the page's own pictures, so it waits until the page has loaded.
    // Ad and tracking scripts can hold the load event back for 8-10 seconds, so the
    // wait is capped: otherwise anyone leaving before then would never be counted.
    function startWhenIdle() {
      if (cancelled || started) return;
      if ('requestIdleCallback' in window) idleId = window.requestIdleCallback(start, { timeout: 3000 });
      else timer = setTimeout(start, 1500);
    }
    deadline = setTimeout(start, ANALYTICS_START_MAX_WAIT_MS);
    if (document.readyState === 'complete') startWhenIdle();
    else window.addEventListener('load', startWhenIdle, { once: true });

    const stopChoice = onChoiceChange(() => {
      const answer = mayRemember();
      if (answer === false) stopAnalytics();
      else if (answer && readyPostHog()?.has_opted_out_capturing()) readyPostHog()?.opt_in_capturing();
      else if (answer && due) start();
    });

    return () => {
      cancelled = true;
      stopChoice();
      clearPending();
    };
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <PostHogPageview />
      </Suspense>
      {children}
    </>
  );
}

/** Manual $pageview on every App Router navigation (incl. query changes). */
function PostHogPageview() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (isSurveyPath(pathname)) return; // no pageview for the anonymous survey
    const qs = searchParams?.toString();
    const url = window.location.origin + pathname + (qs ? `?${qs}` : '');
    whenAnalyticsReady((ph) => ph.capture('$pageview', { $current_url: url }));
  }, [pathname, searchParams]);

  return null;
}
