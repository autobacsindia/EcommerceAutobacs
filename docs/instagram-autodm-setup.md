# Instagram auto-DM — setup guide for the owner

**What it does:** someone comments a keyword (for example **PRICE**) under one of our reels or posts. Within seconds, Instagram sends them a private message with your text and link. They are also added to the **GTM leads sheet** (marked *Instagram comment*) so the sales team can follow up.

- The message is **exactly what you type** on the staff panel. No AI writes anything.
- **One message per comment, ever.** If Instagram sends us the same comment twice, the second is ignored.
- Comments from **our own account** (our replies under the reel) are never answered.
- One person = **one lead card**, even if they comment many times or use two different keywords. The card lists every keyword they used.
- Instagram does not give us their phone number. The lead card shows their **@username**; sales replies to them in Instagram DMs.

> **Changed 24 December 2026:** Meta no longer offers "Instagram login" to new apps. Follow Steps 2 to 6 of [instagram-dm-ai-setup.md](instagram-dm-ai-setup.md) for the Meta side. Steps 1 to 5 below describe the old screens; Steps 6 to 8 still apply, with the permission names `instagram_basic`, `instagram_manage_comments` and `instagram_manage_messages`.

> **Setting up AI replies to direct messages too?** Follow [instagram-dm-ai-setup.md](instagram-dm-ai-setup.md) instead: it is the same Meta app, set up once for both. Meta's App Review page (checked 24 December 2026) says review is not required for an app used only with our own account, so test first (its Step 6) before applying. One Meta page still asks for Advanced Access for *comments*, so the comment feature may need the review below.

You do the Meta-side steps below yourself. Nobody from the tech side needs your Facebook or Instagram password. **Never send passwords or tokens in chat or email.** The secret values go straight into Railway.

Time needed: about 1 hour of clicking, then **1–3 weeks waiting for Meta's App Review**.

---

## Before you start

You need:

1. The **Instagram account** (@autobacsindia) set to a **Professional account** (Business).
   On the phone: Instagram → Profile → ☰ → *Settings and privacy* → *Account type and tools* → *Switch to professional account* → **Business**. Skip if it already says Business.
2. That Instagram account **linked to the Autobacs Facebook Page** (Meta Business verification and Business Suite expect it).
   Instagram → Profile → *Edit profile* → *Page* → connect the Facebook Page. Skip if it is already connected.
3. A Facebook login that is an **admin of the Autobacs Meta Business account**.
4. Allow tools to answer messages: Instagram app → ☰ → *Settings and privacy* → *Messages and story replies* → *Message controls* → *Connected tools* → turn on **Allow access to messages**.

---

## Step 1 — Create the Meta developer app

1. Go to **developers.facebook.com** → *My Apps* → **Create App**.
2. App name: `Autobacs Instagram DM` (any name works). Contact email: the company email.
3. Use case: choose **"Manage messaging & content on Instagram"**. If you are asked for an app type, pick **Business**.
4. Connect it to the **Autobacs business portfolio** when asked.
5. When the app opens, go to **Instagram → API setup with Instagram login**.

## Step 2 — Permissions

On the same *API setup with Instagram login* page, make sure these three permissions are listed (add them if they aren't):

| Permission | Why we need it |
|---|---|
| `instagram_business_basic` | To read our own account and our list of posts/reels (so staff can pick reels) |
| `instagram_business_manage_comments` | To be told when someone comments |
| `instagram_business_manage_messages` | To send the private reply (the DM) |

## Step 3 — Copy the App secret into Railway

1. In the app: **App settings → Basic** (or *Instagram → API setup → Business login settings*, which shows the **Instagram app secret**). Click **Show** next to the secret.
2. Open **Railway → the backend service → Variables** and add:
   - `INSTAGRAM_APP_SECRET` = the secret you just copied.
3. Make a **verify token**. This is any long random phrase you invent, for example `autobacs-ig-7f3k29-reels`. Add it to Railway:
   - `INSTAGRAM_VERIFY_TOKEN` = your phrase.
4. Leave `INSTAGRAM_AUTODM_ENABLED` **off** for now.

> Use the Instagram app secret shown under *API setup with Instagram login* if the page shows one. That is the secret Instagram signs its messages with. If DMs never arrive and the server log says "Invalid signature", the other secret was used.

Railway restarts the backend by itself after you save variables.

## Step 4 — Connect the webhook (how Instagram tells us about comments)

1. In the app: **Instagram → API setup with Instagram login → 2. Configure webhooks**.
2. **Callback URL:** `https://<our backend address>/api/v1/webhooks/instagram`
   - Today, while we are still on Railway: the backend's `…railway.app` address.
   - After the move: `https://api.autobacsindia.com/api/v1/webhooks/instagram`. Update it here on cutover day.
3. **Verify token:** the same phrase you put in `INSTAGRAM_VERIFY_TOKEN`.
4. Click **Verify and save**. A green tick means our server answered correctly. If it fails, check the phrase matches exactly and Railway has finished restarting.
5. In the list of webhook fields, **subscribe to `comments`**. You can leave the others off.

## Step 5 — Generate the access token

1. Same page → **1. Generate access tokens** → **Add account** → log in to **@autobacsindia** and allow everything it asks for.
2. Next to the account, turn on **Webhook subscription** (this connects our account to the `comments` webhook).
3. Click **Generate token** and copy it. This is the **long-lived token**; it lasts **60 days**.
4. Copy the **Instagram account ID** shown next to the account (a long number, for example `17841400000000000`).
5. In Railway, add:
   - `INSTAGRAM_ACCESS_TOKEN` = the token
   - `INSTAGRAM_USER_ID` = the account ID number

> **The token runs out after 60 days.** Put a calendar reminder for day 50: come back to this page, generate a new token, and replace `INSTAGRAM_ACCESS_TOKEN` in Railway. If it expires, nothing breaks, but DMs stop. The staff panel log then shows every comment as **Failed — "Instagram login expired"**, so the team will notice.

## Step 6 — Tech side: one database step

Before switching it on, the tech side runs one database step. It sets up the guard that makes sure a comment can never get two DMs:

```bash
railway run node scripts/create-instagram-autodm-indexes.js --apply
```

(Run from `Back-end/server`. It is quick and safe to repeat. Ask Claude to do it.)

## Step 7 — Try it with your own account (before App Review)

Until Meta approves the app, **it only works for Instagram accounts that have a role on the app** (admin, developer or tester). That is enough to test.

1. In the app: **App roles → Roles → Add people** → add a second Instagram account of yours as an **Instagram Tester**. Accept the invite in that account (Instagram → Settings → *Apps and websites* → *Tester invites*).
2. On the staff panel → **Instagram auto-DM** → **New rule**: keyword `test123`, your message, a link. Save it.
3. In Railway set `INSTAGRAM_AUTODM_ENABLED` = `on`.
4. From the tester account, comment `test123` on any of our reels.
5. Within a minute you should get the DM. The staff panel log shows **Sent**, and the GTM leads sheet shows a new *Instagram comment* lead.

If the log says **Failed**, it gives the reason in plain words. Most common:
- *"missing a permission or App Review is not done yet"* → the commenter is not a tester yet, or a permission from Step 2 is missing.
- *"Instagram login expired"* → redo Step 5.

## Step 8 — App Review (so it works for everyone)

Meta's rule: the **comments webhook needs Advanced Access**, which needs **App Review**. Until then only accounts with a role on the app trigger it.

1. Finish **Business verification** for the Autobacs business portfolio if Meta asks (company documents). This can take a few days on its own.
2. In the app: **App Review → Permissions and features** → request **Advanced Access** for:
   - `instagram_business_basic`
   - `instagram_business_manage_comments`
   - `instagram_business_manage_messages`
3. For each one, Meta asks *how you use it* and wants a **short screen recording**. Record Step 7 on your phone: comment the keyword → the DM arrives → the panel shows "Sent". Suggested description:

   > *When a customer comments a keyword such as "PRICE" on our Instagram reels, we send them one private reply with the product link they asked for. We never send more than one message per comment, and only within Instagram's 7-day window. The customer is added to our sales team's follow-up list so a person can answer further questions.*

4. Add a **Privacy Policy URL** (`https://autobacsindia.com/privacy`) under *App settings → Basic*.
5. Switch the app to **Live** mode (toggle at the top of the app dashboard) when Meta approves.

Expect **1–3 weeks** for review. Meta sometimes asks for a clearer video. Just re-record and resubmit.

---

## Day-to-day use (staff panel → Instagram auto-DM)

- **New rule:** name, keywords (comma-separated), *Contains the word* or *Only the word*, which reels (all, or pick from the list), the message and the link.
- **Contains the word:** "what's the PRICE?" matches *price*. "priceless" does not.
- **Only the word:** the comment must be just the keyword (emoji are ignored).
- Capitals, punctuation and emoji never matter.
- If one comment matches two rules, the **older rule wins**. One comment → one DM.
- **Switch off** a rule to stop it. Rules are never deleted, so old leads still show which keyword they came from.
- **DMs sent** shows every DM: Sent, Failed (with the reason), Not sent (comment older than 7 days, when Instagram no longer allows a reply), Trying again (Instagram asked us to slow down; we retry automatically).

## Switching it off in an emergency

Railway → backend → Variables → set `INSTAGRAM_AUTODM_ENABLED` to `off`. It stops within a minute (after the restart). Rules and history stay.

## Settings reference (Railway, backend service)

| Variable | What | Example |
|---|---|---|
| `INSTAGRAM_AUTODM_ENABLED` | `on` to run, anything else = off | `on` |
| `INSTAGRAM_APP_SECRET` | App secret (Step 3) | *(secret)* |
| `INSTAGRAM_VERIFY_TOKEN` | Your invented phrase (Step 3) | *(secret)* |
| `INSTAGRAM_USER_ID` | Our Instagram account ID (Step 5) | `17841400000000000` |
| `INSTAGRAM_ACCESS_TOKEN` | Access token (Step 5) | *(secret)* |
| `INSTAGRAM_GRAPH_VERSION` | Optional, leave unset | `v27.0` |
| `INSTAGRAM_GRAPH_HOST` | Optional, leave unset | `graph.facebook.com` |
