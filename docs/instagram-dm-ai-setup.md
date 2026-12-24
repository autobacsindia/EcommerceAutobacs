# Instagram AI replies: what the owner needs to do in Meta

**What it will do:** when a customer messages @autobacsindia on Instagram, our sales team gets the first chance to answer. If nobody answers in time, the AI replies, the same way it does on WhatsApp.

**It is switched off.** Doing the steps below does not start any AI replies. That is a separate switch, and it needs your clear "yes".

Checked against Meta's official pages on 24 December 2026.

---

## The good news about App Review

Our older guide said "1 to 3 weeks for App Review". Meta's App Review page now says review is **not required** when an app is used only for a business you own.

One other Meta page still says a higher access level is needed. So we test it (Step 6) instead of guessing:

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

1. Open **developers.facebook.com** → *My Apps* → **Create App**.
2. Name: `Autobacs Instagram`. Email: the company email.
3. Use case: **Manage messaging & content on Instagram**.
4. Choose the **Autobacs** business when asked.
5. Open **Instagram → API setup with Instagram login**.
6. Click **Add all required permissions**. These three must be in the list:
   - `instagram_business_basic`
   - `instagram_business_manage_messages`
   - `instagram_business_manage_comments` (for the comment "PRICE" feature)

## Step 3: Put two values in Railway (5 minutes)

Railway → backend service → *Variables*:

| Name | What to paste |
|---|---|
| `INSTAGRAM_APP_SECRET` | The **Instagram app secret** shown on the *API setup with Instagram login* page |
| `INSTAGRAM_VERIFY_TOKEN` | Any long random phrase you make up |

Wait about 3 minutes for Railway to restart.

## Step 4: Connect Instagram to our server (5 minutes)

Same Meta page → **Configure webhooks**:

1. **Callback URL:** `https://<our backend address>/api/v1/webhooks/instagram`
2. **Verify token:** the same phrase from Step 3.
3. Click **Verify and save**.
4. Turn on these fields: **`messages`**, **`message_echoes`** (if it is in the list) and **`comments`**.

`message_echoes` tells us when *our own team* replies, so the AI stays quiet.

## Step 5: Connect our Instagram account (5 minutes)

Same page → **Generate access tokens**:

1. **Add account** → log in to @autobacsindia → allow everything.
2. Turn on **Webhook subscription** next to the account.
3. Click **Generate token**.
4. In Railway add:

| Name | What to paste |
|---|---|
| `INSTAGRAM_ACCESS_TOKEN` | The token |
| `INSTAGRAM_USER_ID` | The long account number shown next to the account |

The token lasts **60 days**. Set a phone reminder for day 50 to make a new one and replace it in Railway.

## Step 6: Publish the app, then test (10 minutes)

Meta only sends us messages when the app is **published**. Publishing is not the same as App Review.

1. *App settings → Basic* → Privacy Policy URL: `https://autobacsindia.com/privacy` → Save.
2. Click **Publish** (older screens show a **Live** switch).
3. Tell Claude "the Instagram app is published". The message-reading switch is then set to **shadow**: messages are read and the AI writes drafts that only staff see. Nothing goes to customers.
4. From a personal Instagram account that has **no role** on the app, message @autobacsindia: `test`.
5. Look at Team panel → Sales inbox → Instagram. If `test` is there, **no App Review is needed**.

## Only if the test message does not arrive

1. First ask Claude to check the server log. A wrong secret looks the same as a missing permission.
2. If the setup is right: **App Review → Permissions and features** → request **Advanced Access** for the three permissions in Step 2. Meta may also ask for Business Verification (company documents).
3. Meta asks for a short screen recording: a customer message arriving, and the reply going out from our staff panel.

---

## Meta's rules that we follow

- We can only reply to someone who messaged us first.
- We have **24 hours** after the customer's last message. After that the panel cannot send. Staff can still answer in the Instagram app.
- One message can be at most 1000 bytes. English is about 1000 letters; Malayalam or Hindi is about 330. Longer replies are split or shortened.
