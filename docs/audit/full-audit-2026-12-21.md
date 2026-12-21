# Full audit — 21 Dec 2026

Scope: the storefront (autobacsindia.com, `Front-end/web`), the staff panels (`/team`, `/hr`, `/admin`), the backend (`Back-end/server`), and the five Expo apps in `Mobile/` (Roavion customer app, RV Team, RV Workspace, RV Chats, Partner). Feature switches were out of scope; the `feature-flags` session covers them.

Base: `origin/develop` at `3e1c04e8`, which carries release #1349.

## How it was checked

| Area | Method |
|---|---|
| Live site | Read-only `curl`: status, timing, headers, canonical/meta/JSON-LD on about 25 pages, 69 sampled sitemap URLs, about 200 internal links, robots.txt, `/api/health`. No logins, no forms submitted. |
| Money path | End-to-end code read: cart → pricing → `POST /orders` → Razorpay create/verify/webhook → fulfilment → reconciliation sweep → refunds; plus the website and app checkout clients. |
| Backend (rest) | Code review: auth/session, role guards, rate-limit keys, CORS, uploads, NoSQL injection, pagination, cache purge on write, scripts, cron locks, queues, index rules. |
| Staff panel and storefront code | Code review of `src/app/team`, `/hr`, `/admin`, SEO wiring, error boundaries, hardcoded hosts. |
| Apps | Re-checked every must-fix bug from the 18 Dec apps audit against the code and commits; scanned for new high-impact bugs and config issues. |
| CI | The last `develop` and `main` runs (Backend full suite, Frontend CI, Security) were all green before this work. |

Nothing was written to production: no data, no `--apply`, no cache purge, no Railway or Vercel changes. No real messages, payments or refunds were sent.

## Health at a glance

- Live: home 0.5 s, `/api/health` OK, HSTS preload plus a strict CSP, `x-frame-options: DENY`. Unknown slugs give a real 404. The sampled sitemap URLs had no 404s, and no `wp-content` image URLs remain.
- The money path's core rules hold:
  - the verified webhook is the only thing that fulfils an order;
  - server pricing ignores client prices;
  - the paid and cancelled guards work;
  - refunds are capped and race-safe;
  - order details are snapshotted at creation.
- Apps: 24 of the 26 must-fix bugs from 18 Dec are fixed. One is partly fixed (see M-6), and one needed no code.

## Findings, ranked

"PR" = the fix opened by this audit, against `develop`. "Owner" = needs a decision or an action outside the repo.

### High

| # | Finding | Evidence | Status |
|---|---|---|---|
| H-1 | **Social login opened existing accounts without proof of email ownership.** Google with `email_verified=false`, or any Facebook email, logged straight into the matching account, including staff and admin. A company account whose access was removed could still get in by Google. | `routes/auth.js` `findOrCreateSocialUser` (~918); Google ~1394, Facebook ~1527 | **PR #1352** |
| H-2 | **A second charge was possible while a payment was confirming.** Razorpay captured the money, the browser's verify call failed, and Retry on My Orders opened a *new* Razorpay order. | `routes/razorpay.js` create-order (no in-flight check); `app/orders/[id]` Retry | **PR #1357** |
| H-3 | **The missed-payment sweep could starve newer orders.** It always took the oldest 50 in a 24 h window, so with more than 50 abandoned checkouts a paid order whose webhook was lost waited up to 24 h. | `repositories/orderRepository.js` `findStuckAwaitingPayment` sorted `createdAt: 1`, limit 50 | **PR #1355** |
| H-4 | **Each Retry Payment replaces `razorpayOrderId`.** The sweep and the offer check then cannot see a capture on an *earlier* Razorpay order: that order can expire with the money held, or fail an offer check forever. | `routes/razorpay.js` create-order overwrites; `razorpayService.reconcileOrder` reads only the current id | **Owner / design.** Needs a small schema change (`razorpayOrderIds[]`) plus sweep changes. H-2 already blocks the common way into it. Proposed as a follow-up |
| H-5 | **77 DB scripts connect with `autoIndex` left on.** Running one via `railway run` builds every declared index on production. This includes the repo's own reference script. | e.g. `scripts/purge-test-account-data.js:236` | **PR #1358**, plus a CI guard test |

### Medium

| # | Finding | Evidence | Status |
|---|---|---|---|
| M-1 | The website sent no Idempotency-Key on Place Order. A lost reply left a hidden unpaid order holding the coupon and points, with the cart already emptied; the retry then failed. | `Front-end/web/src/app/checkout/page.tsx` ~803 | **PR #1356** |
| M-2 | Public `/media/gallery` and `/media/videos` had no limit clamp (`limit=0` read the whole collection, `abc` gave a 500) and took a raw regex filter. | `routes/media.js` ~417, ~439 | **PR #1354** |
| M-3 | The brand import and WordPress sync wrote prices and stock with no cache purge (Redis, Cloudflare, Next). | `services/brandProductImportService.js`, `services/wordpressSyncService.js` | **PR #1359** |
| M-4 | The cron lock was released with a bare `DEL`. With 2 replicas, an overrunning job deleted the other copy's lock, so the job could run twice. | `services/cronService.js` `withDistributedLock` | **PR #1361** |
| M-5 | Partner app: changing the password signed out other phones but kept them getting notifications (up to 120 days). | `services/supplierPortal/auth.js` `changePassword` | **PR #1362** |
| M-6 | Customer app "price low→high" can still skip products with the same price between pages: page-number paging, and no `_id` tie-breaker in the Atlas sort. | `services/atlasSearchService.js:827`; `Mobile/roavion/src/components/ProductListing.tsx:167` | **Follow-up.** A search change needs `npm run verify-atlas-search` on a live cluster |
| M-7 | Post-payment side effects (confirmation email, WhatsApp, invoice job, staff alert) are fire-and-forget after commit. A crash or Redis blip at that moment loses them, and a webhook retry does not re-send. | `services/razorpayService.js` `_afterOrderPaid` (~882) | **Follow-up** (outbox flag + sweep), money path |
| M-8 | Google/Facebook sign-in has no per-browser `state` nonce (login CSRF): a victim can be silently signed into an attacker's account. | `routes/auth.js` ~1086, ~1249 | **Follow-up** |
| M-9 | `cf-connecting-ip` is trusted from any caller. If the Railway origin is reachable directly, rate limits and the Redis-monitor IP allowlist can be bypassed. | `middleware/rate-limit/clientIp.js:31`, `app.js:87` | **Owner**: confirm the origin is only reachable through Cloudflare (or lock it), then the code can trust the header only from Cloudflare IPs |
| M-10 | Most `/team/*` pages are gated only by "is staff", not by team. A sales member can open `/team/bank-transfers` by URL. Data safety depends on each API's own scoping (not verified page by page). | `app/team/layout.tsx`; only `marketing`, `installers` and `return-refunds` check the team | **Follow-up**: a route→teams map checked in the layout, plus a backend spot-check |
| M-11 | `/team` and `/hr` have no `error.tsx`, so one bad API reply crashes the whole panel to the root error page. | `app/admin/error.tsx` exists; team/hr do not | **PR #1364** |
| M-12 | `/products?page=N` sets its canonical to page 1, so Google folds pages 2+ into page 1. | `app/products/(list)/page.tsx:17` | Follow-up (SEO) |
| M-13 | The root layout gives every page the homepage as canonical unless the page overrides it. Harmless today (those pages are noindex), but a trap for new pages. | `app/layout.tsx:74` | Follow-up (SEO) |
| M-14 | Long admin forms (product, blog, coupon, payroll) have no unsaved-changes guard. | no `beforeunload` anywhere in `src/` | Follow-up |

### Low

| # | Finding | Evidence | Status |
|---|---|---|---|
| L-1 | Three leftover warehouse endpoints were public, including a POST, and echoed internal errors. | `routes/warehouses.js` 246/268/292 | **PR #1360** |
| L-2 | A hard-coded admin email and password were in a script helper. | `utils/authHelper.js:17` | **PR #1360**. **Owner**: confirm no real account uses that password (it is still in git history) |
| L-3 | RV Workspace signed staff out on any 4xx from `/auth/refresh`, for example a 404 during a deploy. | `Mobile/rv-workspace/src/api/http.ts:199` | **PR #1363** |
| L-4 | The admin layout calls `redirect()` inside `try`, so the redirect is swallowed: a wrong-role session goes to /login, and a false error is logged. | `app/admin/layout.tsx:35-70` | **PR #1364** (with an 8 s timeout on the check) |
| L-5 | The staff auth check fetch has no timeout, and a 5xx sends signed-in staff to /login. | `app/team/staffSession.ts:28` | Follow-up |
| L-6 | Admin order list, reviews, users, returns and vehicles use `skip` paging. | `orderRepository.findAllAdmin:1099` and others | Follow-up (standards; collections are still small) |
| L-7 | `/health` always says healthy, even with the DB down, and exposes memory, Node and platform details. | `app.js:894` | Follow-up. Check first whether Railway's health check depends on it |
| L-8 | `/orders/guest` can attach an unpaid order to a registered user found by email, and stores the magic-link token raw while the verifier compares a hash. | `controllers/orderController.js` ~655/718 | Follow-up. The web checkout requires login, so this is reachable only by direct API calls |
| L-9 | Token introspection ignores `sessionVersion` and the rotated secrets. | `services/tokenIntrospection.js` | Follow-up (admin-only) |
| L-10 | CORS allows any scheme and any subdomain of `FRONTEND_URL`, including `http://`. | `app.js:673` | Follow-up |
| L-11 | `/about` and `/shop` redirect with 307 (temporary). | `app/about/page.tsx:4`, `app/shop/page.tsx:11` | Follow-up |
| L-12 | Dead client-side cart total code (unused). | `lib/cartStorage.ts:342`, `lib/enhancedCartStorage.ts:448` | Follow-up: delete |
| L-13 | A blog slug contains an emoji. | `/blog/%f0%9f%9a%97-how-to-create-…` | Owner: re-slug the post with a 301 |
| L-14 | `scripts/check-vehicle-mappings.js` is broken (its content is duplicated, so `mongoose` is declared twice). | `node --check` | Follow-up: delete or fix |
| L-15 | The customer app has no over-the-air updates (`expo-updates`), so every JS fix would need a store review after launch. | `Mobile/roavion/app.json` | **Owner**: add OTA before the first store build |
| L-16 | RV Team asks for background location, which needs the Play Store declaration form and a video before store submission. | `Mobile/autobacs-team/app.json` | Owner (store paperwork) |

### Known and left as decided

- **14 missing DB indexes:** known. Reported here and not built (needs owner approval; `npm run audit-index-drift`).
- WhatsApp AI replies are off (`AI_REPLY_MODE=off`), stock is the manual in/low/out label, and the 3D garage is behind its switch, all as decided.

## What was not tested

- Nothing was run against Razorpay test keys or a real browser checkout; the local Razorpay keys are placeholders.
- `npm run verify-atlas-search` was not run, because no search code was changed.
- Mobile apps were not run on a device. Their pure-logic tests were run where they exist.
- The staff panels were not signed into (no real staff passwords used); they were reviewed in code only.
- Production logs and Sentry were not re-read; see the 10 Dec backend check for the last pass.

## Fix PRs (all to `develop`, small, one topic each, each with a regression test)

| PR | Fixes | Money path? |
|---|---|---|
| #1352 | H-1 social login linking | no (auth) |
| #1354 | M-2 public media lists | no |
| #1355 | H-3 sweep starvation | **yes** |
| #1356 | M-1 website Idempotency-Key | **yes** |
| #1357 | H-2 no second charge while confirming (+ app outcome) | **yes** |
| #1358 | H-5 scripts `autoIndex: false` + CI guard | no |
| #1359 | M-3 import cache purge | no |
| #1360 | L-1, L-2 warehouse endpoints, hard-coded login | no |
| #1361 | M-4 cron lock owner release | no |
| #1362 | M-5 Partner password change → forget phones | no |
| #1363 | L-3 RV Workspace refresh sign-out | no |
| #1364 | M-11, L-4 panel error screens, admin gate | no |

## Owner actions

1. **Review and merge the three money-path PRs** (#1355, #1356, #1357).
2. **Confirm no real account uses the password that was in `utils/authHelper.js`** (`admin@autobacs.com`). It is still in git history.
3. **Railway origin (M-9):** confirm the backend is only reachable through Cloudflare, or lock it.
4. **Decide on H-4** (keep the history of Razorpay order ids so the sweep can see earlier attempts): a small schema change plus a sweep change.
5. **Customer app over-the-air updates (L-15):** add them before the first store build.
6. Known, unchanged: the 14 missing DB indexes. They need your go-ahead to build.
