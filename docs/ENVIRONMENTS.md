# Environments — Dev vs Prod separation

How configuration is split across three tiers: **dev** (local, `npm run dev`), **test/staging**
(the `develop` branch, deployed), and **prod** (the `main` branch, deployed). Backend runs on
Railway, frontend on Vercel.

> The live customer site is still WooCommerce/WordPress. The "prod" tier here is the
> replacement stack; it becomes customer-facing at cutover. See root
> [CLAUDE.md](../CLAUDE.md) "Migration status" and
> [RUNBOOK-cdn-redis-vercel.md](RUNBOOK-cdn-redis-vercel.md).

## Deploy tiers & branch → environment

Two long-lived branches, **no feature branches**: commit to `develop`, verify on the test tier,
then merge `develop` → `main` to release. Both apps auto-deploy on push.

| Branch | Backend (Railway env) | Frontend (Vercel) | Data |
|---|---|---|---|
| `develop` | project `bountiful-surprise`, env **test** | **Preview** deployment (per-branch alias) | `autobacstest` cluster, test Redis, ES off |
| `main` | project `bountiful-surprise`, env **production** | **Production** deployment | prod `cluster0`, Railway `Redis-Cache` (cache/sessions) + Railway `Redis` (queue), ES on |

Verified isolation (as of 2026-07): test and prod use **separate Atlas clusters**, **separate Redis**
(every tier uses per-env Railway Redis — private domains are environment-scoped; prod cache moved off
Upstash 2026-11, see [RUNBOOK-upstash-to-railway-redis.md](RUNBOOK-upstash-to-railway-redis.md)),
and email in test is caught by `EMAIL_REDIRECT_TO`. Search is Atlas Search, which lives inside each
tier's own cluster, so it is isolated too (Elasticsearch was removed 2026-12).

Gotchas specific to the test tier:
- `NEXT_PUBLIC_API_URL` is **build-time baked** — the Vercel **Preview** scope must set it to the test
  backend, or previews silently call prod.
- The test backend's `FRONTEND_URL` / `FRONTEND_URLS` must list the develop preview URL (for CORS/redirects).
- Railway's git source for the **test** env must be the `develop` branch (not `main`).

## The rule

| Tier | Backend config lives in | Frontend config lives in |
|---|---|---|
| **dev** | `Back-end/server/.env` (local, gitignored) | `Front-end/web/.env.local` (local, gitignored) |
| **prod** | **Railway dashboard** env vars | **Vercel dashboard** env vars (Production scope) |

`npm run dev` (backend: nodemon + dotenv; frontend: next dev) loads the local files. Those files
must point at **dev-only** backing services so local development can never touch production data.
The committed `.env.example` files are the contract — they document every variable but hold no secrets.

> **Why this matters:** before this split there was one environment — the local backend `.env` held
> the prod DB/Redis/Cloudinary, so `npm run dev` read and wrote production. The worst case is a local
> BullMQ worker pulling and processing **real prod jobs** off shared queue Redis.

## Backing services — provision a separate DEV instance for each

| Service | Dev instance | Prod instance |
|---|---|---|
| MongoDB (Atlas) | separate DB, e.g. `autobacs_dev` (same cluster is fine) | prod DB |
| Redis cache/sessions (`REDIS_URL`) | local Redis or a dev Railway Redis | prod Railway `Redis-Cache` service (private `redis://`) |
| Redis queue/rate-limit (`QUEUE_REDIS_URL`) | local Redis or a dev Railway Redis | prod Railway `Redis` service (private `redis://`) |
| Cloudinary | dedicated `dev/` folder/upload preset (or a dev cloud) | prod cloud |
| Email (Zoho ZeptoMail) | `EMAIL_REDIRECT_TO=<your inbox>`, or `ENABLE_EMAIL_NOTIFICATIONS=false` | prod ZeptoMail token |
| Razorpay | `rzp_test_*` + a test-mode webhook | `rzp_test_*` until cutover → `rzp_live_*` + live webhook |
| Google/Facebook OAuth | add `http://localhost:8080/...` redirect URIs to the app | prod redirect URIs |
| Release-slot trigger (`RELEASE_TRIGGER_TOKEN`) | **never set** (unset = off) | **production service only**: a fine-grained GitHub token for this repo with only *Actions: read and write*. Starts the Release slots workflow at each slot (`services/releaseSlots/trigger.js`). Never set it on the test environment |

> Redis gotcha: `server.js` runs a hard Redis preflight and **exits** if `REDIS_URL` is unreachable.
> TLS is used only for `rediss://` (hosted Redis such as Upstash); Railway's private network is plain
> `redis://`. All clients pass `family: 0` (`utils/redisTransport.js`) so `*.railway.internal` resolves
> over IPv6. After prod data/SEO migrations, flush Redis `route:*` / `public:*`.

## Variable matrix

Three buckets: **A = must differ** dev vs prod (isolation/safety critical), **B = safe to share**
(same value both tiers), **C = host-managed** (never set by hand).

### Bucket A — MUST differ dev vs prod

**Backend** (`.env` locally → Railway in prod):

| Var | Dev | Prod | Why |
|---|---|---|---|
| `MONGO_URI` | dev Atlas DB (`autobacs_dev`) | prod Atlas DB | **#1 risk** — never let dev write prod data |
| `MONGODB_URI` | = dev `MONGO_URI` (footgun, see below) | unset unless a prod script needs it | scripts/tests read this name |
| `REDIS_URL` | dev Redis | prod `Redis-Cache` (`${{Redis-Cache.REDIS_URL}}`) | dev must not poison prod cache |
| `QUEUE_REDIS_URL` | dev Redis | prod `Redis` (`${{Redis.REDIS_URL}}`) | **dev worker must not consume prod jobs** |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | `rzp_test_*` | `rzp_test_*` → `rzp_live_*` at cutover | test vs live mode. The ONLY copy of the key id: checkout gets it from create-order and the PDP EMI widget from `GET /payment-config/razorpay` — there is no frontend `NEXT_PUBLIC_RAZORPAY_KEY_ID` any more |
| `RAZORPAY_WEBHOOK_SECRET` | test-mode webhook secret | live-mode webhook secret at cutover | separate webhook endpoints |
| `SHIPROCKET_API_EMAIL` / `SHIPROCKET_API_PASSWORD` | blank (Shiprocket off) or a test API user | the dedicated Shiprocket **API user** (not the owner login) | check with `railway run npm run verify-shiprocket`; token cached in Redis `shiprocket:token` |
| `JWT_SECRET` | dev secret (≥64 chars) | prod secret (≥64 chars) | leaked dev token must not forge prod sessions; **must match frontend in same tier** |
| `FRONTEND_URL` | `http://localhost:3000` | `https://autobacsindia.com` | CORS/redirects; prod must be HTTPS (validateEnv enforces) |
| `FRONTEND_URLS` | `http://localhost:3000` | apex + www (+ Railway URL pre-cutover) | CORS allowlist |
| `GOOGLE_CALLBACK_URL` | `http://localhost:8080/api/v1/auth/google/callback` | prod callback | OAuth redirect per host |
| `GOOGLE_WORKSPACE_CLIENT_ID` / `_SECRET` | unset | separate "Internal" OAuth client | Department Google accounts (Admin → Google accounts). Redirect: `FRONTEND_URL` + `/admin/google-accounts/return`. Unset = the page says "not set up yet" |
| `FACEBOOK_REDIRECT_URI` | localhost | prod | same |
| `NODE_ENV` | `development` | `production` | gates validateEnv, cookie flags, logging |
| `CLOUDINARY_*` | dev cloud / `dev/` folder | prod | don't pollute prod media |
| `ANTHROPIC_API_KEY` | empty (slip reader off) or a dev key with a low spend limit | prod key (Railway only) | the payment-slip reader is off until set; every read is a paid API call. `SLIP_READER_MODEL` / `SLIP_READER_ENABLED` / `SLIP_READER_TIMEOUT_MS` are optional |
| `ZEPTOMAIL_SEND_MAIL_TOKEN` | token (+ `EMAIL_REDIRECT_TO`), or disabled | prod token | dev sends must not hit sender reputation or real customers |
| `EMAIL_FROM_ADDRESS` / `EMAIL_FROM_NAME` / `EMAIL_WELCOME_FROM_*` | `noreply@` / `info@autobacsindia.com` | same | must be on the domain verified in ZeptoMail |
| `CONSULTATION_NOTIFICATION_EMAILS` | unset (→ `sales@autobacsindia.com`) | unset, or the sales inbox(es) | where "new consultation request" alerts go; separate from `ADMIN_NOTIFICATION_EMAILS` (orders/payments/reviews), so changing one never moves the other |
| `OPS_NOTIFICATION_EMAILS` | unset (→ `ADMIN_NOTIFICATION_EMAILS`) | `operations@autobacsindia.com` | where day-to-day order alerts go (new paid order, customer cancellation, return requested). Unset/blank → the admin list. Refund-failed, refund-ready, return-refunded and review alerts always stay on `ADMIN_NOTIFICATION_EMAILS` |
| `PAYMENT_FAILED_EMAIL_DELAY_MINUTES` | unset (→ 30) | unset (→ 30) | minutes after a failed payment before the customer's "payment didn't go through" email; skipped if the order is paid by then. Shrink it for QA |
| `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_ACCESS_TOKEN` | **unset** (channel off), or Meta's test number + `WHATSAPP_TEST_RECIPIENTS` | the live number's id + permanent System User token | WhatsApp order updates are OFF unless both are set; off never affects emails. Only opted-in orders are messaged |
| `WHATSAPP_APP_SECRET` / `WHATSAPP_VERIFY_TOKEN` | unset | app secret + a long random verify token | `/api/v1/webhooks/whatsapp`: signature check on every event (unset secret → 503, bad signature → 401) and Meta's subscribe handshake |
| `EXOTEL_WEBHOOK_TOKEN` | unset (call log off), or any 24+ char test value | a long random value (`openssl rand -hex 24`), Railway only | the secret in the two Passthru URLs of the Exotel call flow (`/api/v1/webhooks/exotel/<token>/start` and `/end`). Unset/short → every report 503; wrong → 404. Change the env var and both Passthru URLs together. Then run `npm run create-call-indexes -- --apply` once |
| `EXOTEL_API_KEY` / `EXOTEL_API_TOKEN` | unset | Exotel → API Credentials | only to **play** call recordings in the Calls page (Exotel recordings are private). Unset → "Play" answers 503; calls are still logged |
| `GA4_PROPERTY_ID` | **unset** | the numeric Google Analytics property id | the site badge "N people visited in the last 7 days", fetched hourly with `GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON`'s account, which must be a **Viewer** of the property (and the *Google Analytics Data API* enabled in its Google Cloud project). Unset → `WEEKLY_VISITORS` |
| `WEEKLY_VISITORS` | **unset** (badge shows the live count) | `<people>@<last day>`, e.g. `12912@2026-12-22` | the site badge "N people visited in the last 7 days". The hand-typed fallback for `GA4_PROPERTY_ID`. A REAL figure from Google Analytics (Active users, last 7 days); it stops showing 8 days after its last day |
| `PRODUCT_VIEWERS_MIN` | **unset** | **unset** (25) | smallest "N people viewed this in the last 28 days" shown on a product page. The figures are not env vars: `scripts/import-product-viewers.js` |
| `CUSTOMER_NO_EXTRA_PAYMENT` | `off` | `off`, or the start day `YYYY-MM-DD` | "shipping is paid, please do not pay the delivery agent", once per order just before delivery (email; WhatsApp too once `WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT` names the approved template). Only parcels shipped on/after that day. `CUSTOMER_PROGRESS_UPDATES=off` stops it too |
| `WHATSAPP_TEST_RECIPIENTS` | your own test numbers | **unset** | while on Meta's test number, only these receive; remove at go-live |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` / `WHATSAPP_GRAPH_VERSION` / `WHATSAPP_TEMPLATE_LANGUAGE` / `WHATSAPP_TEMPLATE_*` | unset (defaults) | unset unless Meta renamed a template | see `Back-end/server/.env.example` |
| `CAREERS_NOTIFICATION_EMAILS` / `CAREERS_FROM_EMAIL` | unset | the careers mailbox | the careers mailbox gets **employment email only** — job-application alerts go there, every store email skips it (`utils/careersMailbox.js`) |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` | unset / `development` | prod DSN / `production` | keep dev noise out of prod |
| `SENTRY_TRACES_SAMPLE_RATE` | unset | unset (`0.01`) | share of requests whose timing is sent; the plan allows 5M spans a month and `0.1` used them up in 23 days |
| `SLACK_WEBHOOK_URL` | **unset locally** | prod webhook | dev 5xx must not page the team |
| `COOKIE_DOMAIN` / `COOKIE_SAMESITE` | unset / `lax` | `.autobacsindia.com` / set at cutover | cross-subdomain cookies only in prod |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | dev seed creds | prod seed creds (set, run `seed:admin`, remove) | separate admin per DB |
| `COMPANY_*` (`NAME`/`GSTIN`/`ADDRESS`/`CITY`/`STATE`/`PINCODE`/`PHONE`/`EMAIL`/`LOGO_URL`) | dev placeholders | real legal entity details | printed on the invoice PDF (see `config/company.js`) |
| `INVOICE_STORE_CLOUDINARY` | `false` | `false`/`true` | optional: archive invoice PDFs to Cloudinary (email always attaches regardless) |
| `CALL_TURN_URLS` / `CALL_TURN_SECRET` | unset (calls direct-only) | the relay's `turn:…?transport=tcp` + its `TURN_SECRET` | team-chat call relay ([infra/turn/README.md](../infra/turn/README.md)); a leaked dev secret must not mint prod relay passwords. `CALL_STUN_URLS`, `CALL_TURN_TTL_SECONDS`, `CALL_RING_SECONDS`, `CALL_STALE_SECONDS` are optional tuning (Bucket B) |

**Frontend** (`.env.local` locally → Vercel in prod):

| Var | Dev | Prod | Why |
|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:8080` | `https://api.autobacsindia.com` | `/api/*` rewrite target |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | `https://autobacsindia.com` | build-time baked site URL |
| `JWT_SECRET` (server-side, NOT public) | = backend dev `JWT_SECRET` | = backend prod `JWT_SECRET` | edge middleware verifies backend JWTs |
| `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_LOGROCKET_APP_ID` | dev project or unset | prod project | keep dev events out of prod analytics |
| `NEXT_PUBLIC_ALLOW_WP_IMAGES` | `true` | `true` pre-cutover → `false` after Cloudinary migration | env-gates legacy `autobacsindia.com/wp-content` image allowlist in `next.config.ts` |

### Bucket B — safe to SHARE (same value both tiers)

Tuning/config with no data or identity coupling: `JWT_EXPIRE`, `JWT_ADMIN_EXPIRE`,
rate-limit maxes (`REGISTER_/LOGIN_/FAILED_LOGIN_RATE_LIMIT_MAX`), inventory settings
(`STOCK_RESERVATION_TIMEOUT`, `LOW_STOCK_THRESHOLD`, `ENABLE_SPLIT_SHIPMENTS`,
`STOCK_SYNC_FREQUENCY`), notification retry, `CACHE_VERSION`. `GOOGLE_CLIENT_ID/SECRET`
and `FACEBOOK_CLIENT_ID/SECRET` can be shared (one app, multiple redirect URIs) — only the
`*_CALLBACK_URL` / `*_REDIRECT_URI` differ. `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` is
prod-only meaningful.

### Bucket C — HOST-managed, NEVER set manually

Auto-injected by the platform; setting them by hand breaks detection:
`RAILWAY_*` (`RAILWAY_PUBLIC_URL`, `RAILWAY_DEPLOYMENT_ID`, `RAILWAY_ENVIRONMENT`), `DYNO`,
`CONTAINER`, `AWS_EXECUTION_ENV`, `CI`, `VERCEL`, `VERCEL_ENV`, `VERCEL_OIDC_TOKEN`.
`PORT` is host-assigned in prod — set it locally only.

### Legacy — keep OUT of runtime/prod

`WORDPRESS_*` / `WOOCOMMERCE_*` are migration-script-only, not server runtime. Don't put them in the
prod dashboards. For a one-off import, keep them in a local `.env.migration` you source manually.

## Two footguns in the code

1. **`MONGODB_URI` ≠ `MONGO_URI`.** The server runtime reads `MONGO_URI`, but the one-off scripts in
   `Back-end/server/scripts/` and the test setup (`tests/setupEnv.js`) read **`MONGODB_URI`**. If
   `MONGODB_URI` ever points at prod, running any script silently hits prod. **Mirror it to the dev DB
   locally**, and don't set it in the Railway prod dashboard unless a specific prod script needs it.
2. **Cross-app `JWT_SECRET` coupling.** The frontend edge middleware
   ([Front-end/web/src/middleware.ts](../Front-end/web/src/middleware.ts)) verifies backend-signed JWTs
   using its own `JWT_SECRET`. Backend and frontend `JWT_SECRET` must be **identical within a tier** and
   **different across tiers**. A rotation must update BOTH apps in that tier.

## Where the code reads this (no code changes needed — fully env-driven)

- Backend validation/boot: [config/validateEnv.js](../Back-end/server/config/validateEnv.js) (fails fast
  in prod if `FRONTEND_URL`/`RAZORPAY_WEBHOOK_SECRET` missing or `FRONTEND_URL` not HTTPS; enforces
  `JWT_SECRET` ≥ 64 chars), DB connect: `config/db.js`.
- Frontend proxy: `Front-end/web/next.config.ts` rewrites `/api/*` → `${NEXT_PUBLIC_API_URL}/api/v1/*`.

## Setup checklist

1. Provision the dev instances in the table above (Atlas DB, 2× Redis, ES, Cloudinary, email,
   Razorpay test webhook, OAuth localhost redirect URIs).
2. Backend dev: copy `Back-end/server/.env.example` → `.env`; fill Bucket A dev + Bucket B; generate a
   fresh dev `JWT_SECRET`; set `MONGODB_URI` = dev `MONGO_URI`; leave `SLACK_WEBHOOK_URL` / prod
   `SENTRY_DSN` unset.
3. Backend prod: set Bucket A prod + Bucket B in the Railway dashboard; `NODE_ENV=production`.
4. Frontend dev: copy `Front-end/web/.env.example` → `.env.local`; point at the local backend; set
   server-side `JWT_SECRET` = backend dev secret.
5. Frontend prod: set the same vars in the Vercel dashboard (Production scope); `JWT_SECRET` = backend
   prod secret.

## Rotating a secret

- `JWT_SECRET`: update **both** the backend and frontend of that tier together (else edge auth breaks).
- Service credentials (Razorpay/Cloudinary/ZeptoMail/Redis/Mongo): rotate the dev and prod instances
  independently. General rotation runbooks: `SECRETS_ROTATION_GUIDE.md`.
