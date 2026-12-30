# RV Team (staff HR app — was "RV Employee", before that "Autobacs Team")

Expo SDK 58 app for Autobacs staff: clock in/out with a face check, attendance
history, "ask HR to fix a day", leave, payslips (PDF), late and early marks,
documents, holidays, profile, phone notifications, and an Approvals tab for
team heads and HR. Replaces Jibble. Contract:
[`docs/ADR-hr-system.md`](../../docs/ADR-hr-system.md). Design: owner-approved
mockup (2026-11-22), light, logo A, brand green `#0a5c33`, DM Sans + Montserrat.

## RV Team (named RV Employee 2026-12-01, renamed RV Team 2026-12-03)

One of three staff apps that share the RV web staff panel's login and backend:
**RV Team** (this app — HR only), **RV Chats** (chat), **RV Workspace**
(orders, leads, quotations, tasks, job cards, accounts, approvals).

- Name/icon/splash say "RV Team"; the package/bundle id stays
  `in.autobacs.team` and the Expo slug stays `autobacs-team` (owner OK'd
  keeping them — the EAS project and push credentials are tied to them).
- **Tasks and job cards moved to RV Workspace (2026-12-02).** The server still
  sends "new task" / "mentioned you" pushes to this app (RV Workspace has no
  push yet); a tap opens Home with an "Open this task in RV Workspace" note
  (`src/push/routes.ts`). Moving those pushes to RV Workspace is its job.
- Test APK: `npx eas build -p android --profile preview` (cloud build — needs
  the owner's OK; it talks to the live API in `expo.extra.apiUrl`).


```bash
npm install
npm run web:mock        # demo data in a browser (no backend, no camera; DEMO DATA ribbon)
EXPO_PUBLIC_API_URL=http://<your-mac-ip>:5001/api/v1 npm start   # against a dev backend
```

The camera, location and secure storage need a **development build** (EAS
`development` profile, `expo-dev-client`), not Expo Go, for the real flow.
Don't start a cloud/paid EAS build without the owner's OK (Apple developer
account is still an open owner input).

`expo.extra.apiUrl` in `app.json` is the production API. For anything except a
release, set `EXPO_PUBLIC_API_URL` to a dev/staging backend — never test with
real employees' faces or data.

## How it works

| Concern | Where | Rule |
|---|---|---|
| API | `src/api/http.ts` (core, no Expo imports), `client.ts` (wiring), `hr.ts` (typed endpoints), `mock.ts` (demo) | 401 → one refresh → Login; "Route not found" = "Coming soon" state, not an error |
| Session | `src/auth/session.tsx`, `src/api/http.ts` | Staff login with `X-Client: autobacs-team` → the server returns the Bearer pair in the body (no cookies). Pair in SecureStore; requests go `credentials: 'omit'`. Sign-out revokes the refresh token on the server |
| Approvals | `app/(tabs)/approvals.tsx`, `src/auth/capabilities.ts` | Tab shown only when `GET /hr/me/app` allows it (heads: leave; HR/admin: also fix-day and held clock-ins). Never optimistic: a card goes only after the server accepted and the list reloaded; 409 = "someone else decided" |
| Push | `src/push/*`, server `services/hr/notify` | Expo token per install (`PUT /hr/me/push-token`), removed on sign-out. Taps open only allow-listed screens. Fails soft |
| Notifications (bell) | `app/notifications.tsx`, `src/notifications/*`, server `services/hr/notify/inbox.js` | Every alert is a server row, so the list works even with phone alerts off or no FCM. Unread count drives the header bell and app-icon badge. Tapping a row or a push marks it read and opens the screen |
| Updates | `src/updates/useOtaUpdate.ts`, `app.json` `updates` + `runtimeVersion: appVersion` | JS fixes ship over the air (EAS Update), no reinstall. See below |
| Dates | `src/ui/DateField.tsx` | Native date/time picker everywhere; never typed |
| Punch | `app/face/check.tsx` | Phone reports location, accuracy, mock flag and 2 frames; the **server** decides fence, liveness and match. Frames go only to our backend |
| Offline | `src/punch/queue.ts`, `PunchProvider.tsx` | `clientPunchId` fixed at capture, reused on every retry; oldest first; stops on a transient error; only the signed-in employee's punches; expires with the offline challenge |
| Face images | `src/punch/storage.ts` | Deleted right after the server answers, on refusal, expiry, cancel and sign-out; orphan sweep on start |
| HR for other people | `app/staff/*`, `src/staff/*`, `src/api/staffAdmin.ts`, `careers.ts` | Same `/hr` and `/careers/admin` routes as the website; HR and admin only (a team head may open the attendance board and alarm answers). Nothing shows as saved before the server says so. Payroll (`payroll.tsx`), salaries, leaving, leave types, year end and HR settings are here too; approving a payroll, re-opening it and raising payments show to an admin only. PAN, Aadhaar, account and UPI are sent, never shown again (last 4 only) |
| Leave | `src/lib/leaveForm.ts` | Phone checks obvious mistakes only; server counts days, balance and notice |
| Attendance alarms | `src/alarms/*`, `app/alarm.tsx`, server `services/hr/attendance/reasonService.js` | See "Attendance alarms" below |

**App lock** (Settings → Privacy, off by default): fingerprint, face or phone PIN after a minute away (ten for the camera, a file picker or the share sheet). Today, the face check and the alarm screen are never covered (`src/settings/lockRules.ts`), so nobody is stopped from clocking in or out. Needs a build that ships `expo-local-authentication`; older installs say so in Settings.

## Attendance alarms (1.1.0)

The phone rings (12 s `assets/sounds/alarm.wav` + vibration, Android alarm stream so it rings on silent) and asks for a reason:

| Alarm | When | Answers |
|---|---|---|
| Not clocked in | shift start + grace, then every 5 min × 3 | I'm late (arrival time → rings again then) · not coming · working outside |
| Not clocked out | shift end, every 5 min × 3 | Still working (30 min–3 h → rings again after) · forgot · left early |
| Left the work site | phone geofence exit while clocked in, **not** on a break | official work · on a break · left for the day · other |
| Break over | break start + 30 min | End my break |

- **Scheduled on the phone**, up to 8 days ahead, from `GET /hr/me/attendance` (`alarms` block: switches, repeat, breaks, holiday/leave quiet days, today's answers). Rings with the app closed and offline. Rescheduled on every status change; ids are stable so nothing doubles.
- **Answers** are saved on the phone first (`src/alarms/outbox.ts`, idempotent `clientId`) and sent with `POST /hr/me/attendance-reasons`. A left-site exit is saved as an *unanswered* row so the team head hears even if nobody answers.
- **Team head** gets a bell note for every answer; the server's `hrAlarmEscalations` job (every 5 min) tells the head when nobody clocked in/out or answered after the last ring. Late does not change pay.
- **HR** reads answers in the app (All staff, HR tools, Alarm answers) or at web `/hr/reasons`, and switches alarms / break length on "Work sites & settings". 2 breaks a day (Lunch / Tea), 30 min each, enforced by the server.
- **Permissions:** location "Allow all the time" (geofence; nothing is tracked — only the exit time is recorded) and exact alarms. The Me tab shows the state and plays a test alarm.
- Manual-attendance staff and "anywhere allowed" staff get no left-site alarm; manual staff get no alarms at all.


## Builds and updates (owner's Expo account: @vyznav/autobacs-team)

| Profile | API | Use |
|---|---|---|
| `production` | `https://api.autobacsindia.com/api/v1` (https only — the build refuses http) | The APK staff install once from WhatsApp. EAS Update channel `production` |
| `preview` | `extra.apiUrl` | Internal test APK, channel `preview` |
| `lan` | office Wi-Fi backend over http | Test APK only, never for staff |

```bash
eas build -p android --profile production         # once; share the APK link on WhatsApp
eas update --channel production -m "what changed"  # every later JS fix — phones pick it up on next launch
```

`runtimeVersion` follows the app version (now `1.2.0` — Google sign-in added a native module, so 1.1.0 phones need the new APK and do not get 1.2.0 updates). A JS/screen change → `eas
update`. A **native** change (a new Expo module, a permission, app.json plugins)
→ bump `version` in `app.json` and build a new APK; old installs keep getting
updates made for their own version only, so nothing breaks.

Push on Android needs the Firebase (FCM v1) key uploaded once: `eas credentials`
→ Android → Push Notifications, plus `android.googleServicesFile` in app.json.
Until then the app works, it just gets no notifications.

## Checks

```bash
npm run typecheck && npm run lint && npm test && npx expo-doctor
```

Brand assets come from one SVG: `npm run brand` (needs Google Chrome).

## Real phone alerts (Firebase / APNs) — owner setup, not in the repo

Alerts already reach the in-app Notifications list without any of this.
To also get them on the lock screen of an installed build:

1. **Android:** create a Firebase project for `in.autobacs.team`, download
   `google-services.json`, then upload it as an EAS file variable (never commit it):
   `eas env:create --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --environment production`
   and add the FCM V1 service-account key in EAS credentials (`eas credentials`).
2. **iOS:** let EAS create the APNs key (`eas credentials`, iOS, Push Notifications).
3. Build a new binary (`eas build`); an over-the-air update cannot add push.

Without step 1 the app still builds and runs; the Me screen says phone alerts are not set up.
