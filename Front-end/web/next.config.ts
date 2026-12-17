import type { NextConfig } from "next";
import withBundleAnalyzer from "@next/bundle-analyzer";

// PWA disabled — @ducanh2912/next-pwa removed. Re-enable by reinstalling and wrapping config.
// BUILD OPTIMIZATION v2: Disabled image optimization, TypeScript, ESLint during build for 60-70% faster builds
const nextConfig: NextConfig = {
  /* config options here */
  // Standalone output is ONLY for the self-hosted Railway/Docker target, which
  // copies .next/standalone and runs `node server.js` (see Dockerfile). Vercel
  // builds its own serverless/edge output from .next/ and mis-traces standalone,
  // which surfaces as a platform-level "404: NOT_FOUND". Vercel sets VERCEL=1 at
  // build time, so disable standalone there and let Vercel use its native output.
  output: process.env.VERCEL ? undefined : 'standalone',
  reactStrictMode: true,
  // TanStack Query ships modern JavaScript (private class methods, `#field`) that
  // Next does not down-compile from node_modules by default. Chrome before 84 and
  // Safari before 15 cannot parse it, so on those phones the shared chunk that
  // holds it "fails to load" (ChunkLoadError "missing", Website errors 2026-11/12,
  // all Chrome 81/83 Android) and no reload can fix it. Compiling the package to
  // our browser targets fixes the whole class; scripts/check-browser-syntax.mjs
  // (postbuild) fails the build if any shipped chunk needs newer syntax again.
  // recharts 3 and its runtime deps (Redux Toolkit, react-redux, reselect, immer, …) ship
  // ES2021+ syntax (`??=`, class fields) that the ES2020 postbuild check rejects. It is
  // only loaded lazily on /admin/analytics, so the extra transpile is cheap.
  transpilePackages: [
    '@tanstack/query-core',
    '@tanstack/react-query',
    'recharts',
    '@reduxjs/toolkit',
    'react-redux',
    'reselect',
    'immer',
    'es-toolkit',
    'eventemitter3',
    'victory-vendor',
    // Sentry's browser SDK ships ES2022 class fields; now that Sentry.init runs in
    // the browser (src/instrumentation-client.ts) they reach the shipped chunks.
    // Nested copies (node_modules/@sentry/browser/node_modules/@sentry/core) match too.
    '@sentry/react',
    '@sentry/browser',
    '@sentry/browser-utils',
    '@sentry/core',
    '@sentry/conventions',
    '@sentry/replay',
    '@sentry/replay-canvas',
    '@sentry/feedback',
    // @sentry/browser-utils 11 imports the web-vitals package (class fields too).
    'web-vitals',
  ],
  devIndicators: false,
  // PostHog reverse-proxy (ADR-005) sends events to /ingest/* on our own domain; keep the
  // trailing slash intact so PostHog's flags/decide endpoints resolve correctly.
  skipTrailingSlashRedirect: true,

  // ── Client Router Cache ─────────────────────────────────────────────────────
  // Next 15 changed the default `staleTimes.dynamic` from 30s to 0, and EVERY
  // route in this app is dynamically rendered (the root layout reads headers()
  // for the CSP nonce, which opts the whole tree out of static rendering). The
  // two together mean the client holds no reusable RSC payload at all: pressing
  // Back, or revisiting a page seen seconds ago, refetches it from the origin
  // every single time. That is the "spins and reloads on every revisit" symptom
  // — it is this default, not origin latency (measured: ~100ms of origin work).
  //
  // 60s matches the PDP's own `next: { revalidate: 60 }` so that no layer in the
  // stack is ever staler than a minute.
  //
  // Safe for money, deliberately: this cache only affects what is DISPLAYED.
  // Checkout recomputes every line price, total, tax, shipping and coupon
  // server-side from the live catalog (pricingService is the SSOT), so a stale
  // price on screen can never become a wrong charge. Raise this only if that
  // stays true.
  experimental: {
    staleTimes: { dynamic: 60, static: 300 },
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: true, // Linting done in CI/CD pipeline
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production"
  },
  images: {
    // Delivery goes through a custom provider-aware loader (src/lib/imageLoader.ts),
    // NOT the built-in Next optimizer. R2-hosted images resolve to a
    // PRE-GENERATED AVIF/WebP variant (no transformation meter, format chosen at
    // the edge by infra/cloudflare/image-worker); legacy Cloudinary URLs keep the
    // on-the-fly transform until the URL rewrite finishes. The loader
    // injects `f_auto,q_auto,c_limit,w_<width>` into every Cloudinary URL, so
    // next/image emits a proper responsive srcset of right-sized WebP/AVIF
    // variants instead of shipping the full-resolution original. This replaces
    // the previous `unoptimized: true` (which sent originals) with no build-time
    // optimizer cost — Cloudinary generates + edge-caches the derivatives.
    //
    // NOTE: with a custom loader, `formats`, `remotePatterns`, `minimumCacheTTL`
    // and the built-in optimizer route (/_next/image) are all bypassed — the
    // loader output URL is used verbatim, so there is no open-proxy surface to
    // allowlist. deviceSizes/imageSizes still drive the srcset width candidates.
    loader: 'custom',
    loaderFile: './src/lib/imageLoader.ts',
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
  async headers() {
    // Content-Security-Policy is intentionally absent here.
    // middleware.ts generates a fresh nonce per request and sets the full
    // CSP header dynamically, so a static CSP would either conflict or
    // make 'unsafe-inline' necessary again. All other security headers
    // are static and are kept here.
    return [
      {
        source: '/(.*)',
        headers: [
          // Prevent clickjacking — kept alongside CSP frame-ancestors for legacy browsers
          { key: 'X-Frame-Options', value: 'DENY' },
          // Prevent MIME-type sniffing attacks
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Limit referrer info sent to third parties
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Force HTTPS for 2 years, include subdomains
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          // Camera, microphone and screen sharing: this site only (no embedded
          // frame, no other site), for one-to-one calls in the staff panel's team
          // chat (components/calls). Site-wide rather than /team + /admin only,
          // because the policy is fixed when a page first loads: someone who signs
          // in on the shop and is taken to the panel without a full reload still
          // has the shop page's policy. The browser still asks the person before
          // any page may use the camera or microphone.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self)' },
          // Basic XSS protection for older browsers (modern browsers use CSP)
          { key: 'X-XSS-Protection', value: '1; mode=block' },
        ],
      },
      {
        // The push worker must always be fresh (a stale one keeps old code), and
        // may control the whole site from /. It caches nothing itself.
        source: '/push-sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        // PostHog's lazy scripts (web-vitals.js, surveys.js, recorder.js …) fetched
        // through the /ingest/static/* rewrite. The BROWSER may cache them for an
        // hour; the Vercel EDGE must NOT.
        //
        // Why not the edge: these come from an external rewrite, and Vercel's edge
        // cache keeps ONE copy per URL — in whatever compression the first visitor's
        // browser asked for (brotli, gzip …) — and serves those same bytes to
        // everyone after, without looking at their Accept-Encoding. Checked live
        // 2026-11-29: a request asking for plain text got gzip back. A browser (or an
        // antivirus/office proxy) that can't unpack that copy runs the compressed
        // bytes as JavaScript and throws "SyntaxError: Invalid or unexpected token"
        // at line 1, column 1 — 176 times on the Website errors page, every one from
        // /ingest/static/web-vitals.js. The edge cache only ever saved a few MB a day
        // of origin transfer; a correct script for every shopper is worth more.
        // See src/__tests__/nextConfigHeaders.test.ts.
        source: '/ingest/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600' },
          { key: 'Vercel-CDN-Cache-Control', value: 'no-store' },
        ],
      },
      {
        // Hero scroll-frame sequences: 145 desktop WebPs (~4.9 MB) + 49 mobile
        // (~0.7 MB). Anything under public/ gets Next's default
        // `max-age=0, must-revalidate` because it is not fingerprinted, so every
        // repeat visit revalidated all 145 files — measured as Lighthouse's
        // "Use efficient cache lifetimes" finding on the live home page.
        //
        // NOT `immutable`, deliberately, unlike a hashed build asset. These
        // filenames are stable (frame_0001.webp) and ARE regenerated in place
        // when the animation is re-cut (see `npm run generate-mobile-frames` and
        // the heroSequence config in homeContent.ts). `immutable` would pin a
        // stale sequence in browsers for a year with no way to bust it short of
        // renaming every frame. A month of no-revalidation captures effectively
        // all of the win; stale-while-revalidate keeps repeat loads instant
        // while a re-cut propagates.
        source: '/:dir(scroll-frames|scroll-frames-mobile)/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=2592000, stale-while-revalidate=86400' },
        ],
      },
    ];
  },

  async redirects() {
    // SEO 301s for the WordPress → Next migration (ADR-005). Preserves Google rankings,
    // backlinks and ad landing pages when the domain points at the new site.
    //   • Blog posts moved from the root (/<slug>) to /blog/<slug> in 2026-11. Those
    //     301s live in middleware (lib/legacyBlogSlugs.ts), not here: they must check a
    //     fixed slug list and the rename map so each old URL is exactly ONE hop.
    //   • Products & categories had different WooCommerce bases → permanent redirect.
    //   • The old /media/blogs/<slug> detail path forwards straight to /blog/<slug> (one hop).
    return [
      // Every /product* path, not just a single-segment one. `:slug` alone
      // missed the bare `/product` (404) and anything nested such as
      // `/product/winch/bushranger`, which WooCommerce and old ad landing pages
      // both produced. `:slug*` matches zero or more segments, so one rule now
      // covers the lot.
      { source: '/product', destination: '/products', permanent: true },
      // /product/<slug> and /product-category/<…> are NOT swapped blindly here any
      // more: that 301'd renamed/removed products into a 404. The middleware
      // (lib/legacyRoutes.ts) and app/product/[slug] send each to the page it
      // became, in one hop. Config redirects run BEFORE middleware, so a rule
      // here would pre-empt them.
      { source: '/media/blogs/:slug', destination: '/blog/:slug', permanent: true },
      // Blog (+ gallery/videos) moved out of /media into its own /blog section.
      { source: '/media/blogs', destination: '/blog', permanent: true },
      { source: '/media/gallery', destination: '/blog/gallery', permanent: true },
      { source: '/media/videos', destination: '/blog/videos', permanent: true },
      // News was replaced by the Press Coverage page at /media.
      { source: '/media/news', destination: '/media', permanent: true },
      // The footer calls this page "Press", so people (and journalists) type
      // /press — which was a 404.
      { source: '/press', destination: '/media', permanent: true },
      // `/conditions` was a second, shorter terms page that contradicted `/terms`
      // on whether prices include tax. It is deleted, not 404'd: it was linked
      // from the login and register page footers (so it has real inbound traffic
      // and possibly external links), and a delete-to-404 throws that away.
      { source: '/conditions', destination: '/terms', permanent: true },
      // There is no /account page — the signed-in area is /profile. Middleware
      // guards /account, so a signed-in visitor (old bookmark, WooCommerce habit
      // of /my-account) used to land on a 404. Temporary: /account may get a page.
      { source: '/account', destination: '/profile', permanent: false },
      { source: '/my-account', destination: '/profile', permanent: false },
      // The printed Roavion thank-you card QR (first sent at Onam 2026) encodes /onam
      // and can't be reprinted. Since 2026-11 it carries the Hilux owners' offer, so it
      // lands on that page. Temporary (not permanent) so the card can be re-pointed at
      // the next campaign without browsers having cached this redirect forever.
      { source: '/onam', destination: '/hilux-owners', permanent: false },
      // The printed thank-you card in customers' hands encodes /festive (owner checked
      // by scanning one, 2026-11-27). Owner decision the same day: switch it NOW to the
      // Revo/Travo offer, even though the festive-2026 campaign is still running — new
      // scanners stop seeing the festive page. Customers who already activated festive
      // keep it (activation is stored server-side). The festive page code stays, so
      // deleting this line restores it. Temporary so browsers don't cache it forever.
      { source: '/festive', destination: '/hilux-owners', permanent: false },
      // Old WooCommerce theme pages Google still requests (Search Console, Sep 2026).
      // All four answered 404 here; each now points at its live equivalent. Query
      // strings are forwarded, so `/search?q=winch` lands on the product search.
      { source: '/my-cart', destination: '/cart', permanent: true },
      { source: '/home-5', destination: '/', permanent: true },
      { source: '/home-4-2', destination: '/', permanent: true },
      { source: '/search', destination: '/products/search', permanent: true },
      // People type or link the bare /model (Search Console, owner 2026-12-10), which
      // has no page — only /model/<slug> does, and those stay real pages. Only the
      // exact path matches, so /model/<slug> is untouched and there is no loop.
      { source: '/model', destination: '/vehicles', permanent: true },
      { source: '/models', destination: '/vehicles', permanent: true },
    ];
  },

  async rewrites() {
    // NEXT_PUBLIC_API_URL is validated at the Dockerfile level (build arg check).
    // It will always be set here in a properly configured Railway build.
    // For local development, set it in .env.local.
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8080';

    const sanitizedUrl = apiUrl.trim().replace(/\/+$/, '');
    console.log(`[next.config.ts] ✓ API rewrite target: ${sanitizedUrl}`);
    console.log(`[next.config.ts] NODE_ENV: ${process.env.NODE_ENV}`);
    
    return [
      {
        // Proxy /api/v1/* calls through to the backend's /api/v1/* routes.
        // All backend routes are versioned under /api/v1/.
        source: '/api/v1/:path*',
        destination: `${sanitizedUrl}/api/v1/:path*`,
      },
      // PostHog reverse-proxy (Cloud US) — routes analytics through our domain so
      // adblockers don't drop events. Static assets are on a separate host.
      {
        source: '/ingest/static/:path*',
        destination: 'https://us-assets.i.posthog.com/static/:path*',
      },
      {
        source: '/ingest/:path*',
        destination: 'https://us.i.posthog.com/:path*',
      },
    ];
  },
  env: {
    // Baked in at build time. In production NEXT_PUBLIC_API_URL is already validated
    // above, so this is always defined when NODE_ENV === 'production'.
    API_BASE_URL: process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8080',
    // The build's git commit, so the "Website errors" page can say which deploy an
    // error came from. Both hosts set one at build time; '' when neither does.
    NEXT_PUBLIC_RELEASE: (process.env.VERCEL_GIT_COMMIT_SHA || process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 12),
  },
  webpack(config) {
    // ─── Windows duplicate-module fix ────────────────────────────────────────
    // On Windows, the same physical node_modules directory can be reached via
    // path strings that differ only in casing (e.g. "Front-end/web/…" vs
    // "front-end/web/…" — depending on how the terminal's CWD was typed).
    // Webpack uses the full path string as the module-registry key, so the
    // same file gets registered twice, producing two separate module instances.
    // When this hits a React.createContext() call (e.g. in layout-router.js),
    // the provider uses context object A while OuterLayoutRouter's useContext()
    // looks for context object B → null → "invariant expected layout router to
    // be mounted".
    //
    // Fix: hook into NormalModuleFactory.afterResolve and normalise every
    // resolved resource path to its real filesystem case via realpathSync.native
    // before webpack commits it to the registry.  A per-process Map avoids
    // repeated syscalls for paths seen more than once.
    if (process.platform === 'win32') {
      const { realpathSync } = require('fs') as typeof import('fs');
      const cache = new Map<string, string>();
      const realPath = (p: string): string => {
        if (cache.has(p)) return cache.get(p)!;
        try {
          const r = realpathSync.native(p);
          cache.set(p, r);
          return r;
        } catch {
          cache.set(p, p);
          return p;
        }
      };

      config.plugins.push({
        apply(compiler: any) {
          compiler.hooks.normalModuleFactory.tap(
            'NormalizeCasePlugin',
            (factory: any) => {
              factory.hooks.afterResolve.tap(
                'NormalizeCasePlugin',
                (data: any) => {
                  if (!data) return;
                  if (data.resource) {
                    data.resource = realPath(data.resource);
                  }
                  if (data.resourceResolveData?.path) {
                    data.resourceResolveData.path = realPath(
                      data.resourceResolveData.path
                    );
                  }
                }
              );
            }
          );
        },
      });
    }

    config.resolve.symlinks = true;
    return config;
  },
};

const bundleAnalyzer = withBundleAnalyzer({ enabled: process.env.ANALYZE === "true" });
export default bundleAnalyzer(nextConfig);
