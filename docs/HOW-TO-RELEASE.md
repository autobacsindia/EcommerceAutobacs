# How releases work (automatic, four times a day)

The live website changes at **four fixed times every day (India time)**. Every slot follows the
same plan, built on measured times (16 Dec 2026: checks take about **12 min**, worst seen **24 min**;
deploy + site checks about **3 min**):

| Slot | Cut-off (snapshot + checks start) | Final check | Goes live | Live & checked by | Backup run |
|---|---|---|---|---|---|
| **8:00 AM** | 7:29 AM | 7:46 AM | 8:04 AM | ~8:07 AM | 8:27 AM |
| **2:00 PM** | 1:29 PM | 1:46 PM | 2:04 PM | ~2:07 PM | 2:27 PM |
| **5:30 PM** | 4:59 PM | 5:16 PM | 5:34 PM | ~5:37 PM | 5:57 PM |
| **10:00 PM** | 9:29 PM | 9:46 PM | 10:04 PM | ~10:07 PM | 10:27 PM |

Nobody has to click anything.

**Cut-off (31 min before).** A "photo" of `develop` is taken into a branch `release/<date>-<time>`
and the Release PR is opened from it. That photo is what goes live — it never changes. Anything
merged into `develop` after the cut-off simply goes at the next slot, so **nobody has to hold back a
merge**. *Example:* a fix merged at 1:40 PM goes live at 5:30 PM, not 2:00 PM.

**Final check (14 min before).** If the one known flaky backend test failed, it is re-run now so
the release is still on time. If something will stop the release, the **developer team gets a phone
notification in RV Workspace** (never an email), e.g. *"10:00 PM release needs you: it changes GitHub
workflow files — merge Release PR #1233 at the slot."* On a normal day nobody hears anything.

**Why the odd minutes and the backup run.** GitHub starts scheduled runs "best effort": on 16 Dec
2026 a 7:19 AM run started at 6:24 PM. So our backend server starts every run at the exact time
(`services/releaseSlots/trigger.js`, needs `RELEASE_TRIGGER_TOKEN` on the production Railway
service), GitHub's timer is the spare, every run sits on a quiet minute, and each slot has a
**backup release run** 27 minutes later. If the release already went out the backup does nothing;
it can never release twice. A GitHub timer that starts after its slot is over (45 minutes past the
slot) does nothing: on 30 Dec 2026 one ran 7.5 hours late and released at 1:22 AM. If a slot never ran at all, the developers get a phone notification.

## The idea in one picture

```
Claude sessions ──"merge it"──▶  develop  (test site only, customers see nothing)
                                     │
            31 min before a slot     ▼  photo → branch release/…, "Release — 2:00 PM IST (6 change(s))" PR, full checks start
            14 min before            │  final check: flaky test re-run, developers alerted if it will not go
            slot +4 min, if ALL green│  merged automatically, pinned to the exact commit that was checked
                                     ▼
                                   main  ──▶  live site (Railway + Vercel), ~3 min
                                     │
                                     ▼  the workflow waits for the deploy, then checks:
                       api /health = 200 · www home page = 200 · a wrong password is refused (401)
```

## When a slot is skipped (normal, nothing to do)

- **Nothing new** on `develop` → nothing to release.
- **A check is red** → the work waits for the next slot and the developers get a phone notification.
  (The one known flaky backend test is re-run once automatically.)
- **A check is still running** → the release looks again every minute until **40 minutes after the
  slot** (e.g. 2:40 PM) and goes live as soon as everything is green. Still not green by then → it
  waits for the next slot and the developers get a phone notification.
- **The last commit on `develop` was pushed by a robot** (a Dependabot update, or `main` copied back)
  → GitHub ignores the checks the release started itself. The cut-off run repairs this on its own: it
  pushes the same commit as a temporary `ci/auto-release-…` branch, which starts checks that count
  (~8 min). The code being released does not change; the old temporary branch is removed next time.
  If that fails (or the key below is not set up) the developers get a *"release is stuck: GitHub counts
  no checks"* notification with one `git push` command to run.
- **The release changes GitHub workflow files** (`.github/workflows/…`). GitHub does not let the
  automatic token photograph or merge those, so that Release PR comes straight from `develop` and a
  person merges it at the slot (**Create a merge commit**). The developers are told at the cut-off.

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

## One-time setup: the key that starts checks (owner, once — 5 minutes)

The key can push branches to this repository only. It is not an admin, so `main`'s protection applies to it.

1. In Terminal, make the key (no passphrase):
   `ssh-keygen -t ed25519 -N "" -C release-slots -f ~/release-slots-key`
2. Open https://github.com/autobacsindia/EcommerceAutobacs/settings/environments → **New environment** →
   name it exactly `release-slots` → **Configure environment**. Under **Deployment branches and tags**
   choose **Selected branches and tags** and add only `main`.
3. On the same page: **Add environment secret** → name `RELEASE_PUSH_KEY` → paste the whole private key
   (copy it with `pbcopy < ~/release-slots-key`) → **Add secret**.
4. Open https://github.com/autobacsindia/EcommerceAutobacs/settings/keys → **Add deploy key** → title
   `release-slots` → paste the public key (`pbcopy < ~/release-slots-key.pub`) → tick **Allow write
   access** → **Add key**.
5. Delete the copies on the Mac: `rm ~/release-slots-key ~/release-slots-key.pub`

To switch it off, delete the deploy key on the page in step 4.
