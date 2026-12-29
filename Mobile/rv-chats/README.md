# RV Chats

The staff chat app — a company WhatsApp. It is the **same Team Chat as the RV web
panel** (staff/admin → Chat): same chats, same messages, same unread counts. A
message typed on the phone shows on the website within a second, and the other way
round. Staff sign in with their normal RV panel login.

One of three staff apps: RV Team (HR), **RV Chats** (this), RV Workspace.

## What it does

| Screen | What |
|---|---|
| Chats | Every 1-to-1, group and team space you can read, newest first, unread badges, filter (All / Unread / Groups & teams), find by name |
| A chat | Live messages, photos, videos and files (PDF, Excel, Word, CSV; up to 20 in a message), linked orders, @mentions of people, whole teams and @all (the website's rule for who may), pinned messages under the header, a Google Meet call button in groups and spaces, emoji reactions, edit/delete your own (30 min, like the web), "Tap to try again" if sending failed |
| Thread | Reply in a thread, like the web |
| New chat | Tap a person for a 1-to-1; long-press several for a group (up to 8 people) |
| Mentions | Every message that @mentions you, your team or @all |
| Search | Search all your chats (same search as the web) |
| Chat info | People, notifications for this chat (All / @ only / Off — the same setting as the web), pinned messages, shared files |
| Deleted groups | Company admin only (Me tab): bring a deleted group back |
| Make a task | Long-press a message: a short form makes a task in the staff Tasks list (`/staff/tasks`, same login and rules), for you or one other person. Switch: Feature switches → RV Chats → Make a task |
| Send to… | Opens when something is shared into RV Chats from another app (Android): pick a chat, it waits in that chat's box until you tap Send |

Not in this version: voice notes (the web chat has no audio yet) and voice/video
calls.

## How it talks to the server

- All of it is the existing `/api/v1/chat/*` API the web panel uses
  (`Back-end/server/routes/chat.js`). Login is `POST /auth/login` with
  `X-Client: rv-chats`, so the token pair comes back in the body (kept in
  SecureStore) and is sent as `Authorization: Bearer` — the same pattern as the
  Autobacs Team app. `protect` checks `sessionVersion`, so "sign out everywhere"
  on the web ends the app session too.
- "Sign in with Google" (staff with an email login only; it never creates an
  account) opens the phone's browser and comes back through
  `rvchats://auth/google` — server `services/auth/appGoogleSignIn.js`, app
  `src/auth/googleSignIn.ts`. It added a native module (`expo-web-browser`),
  so the version went to `1.2.0` and phones need the new APK.
- Live updates: `GET /chat/stream` (Server-Sent Events, read over XHR because React
  Native has no EventSource). Open only while the app is in the foreground;
  after every reconnect the app re-reads the chats list and open chats so nothing
  is missed.
- Notifications: the only new server endpoints — `PUT/DELETE /chat/push-token`.
  The server sends an Expo push for each new message to everyone who can read it,
  following each person's own per-chat setting (`services/chatPhonePush.js`).
  In the app: tapping a notification opens that exact chat (and message), the
  app icon shows the unread total, and the Mentions / Calls tabs carry badges
  for unread @mentions and calls missed since you last looked (`src/lib/activity.ts`).

- Unsent messages are kept on the phone per account (`src/lib/outbox.ts`; files are
  copied to the app's own folder by `src/lib/keptFiles.ts`) and sent with the same
  `clientId` when the live feed connects (`src/chat/deliver.ts`). A refused one, or
  one older than 3 days, waits for a tap. Signing out deletes that account's.
- Sharing in uses `expo-sharing` (`src/share/`) plus `plugins/withShareIn.js`, which
  patches MainActivity. It is a native change: version `1.7.0`, new APK needed.
  Android only. A caption another app sends along with a photo is not carried over.

## Run it

```bash
npm install
EXPO_PUBLIC_API_URL=http://<your-mac-ip>:8080/api/v1 npm start    # Expo Go / dev client
npm run web                                                       # browser preview
npm run typecheck && npm run lint && npm test
```

## Before the first real build (owner)

1. **EAS project:** already done (`extra.eas.projectId` in `app.json`).
2. **Android notifications** need Firebase (FCM): the app's `google-services.json`
   (package `in.autobacs.rvchats`) and the FCM V1 service-account key uploaded to
   Expo credentials. The `google-services.json` is **not committed**: upload it to
   EAS as a *file* environment variable named `GOOGLE_SERVICES_JSON`
   (`eas env:create --type file --name GOOGLE_SERVICES_JSON …`), or drop it at
   `./google-services.json` for a local build (git-ignored). `app.config.js`
   picks it up; without it the build still works and simply registers no phone.
3. **Server:** after the backend change is live, build the new indexes once:
   `railway run node scripts/create-chat-push-indexes.js --apply` (in `Back-end/server`).
4. Test APK: `eas build -p android --profile preview` (an installable APK; this
   is a paid cloud build — run it when you are ready).

The app icon is the owner's RV Chat logo (29 Dec 2026): `assets/icon.png`,
`adaptive-icon.png` (the badge fits Android's round mask), `splash-icon.png`
and `badge.png` (inside the app).
