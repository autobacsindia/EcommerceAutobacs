# Checkout & payment flow audit — 12 Dec 2026

**Type:** audit only. No code changed.
**Code checked:** `main` at `61746d41`, the version customers are running.
**Earlier audit:** checkout drop-off audit of 21 Nov (session notes, artifact). Where this one re-checks it, that is marked below.

## How this was checked

| What | How | Result |
|---|---|---|
| Code read end to end | cart → checkout steps → PIN/delivery fee → coupon → `POST /orders` → `create-order` → Razorpay popup → `verify-payment` → webhook → `processPaymentSuccess` → success page / emails / WhatsApp → reconciliation sweep | Findings below |
| Existing payment safety tests | `razorpayWebhookRace`, `razorpayPaymentSafety`, `paymentRaceGuards`, `staleCheckoutHolds`, `deliveryFeesCheckout`, `payment.integration` | **91 of 91 pass** (duplicate webhook, callback-vs-webhook race, amount mismatch, stale holds) |
| Local run in a browser | Backend and storefront from this branch, against the **test** cluster (`autobacstest`), at phone width (375 px) with a fresh test account | Walked cart → address → payment → review → Place Order |
| Live site, read-only | `www.autobacsindia.com/cart` and `/checkout`, desktop Chrome, signed-in store account. Nothing was clicked that changes anything. | Timings and console below |

**Couldn't test:**
- **The Razorpay popup itself.** The local `.env` has placeholder Razorpay keys (`rzp_test_your…`), not real test-mode keys. So there was no popup, no test card or UPI, no "payment failed" or "closed popup" run, and no real OTP or bank pages. These cases were checked in code only.
- **Live webhook delivery.**
- **Prod order data** was checked read-only after your OK (see "Prod data" below).
- **Phone timings on the live site.** Chrome can't go narrower than 500 px. The 11 Dec notes already have phone timings for the other pages.
- **Sentry.** No access from this Mac.

---

## Top 5 (ranked by customer harm)

### 1. A customer who has paid can be shown an error and pay a second time
**Type:** Risk (money). **Confidence:** high, from reading the code.

**What the customer sees:**
1. Razorpay takes the money.
2. Our "verify" step fails or takes longer than 30 s. The customer gets a red error ("Payment verification failed", "Request timeout exceeded", or "Session validation failed" for a guest who took more than 30 minutes).
3. They stay on checkout with **Place Order** clickable again. Nothing says the money is safe, and nothing checks for the confirmation.
4. If they click again before Razorpay's confirmation reaches us, a **second order and a second charge** can happen. That needs a manual refund.

**Same family:** the **Retry Payment** button on the order page stays visible while the page says "Payment received — confirming". The server only refuses a retry once the order is marked paid.

**Where:**
- `Front-end/web/src/hooks/useRazorpay.ts:239-251` (the error branches of `handler`)
- `Back-end/server/routes/razorpay.js:273-505`:
  - verify returns 400/403/503 after the signature has already passed
  - it makes an extra `payments.fetch` call whose result is never used, at `services/razorpayService.js:365`
- `Front-end/web/src/app/orders/[id]/page.tsx:366` (`canRetryPayment`)

**Fix:**
- **Website:** on any verify failure, do what success does. Set the "awaiting confirmation" marker and send the customer to `/orders/:id`, which already re-checks until the webhook lands, with "We're confirming your payment — please don't pay again". Hide Retry while that check is running.
- **Server:**
  - drop the unused `payments.fetch`
  - once the signature is valid, answer "received, confirming" rather than an error
  - refuse `create-order` when the existing Razorpay order already has a captured or authorised payment

### 2. If the payment step can't open, the customer is left on a dead checkout with an empty cart
**Type:** Bug. **Confidence:** **reproduced locally.**

**What the customer sees** (local run: Place Order, then Razorpay's order call fails):
1. A red toast with Razorpay's raw wording: *"Failed to create Razorpay order: Authentication failed"*.
2. They are left on the Review step. It still shows the item and ₹3,910, and Place Order is clickable.
3. Clicking again says **"Your cart is empty"**. That is a dead end; the only way out is My Orders → the order → Retry Payment.

**Why:** the server empties the cart when the order is created, before any payment (`services/orderService.js:304`). The same empty cart hits a customer who closes the Razorpay popup.

**Also:** coupon, campaign and points holds lapse after 2 hours. After that, Retry Payment says "This checkout expired. Please place the order again" while the cart is empty. The customer has to rebuild it item by item with "Buy Again".

**When it happens:**
- any Razorpay outage or slow response; the SDK calls have no timeout (see #6)
- the Razorpay script being blocked (see #7)
- any popup close, which is common: on 21 Nov, 138 of 285 web orders opened the popup and closed it without trying

**Fix:** keep the cart until payment is captured. Clear it in the fulfilment routine, not at order creation. On the website, when `create-order` fails, send the customer to `/orders/:id` with a friendly "Payment didn't open — tap Retry" message, not a raw error. This touches order creation, so it needs your yes.

### 3. After a successful payment, a failed "clear cart" call can leave the customer stuck on checkout
**Type:** Bug. **Confidence:** high, from reading the code.

**What happens:** after verify succeeds, the website does `await clearCart(); router.push('/order/:id/success')`.
- If the clear-cart call fails (weak signal, a 5xx), the jump to the success page never happens. The customer sits on checkout with "confirming…" and an enabled Place Order, the same risk as #1.
- Even when the call works, it shows the full-page "Loading checkout…" spinner for a moment and adds a server round trip before the success page.
- The call is redundant: the server already emptied the cart at order creation.

**Where:** `Front-end/web/src/app/checkout/page.tsx:330-331`, `context/CartContext.tsx:409`.

**Fix:** go to the success page first; clear the local cart in the background and ignore errors. This is website-only, but it is on the payment path.

### 4. The missed-payment safety net can stop reaching new orders
**Type:** Risk (money). **Confidence:** high on the code; how often it bites depends on traffic.

**What happens:** every 10 minutes, the reconciliation sweep asks Razorpay about unpaid orders aged 10 min–24 h. It takes the **50 oldest** (`repositories/orderRepository.js:1080-1092`, `BATCH=50`).
- Abandoned checkouts stay in that window for 24 hours.
- On a busy day with more than 50 of them, every run re-checks the same old 50. A fresh paid order whose webhook was missed is never reached. The customer paid but sees "awaiting payment" until staff notice.

**Related gaps:**
- Each retry overwrites `order.razorpayOrderId`. A late UPI payment on the *first* Razorpay order is never looked at.
- A payment left "authorised" but not captured is ignored. Razorpay refunds it on its own after about 5 days, with no alert.

**Fix:**
- sort newest-first or walk with a cursor, and skip orders Razorpay says had no attempt
- keep every Razorpay order id per order and check them all
- alert on "authorised"

This is the money path, so it needs your yes.

### 5. Checkout page jumps and blanks while you use it
**Type:** Slowness / confusing UX. **Confidence:** measured live, plus code.

**Measured on live `/checkout` (desktop):**
- LCP 0.9 s (good).
- **CLS 0.128**, which counts as "needs improvement". Almost all of it (0.121) is one shift at 0.9 s, when the whole checkout block moves after the cart loads. On phones the jump is bigger.

**From code:**
- **Full-page blank.** Applying a coupon, the auto-apply on load, or a stock re-check flips the cart's loading flag, and **the whole checkout is replaced by a spinner**. On mobile, the scroll position and the karma-points choice are lost (`app/checkout/page.tsx:762`: `if (authLoading || cartLoading)`).
- **Total shows ₹0.00 first.** The Review summary shows **Total ₹0.00 / GST ₹0.00** until the price check returns. If the check fails, ₹0.00 stays, and Place Order is not disabled meanwhile (`components/checkout/CheckoutSummary.tsx`).

**Fix:**
- show the spinner only on the very first load (`cartLoading && !cart`, as the cart page already does)
- reserve the summary's height
- show "Working it out…" in place of ₹0.00, and keep Pay disabled until the server's total for the current PIN is in

These are website-only changes, not money logic.

---

## All findings

### Bugs

| # | What the customer sees | Where | Confidence | Fix |
|---|---|---|---|---|
| B1 | Dead checkout + "Your cart is empty" when the payment step fails or the popup is closed (Top #2) | `orderService.js:304`, `useRazorpay.ts` | Reproduced | Clear cart on fulfilment; redirect to the order page |
| B2 | Stuck on checkout after paying if clear-cart fails (Top #3) | `checkout/page.tsx:330` | High | Navigate first |
| B3 | Razorpay script blocked once (ad-blocker, flaky network) means **every** Pay attempt waits 10 s, then shows "Payment operation timed out", never the ad-blocker hint. Each attempt also leaves an orphan unpaid order, because the order is created before the script check. | `useRazorpay.ts` (`existingScript` branch, cached promise) | High | Re-inject the script when `window.Razorpay` is missing; clear the cached promise on failure; check the script **before** `POST /orders` |
| B4 | "Price changed" banner can show the old sale price after a sale ends: `GET /cart/validate` loads too few product fields (no `originalPrice`/`saleEndsAt`). It also hard-codes 18% GST, which makes a second pricing path. The banner and the button then show 2–3 different "totals". | `routes/cart.js:686,692`; `checkout/page.tsx:1368-1409` | High | Use `CART_PRODUCT_FIELDS`; drive the banner from `pricingService` quote only |
| B5 | Order page shows the raw status "**Awaiting_payment**" above "Awaiting payment" | `app/orders/[id]` (seen locally) | Reproduced | Use the friendly label only |
| B6 | Brand-new visitor on `/register` saw a "**Your session expired** — sign in again" pop-up | seen locally only, not confirmed live | Low | Don't show session-expired when there was never a session |
| B7 | `useRazorpay` adds `online`/`offline` listeners on every render and never removes them; checkout re-renders on each keystroke | `useRazorpay.ts:~131` | High | Register once in `useEffect` with cleanup |

### Slowness

| # | What | Measured / where | Fix |
|---|---|---|---|
| S1 | CLS 0.128 on `/checkout`, from one big shift at 0.9 s | Live, desktop | Reserve space, skeleton instead of spinner |
| S2 | Place Order runs **3 calls one after another**: `GET /cart/validate` → `POST /orders` → `POST /razorpay/create-order`. Only then does the popup open, with just "Processing…" on screen. | Code + local network log | Let `POST /orders` return the Razorpay order; staged messages ("Securing your order…", "Opening payment…") |
| S3 | Razorpay SDK calls (`orders.create`, `payments.fetch`, `orders.fetchPayments`) have **no timeout**. A slow Razorpay holds the customer up to the 120 s server timeout and stalls the safety sweep. | `services/razorpayService.js:160,365,1188` | 8–10 s timeout per call |
| S4 | Duplicate calls: the cart page loads `/cart` twice and the festive-campaign call twice; the Review step runs two price quotes side by side; `loyalty/me` is fetched twice | Live network log, code | De-duplicate (TanStack Query keys) |
| S5 | Whole checkout (1,579-line client component) renders only in the browser behind a spinner. JS on `/checkout` ≈ 650 KB compressed, including Meta pixel 100 KB. | Live | Skeleton first; split the Review step |
| — | Good: live cart LCP 0.57 s, checkout LCP 0.92 s (desktop, warm). No console errors on either page. Razorpay script is preloaded on `/checkout` only. | Live | — |

### Confusing UX

| # | What the customer sees | Where | Fix |
|---|---|---|---|
| U1 | Raw technical errors: "Failed to create Razorpay order: Authentication failed" (reproduced), "Request timeout exceeded" | `routes/razorpay.js:267,512` return `error.message` | Fixed friendly message, log the detail |
| U2 | Closing the popup moves the customer to `/orders/:id` with an unpaid order and an empty cart; going back to checkout shows nothing to buy | `useRazorpay.ts` `ondismiss` | Stay on Review with "Payment not completed — Try again", reusing the same order |
| U3 | Success page says green "**Confirmed**" / "Total Paid" before the webhook has confirmed; the fallback page says "confirmed" even when loading the order failed | `app/order/[orderId]/success` | Same "Payment received — confirming" wording and polling as the order page |
| U4 | Browser **Back** on Review leaves checkout entirely; a refresh goes back to step 1 and loses the address draft, payment choice and terms tick | `currentStep` is component state | Step in the URL (`?step=`), draft in `sessionStorage` |
| U5 | A well-formed but unknown PIN (tested 799999) is accepted with a delivery date and no warning; city/state stay blank for the customer to type | Reproduced locally | "We couldn't find this PIN — please check it" |
| U6 | Four steps where two would do: "Cart" repeats the cart page and "Payment" is one choice. The Place Order button has no amount on it and sits at the bottom of a long Review page, with no sticky pay bar on phones. | Code + local run | Merge steps; sticky "Pay ₹X" bar |
| U7 | Coupon box: no `autoCapitalize="characters"`/`autoCorrect="off"`; tapping a suggested coupon only fills the box (second tap needed) | `PromoCodeBox` | Small UI fix |
| U8 | Login is required before checkout (no guest checkout). Still true from 21 Nov; the guest code is unreachable. | `middleware.ts` | Owner decision |

### Risks (money / idempotency)

| # | Risk | Where | Fix |
|---|---|---|---|
| R1 | Second charge after a verify failure or a Retry during confirming (Top #1) | see Top #1 | see Top #1 |
| R2 | Sweep starves on busy days; only the latest Razorpay order id is checked; "authorised" payments are ignored (Top #4) | `orderRepository.js:1080`, `routes/razorpay.js:198` | see Top #4 |
| R3 | No idempotency key on `POST /orders`. A timeout after the server created the order, followed by a click, gives two orders; with a once-per-customer coupon the second says "already used". (A double-click is safe: tested, one order.) | `checkout/page.tsx` | Client `Idempotency-Key`, unique on the order |
| R4 | A real amount mismatch throws on every webhook retry and sweep, then the order is marked `expired` after 24 h although money was captured, with no refund flag | `razorpayService.js:1375-1385` | Record `amount_mismatch` with refund-due instead of throwing |
| R5 | `payment.failed` handling swallows database errors, so the webhook is marked done and the failure reason may be lost (captures unaffected) | `razorpayService.js:1618` | Rethrow so Razorpay retries |
| R6 | Coupon guessing: `/checkout/quote` allows 60/min + burst 20 per IP; `PUT /cart/coupon` shares the 300/min browsing limit. CLAUDE.md asks for strict limits on coupon-apply. (Keys correctly use the real client IP.) | `middleware/rate-limit/ecommerceLimiters.js:33`, `routes/index.js:163` | Dedicated ~10/min per IP+user |
| R7 | Google Ads `purchase` fires on the browser's "verified signature" marker, not on the webhook. Defensible (the signature is real), but not "verified fulfilment" as CLAUDE.md states it. | `PurchaseTracker.tsx:64` | Owner decision |
| R8 | Small: the client signature compare isn't timing-safe; payment-route limiters are in-memory (per Railway instance); dead fallback lookups in verify | `razorpayService.js:354`, `routes/razorpay.js:59-97,308,319` | Cleanup |

### Re-check of the 21 Nov findings

| 21 Nov finding | Now |
|---|---|
| Webhook dedupe key set before processing (failed events never retried) | **Fixed.** Claim → process → mark done; the claim is released on failure; 409 while in flight |
| Double capture on an already-paid order silently recorded | **Fixed.** `create-order` refuses a paid order; a duplicate capture is recorded and alerts Sentry and admin (refund still manual) |
| Cart cleared at order creation; coupon held 2–3 h | **Still present.** Holds now lapse at 2 h → see Top #2 |
| `payment.failed` reason never stored | **Fixed.** Stored on `order.paymentAttempts` (capped at 20) |
| Checkout steps don't scroll to top | **Fixed** (`useStepScroll`) |
| Cardless EMI "Terminal not found" | Not re-checked (Razorpay dashboard) |

### Verified OK
- **Webhook signature:** HMAC over the raw body, compared in constant time, mounted before the JSON parser and CSRF.
- **One fulfilment path:**
  - The callback writes nothing. Only the webhook and the sweep call `processPaymentSuccess`, inside a Mongo transaction with a unique index on the payment id.
  - Emails, WhatsApp, alerts and the Meta event fire after commit, once, via BullMQ.
  - Tests for duplicate webhook and race: pass.
- **Server computes the money:**
  - The server recomputes the total, delivery fee and coupon at order creation.
  - The Razorpay amount comes from the database.
  - Paid amount and currency are checked against the order.
- **Abuse limits:** keyed on the real client IP (`getClientIp` → `cf-connecting-ip`), never `req.ip`.
- **Double-click on Place Order:** one order. Tested locally; button disabled plus a ref guard.
- **Form messages:**
  - Invalid PIN (`000000`): clear message. Tested.
  - Invalid coupon: "Invalid coupon code". Tested. The discount comes only from the server quote.
- **Conversion events on refresh:** fire once per order per tab; Meta dedupes on `eventID = orderId`.

---

## Prod data (read-only, 12 Dec, last 30 days, website orders)

Run with the owner's OK through `railway run`. The script is native-driver, reads only, and prints counts and order ids only.

| Check | Result |
|---|---|
| Website orders | 125 |
| Paid | 25 (24 paid + 1 refunded), so **about 1 in 5 orders gets paid** |
| Not paid | 51 expired, 42 cancelled, 10 failed |
| **Paid but still "awaiting payment"** | **0** |
| **Razorpay payment taken but order not paid** | **0** |
| Unpaid orders older than 1 h still "pending" | 0 (the sweep and expiry are clearing them) |
| **Unpaid orders with no payment attempt at all** | **93 of 100**: the customer closed the payment window, or it never opened |
| Orders of ₹1 lakh or more | 10 placed, **0 paid** |
| Captured payments by method | UPI 12, credit card 8 (+2 refunded), EMI 3 (+1 refunded), netbanking 1 |
| Customer error reports, last 14 days | "closed the payment window" 18× (filed as noise); bank declines: not eligible 2×, insufficient funds 2×, card not enrolled 1×, debit instrument blocked 1×. **No site errors on checkout or verify.** |
| Webhook events, last 24 h | none recorded (no payments in that window) |

**What this means:**
- The money-safety layer is holding in practice. No customer is currently paid-but-unconfirmed, so Top #1 and #4 are risks, not current incidents.
- The biggest real loss is people who reach the payment window and leave: 93% of unpaid orders. Each of them gets an emptied cart (Top #2).
- On big tickets, 0 of 10 were paid in 30 days.

Fixing Top #2 (keep the cart, stay on Review with "Try again") is the change most likely to win back orders.

One gap: the 8 recorded attempts carried empty fields in this query (field names differ from what was assumed), so per-attempt failure reasons weren't broken down. The bank-decline list above comes from the error log instead.

## Waiting on you

1. ~~Read-only prod data check~~: done 12 Dec, see "Prod data".
2. **Razorpay test-mode keys** (`rzp_test_…` + webhook secret) for the local `.env`, if you want the popup cases tested: failed card, closed popup, slow UPI, duplicate webhook from the Razorpay dashboard.
3. **Which fixes to make.** Everything in Top 1–4 touches payments, order state or the cart-at-order-creation rule, so none of it gets changed without your yes.

## Housekeeping
- The local run created one test account (`payaudit-…@example.test`) and one unpaid test order (`AB-FC4F5CDC`) in the **test** cluster only. Nothing was written to prod.
