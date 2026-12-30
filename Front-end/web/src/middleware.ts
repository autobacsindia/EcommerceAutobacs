import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose'; // Lightweight JWT verification (edge-compatible)
import { PRODUCTS_QUERY_HEADER, forwardedProductsQuery } from '@/lib/productsListGate';
import { isGonePath } from '@/lib/legacyPaths';
import {
  isInternalSearch, legacyProductSearch, removeLegacyParams, SEARCH_ROBOTS_HEADER,
} from '@/lib/legacyQuery';
import { needsLegacyMap, resolveLegacyRoute } from '@/lib/legacyRoutes';
import { buildPublicCsp, buildStrictCsp } from '@/lib/csp';
import { getSlugRedirectMap, isSlugRedirectCandidate, resolveSlugRedirect } from '@/lib/slugRedirects';
import { isStrictCspPath } from '@/lib/cspRoutes';
import { applyProxyClientIp } from '@/lib/proxyClientIp';

/**
 * Next.js Middleware — single edge entrypoint for the whole app.
 *
 * Next loads exactly ONE middleware file; with a `src/` directory it must live at
 * `src/middleware.ts` (a sibling `middleware.ts` at the project root is ignored).
 * Both responsibilities therefore live here:
 *
 *   1. CSP + per-request nonce — applied to every page response.
 *   2. Protected-route authentication — JWT verification + silent refresh.
 *
 * Protection layers (auth is defence-in-depth; the backend RBAC is the real gate):
 *   1. Middleware (this file) — early blocking, prevents HTML rendering.
 *   2. Server Components — additional check before HTML is sent.
 *   3. Backend API — REAL security (RBAC enforcement).
 *   4. Client redirect — UX fallback.
 *
 * Protected routes:
 *   - /admin/*    — Admin only (JWT verification + role check)
 *   - /team/*     — Staff (or admin) only (JWT verification + role check)
 *   - /account/*  — Authenticated users (JWT verification)
 *   - /orders/*   — Authenticated users (JWT verification)
 *   - /checkout/* — Authenticated users (JWT verification)
 *
 * Token refresh: when the access token is expired, middleware attempts a silent
 * refresh via POST /api/v1/auth/refresh before redirecting to login, so actively
 * browsing users are not forced to re-authenticate every 30 minutes.
 */

// Routes that require a signed-in customer. Gating here means a signed-out visitor is
// redirected at the edge instead of being served the protected shell and yanked away on
// hydration. This is a UX + consistency boundary, NOT the security boundary — the API
// (`/api/v1/profile`, `/api/v1/wishlist`, …) is what actually withholds the data, and it
// fails closed on its own. Keep this list and the client-side `useRequireAuth` pages in
// agreement; a route gated in one place and not the other is how the two drift.
const PROTECTED_ROUTES = ['/account', '/orders', '/checkout', '/pre-order/', '/profile', '/wishlist'];
const ADMIN_ROUTES = ['/admin'];
// Staff panel. Gated to a signed-in staff/admin token here (UX); the /team layout
// re-checks with the backend, and the /staff API enforces team scope (security).
const STAFF_ROUTES = ['/team'];


// Verification options must match how the backend SIGNS tokens
// (Back-end/server/utils/sessionManager.js → signToken with only { expiresIn }).
// The backend issues HS256 tokens with NO `iss`/`aud` claims and verifies with
// `algorithms: ['HS256']` only. jose would reject a token if we required issuer/
// audience here, so we lock the algorithm (prevents alg-confusion) and nothing
// else. The backend remains the real gate (sessionVersion revocation, RBAC).
const JWT_OPTIONS = {
  algorithms: ['HS256'],
};

// JWT secret for token verification. No fallback — a missing secret would let
// anyone forge admin tokens against a known string. We fail HARD, but only on the
// auth path: this middleware now runs on every route (for CSP), so a missing
// secret must not take down public pages — it throws only when an auth-relevant
// route actually needs to verify a token.
function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('[middleware] JWT_SECRET environment variable is not set');
  }
  return new TextEncoder().encode(secret);
}

async function verifyToken(
  token: string,
  secret: Uint8Array,
): Promise<{ valid: boolean; role?: string }> {
  try {
    const { payload } = await jwtVerify(token, secret, JWT_OPTIONS);
    return { valid: true, role: payload.role as string | undefined };
  } catch {
    return { valid: false };
  }
}

/**
 * Attempt a silent token refresh by forwarding the refreshToken cookie to the
 * backend. Returns the backend's Set-Cookie headers (to forward to the browser)
 * and the new role, or null if the refresh token is missing/expired/invalid.
 */
async function silentRefresh(
  req: NextRequest,
  secret: Uint8Array,
): Promise<{ setCookies: string[]; role?: string } | null> {
  const refreshToken = req.cookies.get('refreshToken');
  if (!refreshToken?.value) return null;

  const apiUrl = process.env.NEXT_PUBLIC_API_URL;
  if (!apiUrl) return null;

  try {
    const refreshRes = await fetch(`${apiUrl}/api/v1/auth/refresh`, {
      method:  'POST',
      headers: {
        'Cookie':       `refreshToken=${refreshToken.value}`,
        'Content-Type': 'application/json',
      },
      // Edge fetch must not follow redirects silently
      redirect: 'error',
    });

    if (!refreshRes.ok) return null;

    const setCookies: string[] =
      typeof refreshRes.headers.getSetCookie === 'function'
        ? refreshRes.headers.getSetCookie()
        : (refreshRes.headers.get('set-cookie') ?? '').split(/,(?=\s*\w+=)/).filter(Boolean);

    // Extract the new access token so we can role-check admin routes without an
    // extra network call.
    const newAccessToken = setCookies
      .find(c => c.trimStart().startsWith('accessToken='))
      ?.split(';')[0]
      ?.replace(/^\s*accessToken=/, '');

    const { role } = newAccessToken
      ? await verifyToken(newAccessToken, secret)
      : { role: undefined };

    return { setCookies, role };
  } catch {
    return null;
  }
}

// ── Affiliate referral capture ───────────────────────────────────────────────

/** Must match Back-end/server/config/affiliate.js REF_COOKIE_NAME + CODE_REGEX. */
const REF_COOKIE = 'ab_ref';
const REF_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
/*
  The last-click window, and the ONLY place it is configured.

  The cookie's lifetime IS the window: once the browser drops it there is no claim for
  the server to reject, and the cookie carries no click timestamp to check age against.
  Backend `config/affiliate.js` mirrors this value to DESCRIBE the window in admin and
  dashboard copy — keep the two in step.

  Read from a NEXT_PUBLIC_ var because this runs in the Edge runtime, which cannot import
  the backend config. Baked at build time like every other NEXT_PUBLIC_ value.
*/
const REF_WINDOW_DAYS =
  Number(process.env.NEXT_PUBLIC_AFFILIATE_ATTRIBUTION_WINDOW_DAYS) || 30;

/**
 * Capture `?ref=CODE` into a first-party cookie, then redirect to the clean URL.
 *
 * WHY MIDDLEWARE, not a client beacon: the matcher already covers every page route, so
 * this costs nothing extra, works on first paint with JavaScript disabled, and no
 * ad-blocker can drop it. A `POST /track` beacon is an extra round-trip that blockers
 * DO drop, which would silently cost affiliates their attribution.
 *
 * WHY A REDIRECT, not a rewrite: it makes the clean URL canonical, so `?ref=` never
 * ends up in shares, analytics or the edge cache key — and it keeps `Set-Cookie` off
 * the cacheable page response, attaching it to a throwaway redirect instead. That
 * matters here specifically: a Set-Cookie on a cacheable GET is what made the Redis and
 * Cloudflare layers 100% inert once already (see the CSRF cookie incident).
 *
 * WHY `SameSite=Lax`: the click is a top-level GET navigation from an external site,
 * which Lax permits. Browser API calls are same-origin (`/api/v1/*`, rewritten to the
 * backend), so Lax is sufficient and `None` would be a needless widening.
 *
 * WHY NO SIGNATURE: the code is public by construction — it is in the URL of every link
 * the affiliate publishes — so forging this cookie is exactly equivalent to clicking
 * their link. An HMAC would protect nothing and would add a shared secret spanning
 * Vercel and Railway. The cookie is a CLAIM; the server resolves it at order time.
 *
 * Last click wins: an existing cookie is overwritten unconditionally.
 */
function captureReferral(req: NextRequest): NextResponse | null {
  const raw = req.nextUrl.searchParams.get('ref');
  if (raw === null) return null;

  const url = req.nextUrl.clone();
  url.searchParams.delete('ref'); // every other param is preserved

  const res = NextResponse.redirect(url, 307);

  const code = raw.trim().toUpperCase().slice(0, 24);
  // A malformed code still gets the clean-URL redirect but sets no cookie — there is
  // nothing to attribute, and storing junk would only be read back and thrown away.
  if (REF_CODE_RE.test(code)) {
    res.cookies.set(REF_COOKIE, code, {
      httpOnly: true, // the server tells the UI who referred them, via the quote
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: REF_WINDOW_DAYS * 24 * 60 * 60,
    });
  }
  return res;
}

// ── Redirect / Gone responses ─────────────────────────────────────────────────

const LONG_CACHE = 'public, max-age=3600, s-maxage=86400';
const SHORT_CACHE = 'public, max-age=300, s-maxage=300';
/** /model/<slug>: a vehicle page, or an old WordPress tag page in the redirect table. */
const MODEL_PAGE = /^\/model\/[^/]+\/?$/i;

function permanent(url: URL, cacheControl: string): NextResponse {
  const res = NextResponse.redirect(url, 301);
  res.headers.set('Cache-Control', cacheControl);
  return res;
}

/**
 * 410 Gone with a bare text body — no React render, no Function invocation.
 * 410 rather than 404: Google drops it from the index materially faster.
 */
function gone(): NextResponse {
  return new NextResponse('Gone', {
    status: 410,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Let the edge absorb repeat crawls instead of re-running middleware.
      'Cache-Control': LONG_CACHE,
      'X-Robots-Tag': 'noindex',
    },
  });
}

// ── CSP construction ──────────────────────────────────────────────────────────

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // ── API proxy routes ────────────────────────────────────────────────────────
  // Strip the Origin header so the Express backend treats the proxied request as
  // server-to-server and skips the CORS origin check. No CSP/nonce on API calls.
  if (pathname.startsWith('/api/v1/')) {
    const apiHeaders = new Headers(req.headers);
    apiHeaders.delete('origin');
    // Pass the visitor's own address on, so the backend rate-limits each
    // visitor separately instead of everyone sharing Vercel's address.
    applyProxyClientIp(apiHeaders);
    return NextResponse.next({ request: { headers: apiHeaders } });
  }

  // ── Dead WordPress paths (see lib/legacyPaths.ts) ───────────────────────────
  // Checked AFTER the API short-circuit so live API traffic never pays for these
  // regexes. Returns a bare text body — no React render, no Function invocation.
  if (isGonePath(pathname)) return gone();

  // ── Old URLs → their page today, in ONE hop ─────────────────────────────────
  // Path and query are settled together so no visitor or crawler ever follows a
  // chain (an old /collections/x?per_page=12 goes straight to /categories/x):
  //   1. WooCommerce product search ?s=…&post_type=product → /products/search?q=…
  //   2. legacy routes + the redirect table (lib/legacyRoutes.ts): 301, or 410
  //   3. renamed slugs + blog posts' old root URLs (lib/slugRedirects.ts)
  //   4. legacy WooCommerce parameters (?add-to-cart=, ?per_page=…) dropped
  // Before the referral capture so a URL carrying ?ref keeps it through this hop
  // and is credited on the next. GET/HEAD only: a POST must not be redirected.
  if (req.method === 'GET' || req.method === 'HEAD') {
    const search = legacyProductSearch(req.nextUrl);
    if (search) return permanent(search, LONG_CACHE);

    // A plain URL, not req.nextUrl.clone(): NextURL re-applies the request's
    // trailing slash, which turned /old/ into /blog/new/ — a non-canonical
    // target that then needs a second hop.
    const url = new URL(req.url);
    let moved = false;
    let cache = LONG_CACHE;

    if (needsLegacyMap(pathname) || isSlugRedirectCandidate(pathname) || MODEL_PAGE.test(pathname)) {
      const map = await getSlugRedirectMap();
      const legacy = resolveLegacyRoute(pathname, map);
      if (legacy?.kind === 'gone') return gone();
      const target = legacy?.to ?? resolveSlugRedirect(pathname, map);
      if (target) {
        url.pathname = target;
        moved = true;
        // Short edge cache: a redirect-table row or a rename can be undone, and
        // a long-cached 301 would then point away from a live page.
        cache = SHORT_CACHE;
      }
    }
    if (removeLegacyParams(url)) {
      moved = true;
      // WordPress's trailing slash goes too, saving Next's own slash redirect a hop.
      if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
    }
    if (moved) return permanent(url, cache);
  }

  // ── Affiliate referral link ─────────────────────────────────────────────────
  // Placed after the API and 410 short-circuits (neither can carry a ?ref) and before
  // the nonce/CSP work, so the ~100% of requests with no `ref` pay only one
  // searchParams lookup, and the one that does have it never builds a CSP for a
  // response that is about to be thrown away as a redirect.
  const referralRedirect = captureReferral(req);
  if (referralRedirect) return referralRedirect;

  // Pick the policy for this route. Static routes must never receive a nonce —
  // see STRICT_CSP_PREFIXES for why that combination is fatal and silent.
  const strict = isStrictCspPath(pathname);

  // crypto.randomUUID() is available in the Edge runtime (Web Crypto API).
  // Minted only on the strict path: on a public route it would be dead weight
  // in a header that no script can use.
  const nonce = strict ? Buffer.from(crypto.randomUUID()).toString('base64') : null;
  // Falling back to the public policy if hashing fails is deliberate: a strict
  // route served a slightly weaker CSP still WORKS, whereas an unhandled throw
  // here 500s the page outright. Degrade, never black out — and /checkout is on
  // this path.
  let csp: string;
  try {
    csp = nonce ? await buildStrictCsp(nonce) : buildPublicCsp();
  } catch (err) {
    console.error('[middleware] strict CSP build failed; falling back to public policy', err);
    csp = buildPublicCsp();
  }

  // Build a "proceed" response that forwards the nonce to server components via
  // the x-nonce request header and sets the CSP response header. Optionally
  // appends Set-Cookie headers (from a silent refresh).
  const proceed = (extraSetCookies?: string[]) => {
    const pageHeaders = new Headers(req.headers);
    // Only strict routes get x-nonce. A statically rendered layout that read it
    // would bake ONE request's nonce into HTML served to everyone — worse than
    // having none, because it looks like it works.
    if (nonce) pageHeaders.set('x-nonce', nonce);
    // /products?page=N: hand the query to the listing layout, which can still answer
    // a real 404 for a page past the end (lib/productsListGate.ts). Deleted first so
    // a value sent by a client is never what the layout reads.
    pageHeaders.delete(PRODUCTS_QUERY_HEADER);
    const listQuery = forwardedProductsQuery(pathname, req.nextUrl.search);
    if (listQuery) pageHeaders.set(PRODUCTS_QUERY_HEADER, listQuery);
    const res = NextResponse.next({ request: { headers: pageHeaders } });
    res.headers.set('Content-Security-Policy', csp);
    // Internal search results: crawlable (robots.txt allows them) but never indexed.
    if (isInternalSearch(pathname, req.nextUrl.searchParams)) {
      res.headers.set('X-Robots-Tag', SEARCH_ROBOTS_HEADER);
    }
    if (extraSetCookies) {
      for (const cookie of extraSetCookies) res.headers.append('Set-Cookie', cookie);
    }
    return res;
  };

  const isProtectedRoute = PROTECTED_ROUTES.some(r => pathname.startsWith(r));
  const isAdminRoute     = ADMIN_ROUTES.some(r => pathname.startsWith(r));
  const isStaffRoute     = STAFF_ROUTES.some(r => pathname === r || pathname.startsWith(`${r}/`));
  const isLogin          = pathname === '/login';

  // A role that may not open this route, given its verified token role.
  const roleBlocked = (role?: string) =>
    (isAdminRoute && role !== 'admin') || (isStaffRoute && role !== 'staff' && role !== 'admin');

  // Public, non-login route — nothing to authenticate; just apply CSP.
  if (!isProtectedRoute && !isAdminRoute && !isStaffRoute && !isLogin) {
    return proceed();
  }

  // From here the route touches auth — a JWT secret is mandatory (fails loud).
  const secret = getJwtSecret();
  const accessToken = req.cookies.get('accessToken');

  // ── UX: redirect already-authenticated users away from /login ────────────────
  if (isLogin) {
    if (accessToken?.value) {
      const { valid } = await verifyToken(accessToken.value, secret);
      if (valid) return NextResponse.redirect(new URL('/', req.url));
    }
    return proceed();
  }

  const loginUrl = () => {
    const url = new URL('/login', req.url);
    // Carry the query string, not just the pathname. Dropping it meant a customer sent
    // here from `/orders?status=delivered` signed in and landed on a bare, unfiltered
    // `/orders` — the view they were looking at is gone. `searchParams.set` encodes the
    // whole thing into one value, and the login page re-validates it through
    // `safeInternalPath`, so this stays a same-origin path and nothing more.
    url.searchParams.set('redirect', `${pathname}${req.nextUrl.search}`);
    return url;
  };

  // ── Path A: access token present — verify it ─────────────────────────────────
  if (accessToken?.value) {
    const { valid, role } = await verifyToken(accessToken.value, secret);
    if (valid) {
      if (roleBlocked(role)) {
        console.warn(`[middleware] Role '${role}' blocked from ${pathname}`);
        return NextResponse.redirect(new URL('/', req.url));
      }
      return proceed();
    }
  }

  // ── Path B: token missing or expired — attempt silent refresh ────────────────
  const refreshed = await silentRefresh(req, secret);
  if (refreshed) {
    if (roleBlocked(refreshed.role)) {
      console.warn(`[middleware] Role '${refreshed.role}' blocked from ${pathname} after refresh`);
      return NextResponse.redirect(new URL('/', req.url));
    }
    // Let the request through; new cookies + CSP + nonce ride on the response.
    return proceed(refreshed.setCookies);
  }

  // ── Path C: both tokens invalid — send to login and clear cookies ────────────
  const response = NextResponse.redirect(loginUrl());
  response.cookies.delete('accessToken');
  response.cookies.delete('refreshToken');
  return response;
}

export const config = {
  matcher: [
    // API proxy routes — Origin header removal.
    '/api/v1/:path*',
    // All page routes — CSP/nonce (+ auth on protected routes). Exclude Next.js
    // internals and static assets so the Edge function does not run on every
    // static file request.
    '/((?!_next/static|_next/image|favicon\\.ico).*)',
  ],
};
