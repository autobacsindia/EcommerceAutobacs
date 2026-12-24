# Instagram AI replies: what the owner needs to do in Meta

**What it will do:** when a customer messages @autobacsindia on Instagram, our sales team gets the first chance to answer. If nobody answers in time, the AI replies, the same way it does on WhatsApp.

**It is switched off.** Doing the steps below does not start any AI replies. That is a separate switch, and it needs your clear "yes".

Checked against Meta's official pages on 24 December 2026.

---

## The good news about App Review

Our older guide said "1 to 3 weeks for App Review". Meta's App Review page now says review is **not required** when an app is used only for a business you own.

Another Meta page, and the app's own setup page ("4. Complete App Review"), still say a higher access level is needed. So we test it (Step 6) instead of guessing:

- The test message arrives → **no review needed**.
- It does not arrive → we apply for review, which can take weeks.

## Before you start

- Never send a password, token or secret in a chat or email. They go straight into Railway.
- Menu names in Meta change now and then. If you cannot find something, send a screenshot **with secrets hidden**.
- You need a Facebook login that is an admin of the Autobacs business account, and the login for @autobacsindia.

---

## Step 1: Instagram phone app (2 minutes)

1. Profile → ☰ → *Account type and tools*. Check it says **Business**.
2. ☰ → *Messages and story replies* → *Message controls* → *Connected tools* → turn on **Allow access to messages**.

## Step 2: Create the app (10 minutes)

*Done on 24 December 2026: the app is "Autobacs Customer Messages".*

1. Open **developers.facebook.com** → *My Apps* → **Create App**.
2. Name: `Autobacs Customer Messages`. Meta does not allow the word "Instagram" in the name. Email: the company email.
3. Use case: **Manage messaging & content on Instagram**.
4. Business: **Autobacs** (the verified one, not "Autobacs India").
5. Open *Use cases* → **Customise** → **API setup with Unified login**. Meta no longer offers the older "Instagram login" to new apps.

## Step 3: Put two values in Railway (5 minutes)

Railway → backend service → *Variables*:

| Name | What to paste |
|---|---|
| `INSTAGRAM_APP_SECRET` | The **App secret** in Meta → *App settings → Basic* → **Show** |
| `INSTAGRAM_VERIFY_TOKEN` | Any long random phrase you make up |

Wait about 3 minutes for Railway to restart.

## Step 4: Connect Instagram to our server (5 minutes)

*API setup with Unified login* → **3. Configure webhooks**:

1. **Callback URL:** `https://<our backend address>/api/v1/webhooks/instagram`
2. **Verify token:** the same phrase from Step 3.
3. Click **Verify and save**.
4. Turn on **`messages`** and **`comments`**.

Meta's page for this login does not say whether replies *our own team* types in the Instagram app are also sent to us. The AI needs them to stay quiet, so we check this in shadow mode before going further.

## Step 5: Connect our Instagram account (10 minutes)

1. Same page → **2. Generate access tokens** → **Add account** → invite **@autobacsindia** as an *Instagram Tester*.
2. On instagram.com, logged in as @autobacsindia: *Settings → Website permissions → Apps and websites → Tester invites* → **Accept**.
3. Back in Meta → **Generate token** → allow everything. The token is shown **only once**.
4. In Railway add:

| Name | What to paste |
|---|---|
| `INSTAGRAM_ACCESS_TOKEN` | The token |
| `INSTAGRAM_USER_ID` | The long account number shown next to the account |

Both are needed: without the account number nothing can be sent.

Meta's setup page lists this kind of token as "Never" expiring, but does not promise it for a token made with this button. If it stops working, the staff panel says the Instagram login expired: make a new one here.

5. If the page shows a **Webhook subscription** switch next to the account, turn it on. If there is none, ask Claude: one more command connects the account.

## Step 6: Publish the app, then test (10 minutes)

Meta only sends us messages when the app is **published**. Publishing is not the same as App Review.

1. *App settings → Basic* → Privacy Policy URL: `https://www.autobacsindia.com/privacy` → Save. *(Done.)*
2. Click **Publish** (older screens show a **Live** switch).
3. Tell Claude "the Instagram app is published". The message-reading switch is then set to **shadow**: messages are read and the AI writes drafts that only staff see. Nothing goes to customers.
4. From a personal Instagram account that has **no role** on the app, message @autobacsindia: `test`.
5. Look at Team panel → Sales inbox → Instagram. If `test` is there, **no App Review is needed**.

## Only if the test message does not arrive

1. First ask Claude to check the server log. A wrong secret looks the same as a missing permission.
2. If the setup is right: **App Review → Permissions and features** → request **Advanced Access** for `instagram_basic`, `instagram_manage_messages` and `instagram_manage_comments`. Meta may also ask for Business Verification (company documents).
3. Meta asks for a short screen recording: a customer message arriving, and the reply going out from our staff panel.

---

## Meta's rules that we follow

- We can only reply to someone who messaged us first.
- We have **24 hours** after the customer's last message. After that the panel cannot send. Staff can still answer in the Instagram app.
- One message can be at most 1000 bytes. English is about 1000 letters; Malayalam or Hindi is about 330. Longer replies are split or shortened.
