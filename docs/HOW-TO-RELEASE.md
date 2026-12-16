# How releases work (automatic, four times a day)

The live website changes at **four fixed times every day (India time)**:

| Slot | Prepare (~41 min before) | Release | Backup release |
|---|---|---|---|
| **8:00 AM** | 7:19 AM — Release PR opened/refreshed, full checks started | 8:04 AM — goes live if every check is green | 8:27 AM |
| **2:00 PM** | 1:19 PM | 2:04 PM | 2:27 PM |
| **5:30 PM** | 4:49 PM | 5:34 PM | 5:57 PM |
| **10:00 PM** | 9:19 PM | 10:04 PM | 10:27 PM |

Nobody has to click anything.

**Why the odd minutes and the backup run.** GitHub starts scheduled runs "best effort": at busy
minutes (:00, :15, :30, :45) it starts them late or drops them. On 15 Dec 2026 the 5:30 PM run
started 54 minutes late and the 9:15 and 10:00 PM runs never started. So:
- every run sits on a quiet minute (the release fires 4 minutes after the slot);
- each slot has a **backup release run** 27 minutes later. If the release already went out it
  finds nothing new and does nothing; if it didn't (run dropped, or checks were still running),
  it releases then. It can never release twice;
- if a slot's release run never started, a **`release-late`** issue is opened and assigned to the
  owner (you get a GitHub email). It's a note only: it does **not** pause releases. If both the
  release and its backup were dropped, the next run opens the issue and the work goes out at the
  next slot (or run the workflow by hand: mode **release**, untick **Dry run**).

**Who presses "start".** GitHub's own timer is not enough on its own: on 15–16 Dec 2026
it stopped starting scheduled runs completely for 16+ hours. So our backend server also
starts each run at the same times (prepare, release and backup), through GitHub's
"run workflow" button in code (`services/releaseSlots/trigger.js`). If both fire, the
second finds nothing new and does nothing. It needs `RELEASE_TRIGGER_TOKEN` on the
**production** Railway service; the server log says `Release-slot trigger enabled` at start.

## The idea in one picture

```
Claude sessions ──"merge it"──▶  develop  (test site only, customers see nothing)
                                     │
            41 min before a slot     ▼  one "Release — 2:00 PM IST (6 change(s))" PR, full checks start
                                     │
            slot +4 min, if ALL green│  merged automatically, pinned to the exact commit that was checked
                                     ▼
                                   main  ──▶  live site (Railway + Vercel), ~3–5 min
                                     │
                                     ▼  the workflow waits for the deploy, then checks:
                       api /health = 200 · www home page = 200 · a wrong password is refused (401)
```

Example: in the morning three PRs are merged into `develop` (a checkout fix, a coupon, a panel tweak).
At 1:19 PM a PR **"Release — 2:00 PM IST (3 change(s))"** appears listing those three commits.
At 2:04 PM, all checks are green, so it merges itself → one deploy → the site is checked.

## When a slot is skipped (normal, nothing to do)

- **Nothing new** on `develop` → nothing to release.
- **A check is red or still running** → the work simply waits for the next slot.
  (The one known flaky backend test is re-run once automatically.)
- **The release changes GitHub workflow files** (`.github/workflows/…`). GitHub does not let the
  automatic token merge those, so a person merges that Release PR by hand (**Create a merge commit**).

Each run writes a short report: GitHub → **Actions** → **Release slots** → the run → *Summary*.

## 🚨 If a release breaks something

If the deploy fails or a site check fails afterwards, the workflow:
1. opens a GitHub issue titled **"🚨 Release check failed — automatic releases paused"**, assigned to you
   (GitHub emails you), and marks the run red;
2. **stops all further automatic releases** until that issue is closed.
It never rolls anything back by itself.

What you do:
1. Open https://www.autobacsindia.com — home → a product → cart.
2. Broken? Roll back (below), then tell a Claude session what broke so it is fixed on `develop`.
3. When the site is fine, **close the issue**. The next slot releases as normal.

Want to pause releases on purpose (e.g. a sale weekend)? Open any issue and add the label
**release-paused**. Close it to resume.

## Urgent fix (can't wait for the slot)

Tell the Claude session: *"hotfix — PR straight to main"*. It goes live ~8 min after merging,
outside the schedule, and is copied back into `develop` automatically.

## Release right now / test it

GitHub → **Actions** → **Release slots** → **Run workflow**:
- **Dry run ticked** (default): shows what *would* happen, changes nothing.
- Dry run unticked + mode **release**: merges now if everything is green.
- Mode **verify**: just checks the live site and the latest deploy.

You can also merge the Release PR by hand at any time (**Create a merge commit**, not squash).

## Roll back (1 click each)

Roll back **both** if unsure. Each takes about a minute. Database changes are **not** undone by a rollback.

**Backend (Railway)**
1. railway.com → project **Autobacs India** → environment **production** → the backend service.
2. Tab **Deployments**. The top one is the new release.
3. On the one **below** it (the previous good one) click **⋯** → **Rollback**. Confirm.

**Website (Vercel)**
1. vercel.com → the storefront project → **Deployments**.
2. Find the previous one marked **Production** (just below "Current").
3. Click **⋯** → **Instant Rollback**. Confirm.
4. ⚠ After an Instant Rollback, Vercel **stops putting new releases live** until you undo it.
   Once the fix is released: open the project's top page and click **Undo Rollback**
   (or on the new deployment: **⋯ → Promote to Production**).

## One-time setup (owner, once — 1 minute, no passwords or tokens)

The automatic run needs permission to *open* the Release PR. Without it, slots still merge a Release PR
that a person or Claude session opened, but cannot open one by themselves.

1. Open https://github.com/autobacsindia/EcommerceAutobacs/settings/actions
2. Scroll down to **Workflow permissions**.
3. Leave **Read repository contents and packages permissions** selected (the workflow asks for what it needs itself).
4. Tick **Allow GitHub Actions to create and approve pull requests**.
5. Click **Save**.

That's all. No secret or token is needed.
