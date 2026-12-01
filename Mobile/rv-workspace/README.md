# RV Workspace (staff work app)

Expo SDK 58 app for the day-to-day work of the RV web staff panel (`/team`), on
the phone. One of three staff apps: **RV Employee** (HR: attendance, leave, pay),
**RV Chats** (chat), **RV Workspace** (everything else). RV web keeps everything;
this app gets the phone-friendly parts. Light theme matched to the website.

## What each person sees (same as their RV web menu — `src/lib/roles.ts`)

| Tab | Who | Server endpoints (the panel's own) |
|---|---|---|
| Tasks (my tasks + jobs) | everyone | `/staff/tasks` |
| Orders: My/Team orders, On hold | GTM head + GTM leads (sellers) | `/staff/sales/orders`, `/staff/sales/orders/:id` |
| Orders: Processing, Delivered | Accounts, Procurement, Operations, GTM head, admin | `/staff/orders/paid`, `/staff/work/orders/:id` |
| Leads: Website | GTM, admin | `/staff/leads` (follow up, let go, record follow-up) |
| Leads: Meta | GTM, marketing head, admin | `/staff/meta-leads` (+ next follow-up date) |
| Me | everyone | `/auth/me` |

The tabs only decide what is **shown**. Every request is checked by the server on
its own; if they ever disagree the server wins and the screen shows its answer.

**v1 scope:** orders are read-only (dispatch, tracking steps and payments stay on
RV web until v3). Planned: v2 quotations, accounts approvals, manager summary;
v3 dispatch/tracking, problems log, notifications.

## Money rules

The phone never computes a price, total, discount or due. It prints the server's
numbers (`src/lib/format.ts rupees`) and every change goes through the same
server endpoint as RV web. Lead and task writes are never optimistic: the screen
changes after the server answered; a 409 (someone else got there first) shows
the server's message and re-reads.

## Run

```bash
npm install
npm run web:mock        # demo data in a browser (DEMO DATA ribbon); EXPO_PUBLIC_WS_MOCK_TEAM=accounts|operations|procurement for other views
EXPO_PUBLIC_API_URL=http://<your-mac-ip>:5001/api/v1 npm start   # against a dev backend (test database only)
```

Sign-in is the normal staff login with `X-Client: rv-workspace`: the server
returns the Bearer pair in the body (backend `utils/teamAppClient.js`), kept in
SecureStore. 401 → one refresh → Login. Someone who is not staff (a customer
account) is told this app is for the team.

## Builds (no paid/cloud build without the owner's OK)

This app needs its **own** Expo project — it must not share Autobacs Team's
update channel. Once, on the owner's account: `eas init` (adds
`extra.eas.projectId`, `owner` and the `updates.url` to `app.json`).

| Profile | Use |
|---|---|
| `preview` | Internal test APK (`eas build -p android --profile preview`) |
| `production` | The APK staff install; https API only (enforced in `app.config.js`) |
| `lan` | Test APK against an office-Wi-Fi backend over http (`WS_ALLOW_HTTP=1`), never for staff |

## Code map

| Concern | Where |
|---|---|
| HTTP core (no Expo imports, tested) | `src/api/http.ts`, `tests/client.test.ts` |
| Endpoints | `src/api/{staff,orders,leads,tasks}.ts`; demo data `src/api/mock.ts`, `tasksMock.ts` |
| Who sees what | `src/lib/roles.ts`, `tests/roles.test.ts` |
| Lead follow-up rules | `src/lib/leads.ts`, `src/leads/*`, `tests/leads.test.ts` |
| Screens | `app/(tabs)/*`, `app/{tasks,jobs,orders,leads,meta-leads}/[id].tsx` |
