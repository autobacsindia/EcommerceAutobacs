// Release slots — the logic behind .github/workflows/release-slots.yml.
//
// Four times a day (8:00 AM, 2:00 PM, 5:30 PM, 10:00 PM IST) whatever was on
// `develop` at the slot's CUT-OFF goes live as ONE release. The plan per slot
// (measured 16 Dec 2026: full CI p90 12 min / worst 24; deploy + site checks
// 2.6 min; back-merge 1 s):
//
//   slot −31  prepare   CUT-OFF: snapshot develop's head into a fresh branch
//                       `release/<IST date>-<time>`, open the Release PR from
//                       it and start the full CI on it. Anything merged into
//                       develop after this goes out at the NEXT slot — nobody
//                       has to hold a merge, and the release cannot change.
//   slot −14  check     the flaky backend test is re-run now (not at the slot);
//                       anything that will stop the release raises an alert.
//   slot  +4  release   merge if every check is green on the snapshot commit;
//                       checks still running → look again every minute until
//                       slot +40, then alert (WAIT_UNTIL_MIN)
//   slot +27  backup    same as release; no-op if the slot already went out
//
// A release that changes .github/workflows/** cannot use a snapshot branch:
// GitHub never lets GITHUB_TOKEN create a ref that adds workflow changes, and
// never lets it merge them. Such a release keeps the old develop→main PR and
// a person merges it; the developers are alerted at the cut-off.
//
// Modes
//   prepare  snapshot + open the Release PR; start the full CI on it
//   check    re-run a flaky shard, start missing CI, alert on anything blocking
//   release  if everything is green → merge (pinned to the checked commit),
//            carry main back into develop, wait for the deploy, check the site
//   verify   only the post-deploy checks, against the current main head
//
// Alerts: no email. A line `RELEASE-ALERT {json}` in the log is picked up by the
// backend (services/releaseSlots/alertWatcher.js), which sends it as a phone
// notification to the developer team in RV Workspace. The `key` makes a repeat
// (check, release and backup all seeing the same problem) one notification.
//
// Safety rules (all enforced below, all covered by release-slot.test.mjs):
//   • skip when: paused by an open `release-paused` issue · nothing new ·
//     main not contained in the release head · the head moved during the run ·
//     any required CI not green on the exact head commit · workflow files changed
//   • "green" includes branch protection's required checks AS GITHUB COUNTS THEM ON
//     THE PR. GitHub ignores workflow_dispatch runs there, so the full CI this job
//     starts is not enough: a push run must exist on the commit. A develop head
//     pushed by GITHUB_TOKEN (Dependabot auto-merge, main carried back) has none —
//     that lost the 10 PM slot of 20 Dec and the 8 AM slot of 21 Dec 2026.
//     The prepare and check runs repair that: the separate `start-checks` job pushes
//     the same commit as `ci/auto-release-…` with a deploy key, which starts CI that
//     counts. No key, or the push did not help → the developers are alerted.
//   • while waiting, every fact is read again before each decision; the commit
//     being released never changes, and a red check never merges
//   • the merge is pinned with `sha` (= gh's --match-head-commit)
//   • a failed post-release check opens a `release-paused` issue and fails the
//     run (the pause switch; rare). Nothing is ever reverted automatically.
//   • DRY_RUN=1 performs no writes at all: no branch, PR, dispatch, merge, issue.
//
// No dependencies: Node 20 built-ins only (fetch, node:test).

import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ── Configuration ─────────────────────────────────────────────────────────────

/**
 * The four slots, as UTC minutes after midnight (IST = UTC+5:30).
 * 8:00 AM IST = 02:30 UTC · 2:00 PM = 08:30 · 5:30 PM = 12:00 · 10:00 PM = 16:30.
 */
export const SLOTS = [
  { slot: '8:00 AM', utcMin: 2 * 60 + 30 },
  { slot: '2:00 PM', utcMin: 8 * 60 + 30 },
  { slot: '5:30 PM', utcMin: 12 * 60 },
  { slot: '10:00 PM', utcMin: 16 * 60 + 30 },
];

/**
 * When each run fires, in minutes relative to the slot.
 *
 * GitHub starts scheduled workflows "best effort": at busy minutes (:00, :15, :30,
 * :45 — when everyone's cron fires) runs start late or are DROPPED. On 2026-12-15
 * the 5:30 PM release started 54 min late and the 9:15 + 10:00 PM runs never
 * started at all. So every run sits on a quiet minute, and each slot gets a
 * BACKUP release run: it merges only if the slot's release did not (an already
 * merged release leaves "nothing new on develop" → skip), and raises a
 * `release-late` issue when the slot's own run never started.
 */
export const OFFSETS = { prepare: -31, check: -14, release: 4, backup: 27 };

/** Snapshot branches are named `release/…`; the old flow's PR head is `develop`. */
export const RELEASE_BRANCH_PREFIX = 'release/';

/** How long after the slot a release still counts as "the slot ran". */
export const LATE_WINDOW_MIN = 90;

const cronOf = (utcMin) => { const m = ((utcMin % 1440) + 1440) % 1440; return `${m % 60} ${Math.floor(m / 60)} * * *`; };

/**
 * A release run whose checks are not finished keeps looking until this many
 * minutes after the slot. Runs of this workflow queue behind each other, so the
 * backup simply starts after a waiting release run.
 */
export const WAIT_UNTIL_MIN = 40;
/** The wait for a release started by hand outside any slot. */
export const MANUAL_WAIT_MIN = 30;
export const POLL_MS = 60_000;

/** The slot whose [−before, +after] minutes contain `nowMs`, or null. */
function slotAround(nowMs, before, after) {
  const day = new Date(nowMs); day.setUTCHours(0, 0, 0, 0);
  return SLOTS
    .map(({ slot, utcMin }) => ({ slot, at: day.getTime() + utcMin * 60_000 }))
    .find(({ at }) => nowMs >= at - before * 60_000 && nowMs <= at + after * 60_000) || null;
}

/**
 * The backend starts the slot runs with workflow_dispatch, which carries no slot.
 * Name it from the clock: alert keys contain the slot, so without this a problem
 * at 5:30 PM would be swallowed as a repeat of the one at 2:00 PM.
 */
export function withSlotFromClock(run, nowMs) {
  if (run.scheduled) return run;
  const near = slotAround(nowMs, 35, WAIT_UNTIL_MIN + 5);
  return near ? { ...run, slot: near.slot } : run;
}

/** Until when a release run may wait for its checks (epoch ms; `nowMs` = do not wait). */
export function releaseDeadline({ run, nowMs, dryRun = false }) {
  if (dryRun) return nowMs;
  const near = slotAround(nowMs, 5, WAIT_UNTIL_MIN);
  if (near) return near.at + WAIT_UNTIL_MIN * 60_000;
  return run.scheduled ? nowMs : nowMs + MANUAL_WAIT_MIN * 60_000; // past the slot: looks once (see staleMinutes)
}

/**
 * The release that already went out for the slot around `nowMs`, or null. The backup
 * run then has nothing to do: a new snapshot now would release work merged after the
 * cut-off, which belongs to the next slot (21 Dec 2026, 2:27 PM).
 * @param prs  recently closed PRs into main (GitHub "pull" objects)
 */
export function releasedThisSlot({ prs, nowMs }) {
  const near = slotAround(nowMs, 5, WAIT_UNTIL_MIN + 5);
  if (!near) return null;
  return prs.find((p) => isReleasePr(p) && p.merged_at && Date.parse(p.merged_at) >= near.at - 5 * 60_000) || null;
}

/** UTC cron (as written in the workflow) → what that run does. */
export const SCHEDULE = Object.fromEntries(SLOTS.flatMap(({ slot, utcMin }) => [
  [cronOf(utcMin + OFFSETS.prepare), { mode: 'prepare', slot, utcMin, offset: OFFSETS.prepare }],
  [cronOf(utcMin + OFFSETS.check), { mode: 'check', slot, utcMin, offset: OFFSETS.check }],
  [cronOf(utcMin + OFFSETS.release), { mode: 'release', slot, utcMin, offset: OFFSETS.release }],
  [cronOf(utcMin + OFFSETS.backup), { mode: 'release', slot, backup: true, utcMin, offset: OFFSETS.backup }],
]));

/**
 * Did GitHub start this scheduled run after its own slot was over? Such a run must do
 * nothing: on 30 Dec 2026 the 5:30 PM timers ran 7.5 hours late and released at 1:22 AM,
 * and a late cut-off can replace the frozen snapshot of the slot that is running now.
 * Runs started by the backend or by a person are never stale.
 * @returns minutes late when stale, otherwise 0
 */
export function staleMinutes({ schedule, nowMs }) {
  const hit = SCHEDULE[schedule];
  if (!hit) return 0;
  const day = new Date(nowMs); day.setUTCHours(0, 0, 0, 0);
  let fire = day.getTime() + (hit.utcMin + hit.offset) * 60_000;
  if (fire > nowMs + 60_000) fire -= 86_400_000; // the latest time this cron was due (1 min clock slack)
  const slotOver = fire + (WAIT_UNTIL_MIN + 5 - hit.offset) * 60_000;
  return nowMs > slotOver ? Math.round((nowMs - fire) / 60_000) : 0;
}

/** The run-name the workflow gives each run (see `run-name:` in the yml), so a
 *  later run can tell which runs actually happened. */
export function runLabel({ event, schedule, inputMode }) {
  if (event === 'schedule') return `Release slots · ${schedule}`;
  if (event === 'workflow_dispatch') return `Release slots · manual ${inputMode || 'release'}`;
  return 'Release slots';
}

/** Did a run that could release (scheduled release/backup, or a manual release) happen? */
function isReleaseRun(r) {
  const title = r.display_title || r.name || '';
  // Runs from before run-name existed carry no label: count them (no false alarm).
  if (!title.includes(' · ') && ['schedule', 'workflow_dispatch'].includes(r.event)) return true;
  if (title.endsWith('· manual release')) return true;
  const cron = title.split(' · ')[1];
  // A run that started after its slot was over released nothing, so it must not hide a missed slot.
  return SCHEDULE[cron]?.mode === 'release' && !staleMinutes({ schedule: cron, nowMs: Date.parse(r.created_at) });
}

/** The slot instance (UTC ms) of `slot` on the day of `nowMs` (or the day before). */
function slotStartMs(nowMs, utcMin) {
  const day = new Date(nowMs); day.setUTCHours(0, 0, 0, 0);
  let t = day.getTime() + utcMin * 60_000;
  if (t > nowMs + 60 * 60_000) t -= 86_400_000; // e.g. 10 PM slot checked just after UTC midnight
  return t;
}

/**
 * Late-release alarms. Pure: give it now, this run, and the workflow's recent runs.
 * @param runs  workflow runs of release-slots.yml: {id, display_title, created_at}
 * @returns {{slot:string, at:number, kind:'primary-missed'|'slot-missed'}[]}
 *   primary-missed — a backup run found the slot's own release run never started
 *                    (the backup is releasing instead; informational)
 *   slot-missed    — no release run at all happened in the slot's window
 */
export function findLateSlots({ nowMs, run, runs, selfId }) {
  const out = [];
  const others = runs.filter((r) => r.id !== selfId);
  const ranBetween = (from, to, pred) => others.some((r) => {
    const t = Date.parse(r.created_at);
    return t >= from && t <= to && pred(r);
  });
  if (run.backup) {
    const s = SLOTS.find((x) => x.slot === run.slot);
    const at = slotStartMs(nowMs, s.utcMin);
    const primary = (r) => isReleaseRun(r) && !(SCHEDULE[(r.display_title || '').split(' · ')[1]]?.backup);
    if (!ranBetween(at - 15 * 60_000, nowMs, primary)) out.push({ slot: s.slot, at, kind: 'primary-missed' });
  }
  // The most recent slot whose whole window (incl. its backup) is over.
  const done = SLOTS
    .map((s) => ({ slot: s.slot, at: slotStartMs(nowMs, s.utcMin) }))
    .map((x) => (x.at + (OFFSETS.backup + 15) * 60_000 > nowMs ? { ...x, at: x.at - 86_400_000 } : x))
    .sort((a, b) => b.at - a.at)[0];
  if (done && !ranBetween(done.at - 15 * 60_000, done.at + LATE_WINDOW_MIN * 60_000, isReleaseRun)) {
    out.push({ ...done, kind: 'slot-missed' });
  }
  return out;
}


/**
 * The CI workflows that must have passed IN FULL on the release head. A plain
 * `push` run doesn't count: it only tests the change since the previous push.
 * Accepted: a workflow_dispatch run (no "before" commit → full suite) or a
 * pull_request run whose base is main (diffs against main → full release delta).
 */
export const REQUIRED_WORKFLOWS = [
  '.github/workflows/ci.yml',
  '.github/workflows/ci-frontend.yml',
  '.github/workflows/ci-backend-full.yml',
  '.github/workflows/security.yml',
];

/** Check names that must each have at least one green run on the head (sanity
 *  net: catches a renamed job silently dropping out of the gate). */
export const REQUIRED_CHECKS = [
  'Lint',
  'Unit Tests',
  'Build',
  'Test & Coverage',
  'Backend full suite',
  'Secret scan (gitleaks)',
  'Dependency audit (backend)',
  'Dependency audit (frontend)',
];

/** Branch protection's required checks on main. Read live from GitHub on every
 *  run; this copy is used only if GitHub returns none, so the gate never opens. */
export const BRANCH_REQUIRED_CHECKS = [
  'Build',
  'Test & Coverage',
  'Secret scan (gitleaks)',
  'Dependency audit (backend)',
  'Dependency audit (frontend)',
];

/** The backend full suite has one known flaky test (authRefreshRace "two
 *  tabs"); a single automatic re-run of its failed shard is the accepted fix. */
export const AUTO_RERUN_WORKFLOWS = ['.github/workflows/ci-backend-full.yml'];

export const PAUSE_LABEL = 'release-paused';

// Production deploy signals on the merge commit (what the hosting apps post).
export const DEPLOY_STATUS_CONTEXTS = {
  railway: process.env.RAILWAY_STATUS_CONTEXT || 'Autobacs India - EcommerceAutobacs',
};
export const PROD_DEPLOY_ENVIRONMENTS = ['Production', 'Autobacs India / production'];

export const SITE = {
  apiHealth: 'https://api.autobacsindia.com/health',
  www: 'https://www.autobacsindia.com/',
  login: 'https://api.autobacsindia.com/api/v1/auth/login',
};

// ── Pure decision functions (unit-tested) ─────────────────────────────────────

/** Resolve mode + slot label from the trigger. */
export function resolveRun({ event, schedule, inputMode }) {
  if (event === 'schedule') {
    const hit = SCHEDULE[schedule];
    if (!hit) throw new Error(`Unknown schedule "${schedule}" — SCHEDULE and the workflow crons disagree`);
    return { backup: false, ...hit, scheduled: true };
  }
  const mode = inputMode || 'release';
  if (!['prepare', 'check', 'release', 'verify'].includes(mode)) throw new Error(`Unknown mode "${mode}"`);
  return { mode, slot: 'manual run', scheduled: false, backup: false };
}

function isAcceptedFullRun(run) {
  // A run parked for approval ("action_required") never started: it tested nothing, so it
  // must not shadow a real full run. The bot-opened Release PR gets these on every push.
  if (run.conclusion === 'action_required') return false;
  if (run.event === 'workflow_dispatch') return true;
  if (run.event === 'pull_request') {
    return (run.pull_requests || []).some((pr) => pr.base?.ref === 'main');
  }
  return false;
}

/**
 * Is the head commit fully green?
 * @param runs       workflow runs for head_sha (GitHub "list workflow runs")
 * @param checkRuns  check runs for the commit
 * @param required   {names, contexts}: branch protection's required check names, and
 *                   the checks GitHub counts on the Release PR ({name, state, startedAt})
 * @returns {{state:'green'|'pending'|'failed'|'missing', missing:string[],
 *            pending:string[], failed:string[], rerun:number[], notes:string[]}}
 */
export function evaluateGate({ runs, checkRuns, required }) {
  const out = { missing: [], pending: [], failed: [], rerun: [], notes: [] };
  const suites = new Set();
  for (const path of REQUIRED_WORKFLOWS) {
    const latest = runs
      .filter((r) => r.path === path && isAcceptedFullRun(r))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (!latest) { out.missing.push(path); continue; }
    if (latest.check_suite_id) suites.add(latest.check_suite_id);
    if (latest.status !== 'completed') { out.pending.push(path); continue; }
    if (latest.conclusion === 'success') continue;
    out.failed.push(path);
    if (AUTO_RERUN_WORKFLOWS.includes(path) && (latest.run_attempt || 1) < 2) out.rerun.push(latest.id);
  }
  // Sanity net on the check names — only meaningful once the workflows finished.
  // Only the accepted runs' own checks: any branch cut from the same commit reports
  // the same names on it, and is not part of this release.
  const own = suites.size ? checkRuns.filter((c) => suites.has(c.check_suite?.id)) : checkRuns;
  if (!out.missing.length && !out.pending.length && !out.failed.length) {
    for (const name of REQUIRED_CHECKS) {
      const ofName = own.filter((c) => c.name === name);
      if (!ofName.length) { out.notes.push(`check "${name}" never reported`); out.missing.push(`check:${name}`); continue; }
      const anyRunning = ofName.some((c) => c.status !== 'completed');
      const anyRed = ofName.some((c) => c.status === 'completed' && !['success', 'skipped', 'neutral'].includes(c.conclusion));
      const latestPer = latestByStart(ofName);
      if (anyRunning) out.pending.push(`check:${name}`);
      else if (latestPer.conclusion !== 'success' && anyRed) out.failed.push(`check:${name}`);
    }
  }
  // What GitHub itself will demand at the merge. Fails closed: nothing known = missing.
  for (const name of required?.names?.length ? required.names : BRANCH_REQUIRED_CHECKS) {
    const latest = latestRequired((required?.contexts || []).filter((c) => c.name === name));
    if (!latest) out.missing.push(`${REQUIRED_PREFIX}${name}`);
    else if (latest.state === 'pending') out.pending.push(`${REQUIRED_PREFIX}${name}`);
    else if (latest.state !== 'success') out.failed.push(`${REQUIRED_PREFIX}${name}`);
  }
  const state = out.failed.length ? 'failed' : out.pending.length ? 'pending' : out.missing.length ? 'missing' : 'green';
  return { state, requiredTotal: (required?.names?.length ? required.names : BRANCH_REQUIRED_CHECKS).length, ...out };
}

const REQUIRED_PREFIX = 'required:';

/** Newest report of one required check; one that has not started yet is the newest. */
function latestRequired(list) {
  const at = (c) => (c.startedAt ? Date.parse(c.startedAt) : Infinity);
  return list.reduce((best, c) => (!best || at(c) > at(best) ? c : best), null);
}

/** One node of the PR's statusCheckRollup → {name, state, startedAt}. */
export function normalizeContext(n) {
  if (n.__typename === 'StatusContext') {
    const state = n.state === 'SUCCESS' ? 'success' : ['PENDING', 'EXPECTED'].includes(n.state) ? 'pending' : 'failed';
    return { name: n.context, state, startedAt: n.createdAt };
  }
  const state = n.status !== 'COMPLETED' ? 'pending' : n.conclusion === 'SUCCESS' ? 'success' : 'failed';
  return { name: n.name, state, startedAt: n.startedAt };
}

/**
 * GitHub counts none of the required checks on this PR, so it will refuse the merge
 * however long we wait. All of them, not some: `Build` only appears once lint and
 * tests are done, so a few missing names just means CI is under way.
 */
export function requiredNeverStarted(gate) {
  const of = (list) => list.filter((x) => x.startsWith(REQUIRED_PREFIX)).length;
  return Boolean(gate.requiredTotal) && of(gate.missing) === gate.requiredTotal;
}

function latestByStart(list) {
  return [...list].sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))[0];
}

/**
 * The release decision. Inputs are plain facts gathered by main(); `headSha` is
 * the Release PR's head (the snapshot commit, or develop for a workflow release).
 * @returns {{action:'skip'|'merge', kind?:string, reason:string, fail?:boolean}}
 *   kind (skips only): paused · nothing · main-missing · needs-person · no-pr ·
 *   moved · not-green — alertForSkip() decides which of these page a developer.
 */
export function decideRelease(f) {
  const skip = (kind, reason, fail) => ({ action: 'skip', kind, reason, ...(fail ? { fail: true } : {}) });
  if (f.paused) return skip('paused', `paused — issue #${f.paused} is open with label "${PAUSE_LABEL}". Close it once the site is fine.`);
  if (!f.pendingCount) return skip('nothing', 'nothing new to release');
  if (!f.mainInHead) return skip('main-missing', 'main has commits the release lacks (a hotfix was not carried back into develop) — fix develop first', true);
  if (f.workflowChanges.length) return skip('needs-person', `this release changes workflow files (${f.workflowChanges.join(', ')}); GitHub does not let the automatic token merge those — a person must merge this Release PR`);
  if (!f.prNumber) return skip('no-pr', 'no Release PR could be opened', true);
  if (f.prHeadSha !== f.headSha) return skip('moved', 'the release head moved while checking — next run');
  if (f.gate.state !== 'green') {
    const what = [...f.gate.failed.map((x) => `failed: ${x}`), ...f.gate.pending.map((x) => `still running: ${x}`), ...f.gate.missing.map((x) => `not run yet: ${x}`)];
    return skip('not-green', `checks not green on ${f.headSha.slice(0, 7)} (${what.join('; ')})`);
  }
  return { action: 'merge', reason: `all checks green on ${f.headSha.slice(0, 7)}` };
}

/** What prepare/check/release should do to get the checks moving (never in dry run). */
export function remediation(gate) {
  return {
    dispatch: gate.missing.filter((m) => REQUIRED_WORKFLOWS.includes(m)),
    rerun: gate.rerun,
  };
}

/** Can time alone turn this skip into a release? Running / unreported checks and a flaky re-run: yes. Red: no. */
export function canWait(decision, gate) {
  if (decision.kind !== 'not-green' || !gate) return false;
  return gate.failed.every((f) => AUTO_RERUN_WORKFLOWS.includes(f)) && (!gate.failed.length || gate.rerun.length > 0);
}

/** GitHub's "required status checks" refusal: another push to the same commit restarted them. */
export const isChecksRefusal = (e) => e?.status === 405 && /required status check/i.test(e.message || '');

/**
 * Decide → merge, or wait and decide again until the deadline.
 * Every look calls observe() for fresh facts; only a fresh green look can merge.
 * @param observe  async () → the facts decideRelease() takes
 * @param help     async (gate) → start missing CI / re-run the flaky shard
 * @param merge    async () → merge sha; throws when GitHub refuses
 * @returns {{outcome:'merged', mergeSha} | {outcome:'refused', error}
 *          | {outcome:'skip', decision, gate, expired:boolean}}
 */
export async function runReleaseWindow({ deadlineMs, observe, help, merge, log, now = Date.now, wait = sleep, pollMs = POLL_MS }) {
  let last = null;
  for (;;) {
    let result;
    try {
      const facts = await observe();
      const decision = decideRelease(facts);
      log(`**Decision: ${decision.action.toUpperCase()}** — ${decision.reason}`);
      result = { outcome: 'skip', decision, gate: facts.gate, expired: false };
    } catch (e) {
      if (!last) throw e; // the first look must work; a later hiccup only costs one look
      log(`(could not read GitHub, looking again: ${e.message})`);
      result = last;
      result.stale = true;
    }
    let waitable = result.stale || canWait(result.decision, result.gate);
    if (!result.stale && result.decision.action === 'merge') {
      try {
        return { outcome: 'merged', mergeSha: await merge() };
      } catch (error) {
        if (!isChecksRefusal(error)) return { outcome: 'refused', error };
        log(`GitHub wants the required checks again: ${error.message}`);
        result = { outcome: 'refused', error };
        waitable = true;
      }
    } else if (!result.stale && result.decision.kind === 'not-green') {
      await help(result.gate);
    }
    delete result.stale;
    if (!waitable) return result;
    if (now() + pollMs > deadlineMs) return result.outcome === 'skip' ? { ...result, expired: true } : result;
    last = result;
    await wait(pollMs);
  }
}

// ── Snapshot branch + Release PR choice ──────────────────────────────────────

const istParts = (ms) => {
  const d = new Date(ms + 330 * 60_000).toISOString(); // 2026-12-16T13:29:…
  return { date: d.slice(0, 10), compact: d.slice(0, 10).replaceAll('-', ''), hhmm: d.slice(11, 16).replace(':', '') };
};

/** `release/20261216-1329` — the IST moment the snapshot was taken. Unique per prepare run. */
export function snapshotBranch(nowMs) {
  const { compact, hhmm } = istParts(nowMs);
  return `${RELEASE_BRANCH_PREFIX}${compact}-${hhmm}`;
}

/** Is this open PR (GitHub "pull" object) a Release PR? Head `develop` or `release/…`, base main. */
export function isReleasePr(pr) {
  if (pr?.base?.ref !== 'main') return false;
  const ref = pr?.head?.ref || '';
  return ref === 'develop' || ref.startsWith(RELEASE_BRANCH_PREFIX);
}

/**
 * What prepare should do with the open Release PRs.
 * @param prs              open PRs into main (any)
 * @param developSha       develop's head now
 * @param workflowChanges  workflow files that differ between main and develop
 * @returns {{action:'keep'|'snapshot'|'develop-pr', keep:object|null, close:object[]}}
 *   keep        — an open Release PR already holds exactly what should go out
 *   snapshot    — take a new `release/…` snapshot at developSha (close the rest)
 *   develop-pr  — workflow files change: use a develop→main PR, a person merges
 */
export function planSnapshot({ prs, developSha, workflowChanges }) {
  const releases = prs.filter(isReleasePr).sort((a, b) => b.number - a.number);
  if (workflowChanges.length) {
    const keep = releases.find((p) => p.head.ref === 'develop') || null;
    return { action: keep ? 'keep' : 'develop-pr', keep, close: releases.filter((p) => p !== keep) };
  }
  const same = releases.find((p) => p.head.ref.startsWith(RELEASE_BRANCH_PREFIX) && p.head.sha === developSha) || null;
  return same
    ? { action: 'keep', keep: same, close: releases.filter((p) => p !== same) }
    : { action: 'snapshot', keep: null, close: releases };
}

/** The Release PR a check/release run works on: the newest open one. */
export function currentReleasePr(prs) {
  return prs.filter(isReleasePr).sort((a, b) => b.number - a.number)[0] || null;
}

// ── Alerts (phone notification to the developer team, never email) ───────────

export const ALERT_MARK = 'RELEASE-ALERT';

/**
 * Which skips page a developer. Quiet: paused (the pause issue already says it),
 * nothing new, and a head that moved (the next run handles it). Not green is always
 * loud: a release run only gives up on a red check or when its wait is over.
 * @returns {null | {kind:string, title:string, body:string}}
 */
export function alertForSkip({ run, decision, gate, prNumber, headSha }) {
  const slot = run.slot === 'manual run' ? 'Next' : run.slot;
  const pr = prNumber ? ` (Release PR #${prNumber})` : '';
  switch (decision.kind) {
    case 'needs-person':
      return { kind: 'needs-person', title: `${slot} release needs you`, body: `It changes GitHub workflow files, which the robot may not merge. Merge Release PR #${prNumber} at the slot (Create a merge commit).` };
    case 'main-missing':
      return { kind: 'main-missing', title: `${slot} release blocked`, body: 'main has a hotfix that develop lacks. Open a PR main → develop and merge it.' };
    case 'no-pr':
      return { kind: 'no-pr', title: `${slot} release blocked`, body: 'The Release PR could not be opened. Check the Release slots run in GitHub Actions.' };
    case 'not-green': {
      if (gate && !gate.failed.length && requiredNeverStarted(gate)) return notCountedAlert({ slot, headSha, prNumber });
      const failed = gate?.failed.length ? `Failed: ${gate.failed.map((x) => x.split('/').pop()).join(', ')}.` : 'Checks did not finish in time.';
      return { kind: 'not-green', title: `${slot} release skipped`, body: `${failed} It waits for the next slot${pr}.` };
    }
    default:
      return null;
  }
}

/** The checks on this commit do not count for GitHub; a person's push of the same commit makes CI that does. */
export function notCountedAlert({ slot, headSha, prNumber }) {
  const sha = headSha.slice(0, 12);
  return {
    kind: 'not-counted',
    title: `${slot} release is stuck: GitHub counts no checks`,
    body: `The last commit on develop was pushed by a robot. Ask a developer to run: git fetch && git push origin ${sha}:refs/heads/ci/release-${sha} — Release PR #${prNumber} can go about 8 min later.`,
  };
}

/** Alerts raised by the check run (slot −14), before anything is skipped. */
export function alertForCheck({ run, gate, prNumber, workflowChanges }) {
  const slot = run.slot === 'manual run' ? 'Next' : run.slot;
  if (workflowChanges.length) return alertForSkip({ run, decision: { kind: 'needs-person' }, gate, prNumber });
  if (!prNumber) return { kind: 'no-pr', title: `${slot} release has no Release PR`, body: 'The cut-off run did not open one. Check the Release slots run in GitHub Actions.' };
  const hardFail = gate.failed.filter((f) => !gate.rerun.length || !AUTO_RERUN_WORKFLOWS.includes(f));
  if (hardFail.length) {
    return { kind: 'not-green', title: `${slot} release will be skipped`, body: `Failed: ${hardFail.map((x) => x.split('/').pop()).join(', ')} on Release PR #${prNumber}. Fix it on develop; it goes at the next slot.` };
  }
  return null; // "GitHub counts no checks" is repaired — or alerted — by the start-checks job
}

/**
 * The log line the backend turns into one phone notification. `key` dedupes:
 * one per slot instance and problem kind (check, release and backup repeating
 * the same problem → one notification).
 */
export function alertLine({ nowMs, run, alert }) {
  const { date } = istParts(nowMs);
  const slot = run.slot === 'manual run' ? 'manual' : run.slot;
  const key = alert.key || `release:${date}:${slot}:${alert.kind}`;
  return `${ALERT_MARK} ${JSON.stringify({ key, title: alert.title, body: alert.body })}`;
}

/**
 * Production deploy state for the merge commit.
 *
 * Judged from the PRODUCTION deployment records, not the commit status line: after
 * a release `develop` moves to the same commit, so the test-tier deploys post
 * statuses with the same context names and can overwrite the production ones.
 *   • Vercel: a "Production" deployment must exist and end in success.
 *   • Railway: if a production deployment exists it must end in success; if none
 *     exists (frontend-only release) Railway's status must say success
 *     ("No deployment needed - watched paths not modified").
 * @param statuses     combined-status `statuses` array for the commit
 * @param deployments  [{environment, state}] latest state per production deployment
 */
export function evaluateDeploy({ statuses, deployments }) {
  const [vercelEnv, railwayEnv] = PROD_DEPLOY_ENVIRONMENTS;
  const verdict = (who, dep, fallbackStatus) => {
    if (dep) {
      if (dep.state === 'success') return { s: 'success', r: `${who}: deployed` };
      if (['failure', 'error'].includes(dep.state)) return { s: 'failure', r: `${who} production deployment ${dep.state}` };
      return { s: 'pending', r: `${who}: ${dep.state || 'queued'}` };
    }
    if (!fallbackStatus) return { s: 'pending', r: `${who}: no production deployment yet` };
    const st = statuses.find((x) => x.context === fallbackStatus);
    if (!st || st.state === 'pending') return { s: 'pending', r: `${who}: waiting` };
    if (st.state === 'success') return { s: 'success', r: `${who}: ${st.description || 'success'}` };
    return { s: 'failure', r: `${who} reports "${st.state}": ${st.description || ''}` };
  };
  const parts = [
    verdict('Vercel', deployments.find((d) => d.environment === vercelEnv), null),
    verdict('Railway', deployments.find((d) => d.environment === railwayEnv), DEPLOY_STATUS_CONTEXTS.railway),
  ];
  const state = parts.some((p) => p.s === 'failure') ? 'failure' : parts.some((p) => p.s === 'pending') ? 'pending' : 'success';
  return { state, reason: parts.map((p) => p.r).join('; ') };
}

/** Expected status codes for the three site checks. */
export function evaluateSite(results) {
  const want = { apiHealth: 200, www: 200, badLogin: 401 };
  const bad = Object.entries(want).filter(([k, code]) => results[k] !== code);
  return { ok: !bad.length, bad: bad.map(([k, code]) => `${k}: got ${results[k]}, expected ${code}`) };
}

export function renderBody({ commits, sha, slot, files, frozen = true }) {
  return [
    `## What goes live at the ${slot} IST slot`,
    '',
    `Release head: \`${sha}\` — the merge is pinned to exactly this commit.`,
    '',
    '```',
    commits.trim() || '(none)',
    '```',
    '',
    `Files changed: ${files}`,
    '',
    '## How this release works',
    frozen
      ? '- This is a **snapshot of `develop` taken at the cut-off** (31 min before the slot). It does not change: anything merged into `develop` after the cut-off goes out at the next slot.'
      : '- ⚠ This release changes **GitHub workflow files**, so it cannot be a snapshot and the robot may not merge it: **a person merges it at the slot** (Create a merge commit). It follows `develop` until then.',
    '- At the slot time the **Release slots** workflow merges this PR **only if** every check is green on the commit above.',
    '- Not green, or nothing new → the slot is skipped and everything waits for the next one (8:00 AM · 2:00 PM · 5:30 PM · 10:00 PM IST). Anything that needs a person is sent to the developer team as a phone notification (RV Workspace), never by email.',
    '- After merging it waits for Railway + Vercel, then checks the API health, the home page and that a wrong password is refused. If anything fails it opens a `release-paused` issue and no more automatic releases happen until that issue is closed.',
    '- You can still merge it by hand any time (use **Create a merge commit**). Urgent fix → hotfix PR straight to `main`.',
    '',
    '_Kept up to date by the release-slots workflow._',
  ].join('\n');
}

// ── Starting checks that GitHub counts ───────────────────────────────────────

export const AUTO_CI_PREFIX = 'ci/auto-release-';

/** github.com's published host key (https://api.github.com/meta → ssh_keys). */
const GITHUB_KNOWN_HOST = 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

/**
 * What to push. Pure.
 * @param remote  existing auto branches on GitHub: {ref (full), sha}[]
 * @returns {{already:boolean, refspecs:string[]}} already = this commit was pushed
 *   before and GitHub still counts nothing, so pushing again cannot help
 */
export function planAutoPush({ sha, remote }) {
  const ref = `refs/heads/${AUTO_CI_PREFIX}${sha.slice(0, 12)}`;
  if (remote.some((x) => x.ref === ref)) return { already: true, refspecs: [] };
  const old = remote.filter((x) => x.ref.startsWith(`refs/heads/${AUTO_CI_PREFIX}`)).map((x) => `:${x.ref}`);
  return { already: false, refspecs: [`${sha}:${ref}`, ...old] };
}

/**
 * The start-checks job. `pushGit(args)` runs git with the deploy key.
 * @returns {{ok:boolean, reason:string}}
 */
export function startCountedChecks({ sha, key, repo, pushGit }) {
  if (!/^[0-9a-f]{40}$/.test(sha || '')) return { ok: false, reason: 'no commit given' };
  if (!key?.trim()) return { ok: false, reason: 'the RELEASE_PUSH_KEY secret is not set' };
  const url = `git@github.com:${repo}.git`;
  try {
    const remote = pushGit(['ls-remote', url, `refs/heads/${AUTO_CI_PREFIX}*`]).split('\n').filter(Boolean)
      .map((l) => { const [oid, ref] = l.split('\t'); return { sha: oid, ref }; });
    const plan = planAutoPush({ sha, remote });
    if (plan.already) return { ok: false, reason: 'this commit was already pushed once and GitHub still counts no checks' };
    pushGit(['push', url, ...plan.refspecs]);
    return { ok: true, reason: `pushed ${sha.slice(0, 7)} as ${AUTO_CI_PREFIX}${sha.slice(0, 12)}` };
  } catch (e) {
    return { ok: false, reason: `git push failed: ${String(e.stderr || e.message).trim().slice(0, 300)}` };
  }
}

/** git over SSH with the deploy key, which exists on disk only while `fn` runs. */
function withDeployKey(key, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'release-key-')); // created 0700
  try {
    writeFileSync(join(dir, 'key'), `${(key || '').trim()}\n`, { mode: 0o600 });
    writeFileSync(join(dir, 'known_hosts'), `${GITHUB_KNOWN_HOST}\n`);
    const ssh = `ssh -i ${join(dir, 'key')} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=${join(dir, 'known_hosts')}`;
    return fn((args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_SSH_COMMAND: ssh } }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ── GitHub I/O ────────────────────────────────────────────────────────────────

function makeApi({ token, repo }) {
  return async function api(method, path, body) {
    const url = path.startsWith('http') ? path : `https://api.github.com/repos/${repo}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error(`${method} ${path} → ${res.status}: ${data?.message || text}`);
      err.status = res.status;
      throw err;
    }
    return data;
  };
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
function setOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

/** Print the alert line the backend sends to the developers' phones (never email). */
function raiseAlert({ run, alert, dryRun }) {
  if (!alert) return;
  const line = alertLine({ nowMs: Date.now(), run, alert });
  summary(`📱 ${dryRun ? 'DRY RUN — would alert' : 'Alert'} the developer team: **${alert.title}** — ${alert.body}`);
  if (!dryRun) console.log(line);
}

async function readPause(api) {
  return (await api('GET', `/issues?labels=${PAUSE_LABEL}&state=open&per_page=1`))[0]?.number || null;
}

async function openPause(api, { dryRun, title, body, owner }) {
  if (dryRun) { summary(`DRY RUN — would open issue: ${title}`); return; }
  try { await api('POST', '/labels', { name: PAUSE_LABEL, color: 'B60205', description: 'Automatic releases are paused until this is closed' }); } catch (e) { if (e.status !== 422) throw e; }
  const issue = await api('POST', '/issues', { title, body, labels: [PAUSE_LABEL] });
  try { await api('POST', `/issues/${issue.number}/assignees`, { assignees: [owner] }); } catch { /* best effort */ }
  summary(`🚨 Opened issue #${issue.number} — automatic releases paused.`);
}

async function raiseLateAlarms(api, { run, dryRun, selfId }) {
  try {
    const since = new Date(Date.now() - 26 * 3_600_000).toISOString();
    const runs = (await api('GET', `/actions/workflows/release-slots.yml/runs?created=%3E%3D${since}&per_page=100`)).workflow_runs;
    for (const l of findLateSlots({ nowMs: Date.now(), run, runs, selfId })) {
      // primary-missed is informational (the backup is releasing) — no alert.
      if (l.kind !== 'slot-missed') { summary(`(the ${l.slot} release run never started; this backup run took over)`); continue; }
      const day = new Date(l.at + 330 * 60_000).toISOString().slice(0, 10);
      raiseAlert({ run, dryRun, alert: {
        key: `release-late:${day}:${l.slot}`,
        title: `${l.slot} release never ran`,
        body: 'Neither the release run nor its backup started. The work goes out at the next slot, or run Release slots by hand (mode release).',
      } });
    }
  } catch (e) {
    // The alarm must never block a release.
    summary(`(late-release check skipped: ${e.message})`);
  }
}

/** Branch protection's required checks + what GitHub counts on the PR (see evaluateGate). */
async function gatherRequired(api, { sha, prNumber, repo }) {
  const names = (await api('GET', '/branches/main')).protection?.required_status_checks?.contexts || [];
  const [owner, name] = repo.split('/');
  const contexts = [];
  for (let after = null, page = 1; page <= 10; page += 1) {
    const res = await api('POST', 'https://api.github.com/graphql', {
      query: `query($owner:String!,$name:String!,$pr:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$pr){
        commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100,after:$after){pageInfo{hasNextPage endCursor}
          nodes{__typename ... on CheckRun{name status conclusion startedAt} ... on StatusContext{context state createdAt}}}}}}}}}}`,
      variables: { owner, name, pr: prNumber, after },
    });
    if (res.errors?.length) throw new Error(`GraphQL: ${res.errors[0].message}`);
    const commit = res.data.repository.pullRequest.commits.nodes[0]?.commit;
    if (commit?.oid !== sha) break; // another commit's checks say nothing about this one → missing
    const list = commit.statusCheckRollup?.contexts;
    if (!list) break;
    contexts.push(...list.nodes.map(normalizeContext));
    if (!list.pageInfo.hasNextPage) break;
    after = list.pageInfo.endCursor;
  }
  return { names, contexts };
}

async function gatherGate(api, { sha, prNumber, repo }) {
  // By event: push runs of branches cut from the same commit could fill the first page.
  const runs = [];
  for (const event of ['workflow_dispatch', 'pull_request']) {
    runs.push(...(await api('GET', `/actions/runs?head_sha=${sha}&event=${event}&per_page=100`)).workflow_runs);
  }
  const checkRuns = [];
  for (let page = 1; page <= 5; page += 1) {
    const r = await api('GET', `/commits/${sha}/check-runs?per_page=100&page=${page}`);
    checkRuns.push(...r.check_runs);
    if (r.check_runs.length < 100) break;
  }
  return evaluateGate({ runs, checkRuns, required: await gatherRequired(api, { sha, prNumber, repo }) });
}

function describeGate(sha, gate) {
  const parts = [...gate.failed.map((x) => `failed ${x}`), ...gate.pending.map((x) => `running ${x}`), ...gate.missing.map((x) => `missing ${x}`)];
  return `Checks on \`${sha.slice(0, 7)}\`: **${gate.state}**${parts.length ? ` — ${parts.join(', ')}` : ''}`;
}

async function remediate(api, gate, dryRun, ref) {
  const { dispatch, rerun } = remediation(gate);
  for (const path of dispatch) {
    const file = path.split('/').pop();
    if (dryRun) summary(`DRY RUN — would start ${file} on ${ref}`);
    else { await api('POST', `/actions/workflows/${file}/dispatches`, { ref }); summary(`Started ${file} on ${ref}`); }
  }
  for (const id of rerun) {
    if (dryRun) summary(`DRY RUN — would re-run failed jobs of run ${id} (known flaky test)`);
    else { await api('POST', `/actions/runs/${id}/rerun-failed-jobs`); summary(`Re-running failed jobs of run ${id} once (known flaky test)`); }
  }
}

async function verifyDeployAndSite(api, { sha, owner, dryRun, prNumber }) {
  const deadline = Date.now() + Number(process.env.DEPLOY_WAIT_MINUTES || 25) * 60_000;
  let deploy;
  for (;;) {
    const statuses = (await api('GET', `/commits/${sha}/status`)).statuses;
    const deps = await api('GET', `/deployments?sha=${sha}&per_page=30`);
    const deployments = [];
    for (const d of deps) {
      if (!PROD_DEPLOY_ENVIRONMENTS.includes(d.environment)) continue;
      const st = await api('GET', `/deployments/${d.id}/statuses?per_page=1`);
      deployments.push({ environment: d.environment, state: st[0]?.state });
    }
    deploy = evaluateDeploy({ statuses, deployments });
    console.log(`deploy: ${deploy.state} — ${deploy.reason}`);
    if (deploy.state !== 'pending' || Date.now() > deadline) break;
    await sleep(30_000);
  }

  let site = { ok: false, bad: ['not checked'] };
  if (deploy.state === 'success') {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const results = await probeSite();
      site = evaluateSite(results);
      console.log(`site check ${attempt}: ${JSON.stringify(results)}`);
      if (site.ok) break;
      await sleep(30_000);
    }
  }

  const ok = deploy.state === 'success' && site.ok;
  summary(`Deploy: **${deploy.state}** — ${deploy.reason}`);
  summary(`Site: ${site.ok ? '**OK** (api /health 200 · www 200 · wrong password 401)' : `**FAILED** — ${site.bad.join('; ')}`}`);
  if (!ok) {
    const problem = deploy.state !== 'success'
      ? `The deploy did not finish successfully: ${deploy.reason}`
      : `The site checks failed: ${site.bad.join('; ')}`;
    await openPause(api, {
      dryRun,
      owner,
      title: `🚨 Release check failed — automatic releases paused (${sha.slice(0, 7)})`,
      body: [
        `@${owner} the automatic release${prNumber ? ` (PR #${prNumber})` : ''} went to \`main\` as \`${sha}\`, but the check afterwards failed.`,
        '',
        `**What failed:** ${problem}`,
        '',
        'Nothing was rolled back automatically. **No more automatic releases happen until this issue is closed.**',
        '',
        '**What to do**',
        '1. Open https://www.autobacsindia.com and try home → a product → cart.',
        '2. If it is broken, roll back (docs/HOW-TO-RELEASE.md → "roll back"), then ask a Claude session to fix it on `develop`.',
        '3. When the site is fine again, **close this issue**. The next slot releases as normal.',
        '',
        `Run: ${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
      ].join('\n'),
    });
    raiseAlert({ run: { slot: 'manual run' }, dryRun, alert: {
      key: `release-broken:${sha.slice(0, 12)}`,
      title: 'Release went live but the site check failed',
      body: `${problem}. Automatic releases are paused. Check the site; roll back if broken (docs/HOW-TO-RELEASE.md), then close the release-paused issue.`,
    } });
  }
  return ok;
}

async function probeSite() {
  const code = async (url, init) => {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'autobacs-release-slots' }, ...init });
      return res.status;
    } catch { return 0; }
  };
  return {
    apiHealth: await code(SITE.apiHealth),
    www: await code(SITE.www),
    badLogin: await code(SITE.login, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'autobacs-release-slots' },
      body: JSON.stringify({ email: 'release-check@example.invalid', password: 'not-a-real-password' }),
    }),
  };
}

// ── Main ──────────────────────────────────────────────────────────────────────

export async function main(env = process.env) {
  const dryRun = env.DRY_RUN === '1' || env.DRY_RUN === 'true';
  const repo = env.GITHUB_REPOSITORY;
  const owner = env.GITHUB_REPOSITORY_OWNER || repo.split('/')[0];
  const api = makeApi({ token: env.GH_TOKEN, repo });
  // FORCE_MODE=verify is the workflow's post-merge step (same run as the merge).
  const resolved = withSlotFromClock(resolveRun({ event: env.EVENT_NAME, schedule: env.SCHEDULE, inputMode: env.INPUT_MODE }), Date.now());
  const run = env.FORCE_MODE ? { ...resolved, mode: env.FORCE_MODE } : resolved;
  summary(`## Release slots — ${run.mode} · ${run.slot}${dryRun ? ' · DRY RUN (no changes made)' : ''}`);
  setOutput('merged', 'false');

  if (run.mode === 'start-checks') {
    const sha = env.STUCK_SHA;
    const res = withDeployKey(env.RELEASE_PUSH_KEY, (pushGit) => startCountedChecks({ sha, key: env.RELEASE_PUSH_KEY, repo, pushGit }));
    summary(`${res.ok ? '✅' : '❌'} Start checks GitHub counts: ${res.reason}`);
    // At the cut-off the check run still follows and tries again; from then on a person is needed.
    if (!res.ok && resolved.mode !== 'prepare') raiseAlert({ run, dryRun, alert: notCountedAlert({ slot: run.slot === 'manual run' ? 'Next' : run.slot, headSha: sha, prNumber: env.PR_NUMBER }) });
    return;
  }

  if (run.mode === 'verify') {
    const sha = env.MERGE_SHA || git('rev-parse', 'origin/main');
    summary(`Checking the live deploy of main \`${sha.slice(0, 7)}\``);
    const ok = await verifyDeployAndSite(api, { sha, owner, dryRun, prNumber: env.PR_NUMBER });
    if (!ok) process.exitCode = 1;
    return;
  }

  await raiseLateAlarms(api, { run, dryRun, selfId: Number(env.GITHUB_RUN_ID) || 0 });

  const late = run.scheduled ? staleMinutes({ schedule: env.SCHEDULE, nowMs: Date.now() }) : 0;
  if (late) {
    summary(`**Decision: SKIP** — GitHub started this ${run.slot} ${run.mode} run ${late} min late, after its slot was over. Nothing was changed; newer work goes at the next slot.`);
    return;
  }

  // Facts about develop (what a NEW snapshot would contain)
  const paused = await readPause(api);
  const developSha = git('rev-parse', 'origin/develop');
  const workflowFilesBetween = (from, to) => git('diff', '--name-only', from, to).split('\n').filter((f) => f.startsWith('.github/workflows/'));
  const newOnDevelop = git('rev-list', '--count', '--no-merges', 'origin/main..origin/develop') !== '0';
  summary(`develop \`${developSha.slice(0, 7)}\`${paused ? ` · ⏸ paused by #${paused}` : ''}`);

  const openPrs = await api('GET', '/pulls?state=open&base=main&per_page=50');
  let pr = currentReleasePr(openPrs);

  if (run.mode === 'release' && !pr) {
    const closed = await api('GET', '/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=30');
    const done = releasedThisSlot({ prs: closed, nowMs: Date.now() });
    if (done) { summary(`**Decision: SKIP** — the ${run.slot} release already went out (PR #${done.number}); newer work goes at the next slot`); return; }
  }

  // ── Cut-off: take the snapshot (prepare; or any run that finds no Release PR at all)
  if ((run.mode === 'prepare' || !pr) && newOnDevelop && !paused) {
    const plan = planSnapshot({ prs: openPrs, developSha, workflowChanges: workflowFilesBetween('origin/main', 'origin/develop') });
    for (const old of plan.close) {
      if (dryRun) { summary(`DRY RUN — would close the older Release PR #${old.number}`); continue; }
      await api('PATCH', `/pulls/${old.number}`, { state: 'closed' });
      if (old.head.ref.startsWith(RELEASE_BRANCH_PREFIX)) await api('DELETE', `/git/refs/heads/${old.head.ref}`).catch(() => {});
      summary(`Closed the older Release PR #${old.number} (a newer cut-off replaces it)`);
    }
    if (plan.action === 'keep') {
      pr = plan.keep;
      summary(`Release PR #${pr.number} already holds develop \`${developSha.slice(0, 7)}\``);
    } else {
      const head = plan.action === 'snapshot' ? snapshotBranch(Date.now()) : 'develop';
      const title = `Release — ${run.slot === 'manual run' ? 'next slot' : `${run.slot} IST`}`;
      if (dryRun) {
        summary(`DRY RUN — would ${plan.action === 'snapshot' ? `snapshot develop into ${head} and ` : ''}open a Release PR ${head} → main`);
        pr = null;
      } else {
        try {
          if (plan.action === 'snapshot') await api('POST', '/git/refs', { ref: `refs/heads/${head}`, sha: developSha });
          pr = await api('POST', '/pulls', { base: 'main', head, title, body: 'Filling in…' });
          summary(`Cut-off: opened Release PR #${pr.number} from \`${head}\` at \`${developSha.slice(0, 7)}\``);
        } catch (e) {
          pr = null;
          summary(`❌ Could not open the Release PR: ${e.message}`);
          if (e.status === 403) summary('→ Owner: Settings → Actions → General → Workflow permissions → tick "Allow GitHub Actions to create and approve pull requests" → Save.');
        }
      }
    }
  }

  // ── Facts about THE RELEASE (the PR's head — a frozen snapshot, or develop)
  const headRef = pr?.head.ref || 'develop';
  const headSha = pr?.head.sha || developSha;
  const ensureLocal = () => { try { git('cat-file', '-e', `${headSha}^{commit}`); } catch { git('fetch', '-q', 'origin', headSha); } };
  if (pr) ensureLocal();
  const commits = git('log', '--no-merges', '--format=%h %s (%an)', `origin/main..${headSha}`);
  const pendingCount = commits ? commits.split('\n').length : 0;
  const isMainInHead = () => { try { git('merge-base', '--is-ancestor', 'origin/main', headSha); return true; } catch { return false; } };
  const changed = git('diff', '--name-only', 'origin/main', headSha).split('\n').filter(Boolean);
  const workflowChanges = changed.filter((f) => f.startsWith('.github/workflows/'));
  summary(`Release ${pr ? `PR #${pr.number} · \`${headRef}\`` : '(no Release PR)'} · \`${headSha.slice(0, 7)}\` · ${pendingCount} commit(s) · ${changed.length} file(s)`);
  if (commits) summary(`\n\`\`\`\n${commits}\n\`\`\`\n`);
  if (pr && !dryRun && pendingCount) {
    const title = `Release — ${run.slot === 'manual run' ? 'next slot' : `${run.slot} IST`} (${pendingCount} change(s))`;
    await api('PATCH', `/pulls/${pr.number}`, { title, body: renderBody({ commits, sha: headSha, slot: run.slot === 'manual run' ? 'next' : run.slot, files: changed.length, frozen: headRef !== 'develop' }) });
  }

  const readGate = async () => {
    const g = await gatherGate(api, { sha: headSha, prNumber: pr.number, repo });
    summary(describeGate(headSha, g));
    return g;
  };
  const gate = pr && pendingCount ? await readGate() : { state: 'missing', missing: [], pending: [], failed: [], rerun: [], notes: [] };
  const canHelp = pr && pendingCount && !paused && !workflowChanges.length;

  if (run.mode === 'prepare' || run.mode === 'check') {
    if (canHelp) await remediate(api, gate, dryRun, headRef);
    // Also for a release a person merges: GitHub asks them for the same checks.
    if (pr && pendingCount && !paused && requiredNeverStarted(gate)) {
      await sleep(dryRun ? 0 : 30_000); // a PR opened seconds ago may not list its checks yet
      if (requiredNeverStarted(await readGate())) {
        summary(`${dryRun ? 'DRY RUN — would push' : 'Pushing'} this commit as a ${AUTO_CI_PREFIX}… branch: GitHub counts none of its checks`);
        if (!dryRun) { setOutput('stuck_sha', headSha); setOutput('pr_number', String(pr.number)); }
      }
    }
    if (run.mode === 'check' && pendingCount && !paused) raiseAlert({ run, dryRun, alert: alertForCheck({ run, gate, prNumber: pr?.number, workflowChanges }) });
    if (run.mode === 'prepare' && workflowChanges.length && pr) raiseAlert({ run, dryRun, alert: alertForSkip({ run, decision: { kind: 'needs-person' }, gate, prNumber: pr.number }) });
    if (workflowChanges.length) summary(`⚠ Workflow files change in this release (${workflowChanges.join(', ')}) — a person merges it at the slot.`);
    return;
  }

  // release
  const firstFacts = {
    paused, pendingCount, mainInHead: isMainInHead(), workflowChanges,
    prNumber: dryRun && !pr ? 'dry-run' : pr?.number,
    prHeadSha: dryRun && !pr ? headSha : pr?.head.sha,
    headSha, gate,
  };
  // Later looks: everything that may have changed while waiting. headSha never does.
  const freshFacts = async () => {
    git('fetch', '-q', 'origin', 'main', 'develop');
    const now = await api('GET', `/pulls/${pr.number}`);
    return {
      ...firstFacts,
      paused: await readPause(api),
      pendingCount: now.merged ? 0 : pendingCount, // someone released it by hand
      mainInHead: isMainInHead(),
      prHeadSha: now.state === 'open' ? now.head.sha : null,
      gate: await readGate(),
    };
  };
  let looks = 0;
  const askedRerun = new Set();
  const deadlineMs = releaseDeadline({ run, nowMs: Date.now(), dryRun });
  const result = await runReleaseWindow({
    deadlineMs,
    log: summary,
    observe: async () => { looks += 1; return looks === 1 ? firstFacts : freshFacts(); },
    help: async (g) => {
      if (!canHelp) return;
      // Missing CI is started once; GitHub needs a moment to list a run we asked for.
      const todo = { missing: looks === 1 ? g.missing : [], rerun: g.rerun.filter((id) => !askedRerun.has(id)) };
      todo.rerun.forEach((id) => askedRerun.add(id));
      await remediate(api, todo, dryRun, headRef);
    },
    merge: async () => {
      if (dryRun) return null;
      const res = await api('PUT', `/pulls/${pr.number}/merge`, {
        sha: headSha, // = --match-head-commit: refuse if the head moved
        merge_method: 'merge',
        commit_title: `Merge pull request #${pr.number} from ${owner}/${headRef}`,
        commit_message: `${pr.title}\n\nAutomatic ${run.slot} IST release.`,
      });
      return res.sha;
    },
  });

  if (result.outcome === 'skip') {
    if (result.expired && !dryRun) summary(`Gave up waiting after ${looks} look(s); the slot is skipped.`);
    raiseAlert({ run, dryRun, alert: alertForSkip({ run, decision: result.decision, gate: result.gate, prNumber: pr?.number, headSha }) });
    if (result.decision.fail) process.exitCode = 1;
    return;
  }
  if (result.outcome === 'refused') {
    const { message } = result.error;
    summary(`Merge refused, slot skipped: ${message}`);
    raiseAlert({ run, dryRun, alert: { kind: 'merge-refused', title: `${run.slot === 'manual run' ? 'Next' : run.slot} release: merge refused`, body: `GitHub refused to merge Release PR #${pr.number}: ${message.slice(0, 140)}` } });
    return;
  }
  if (dryRun) { summary(`DRY RUN — would merge PR #${pr?.number ?? '(new)'} pinned to ${headSha}, carry main into develop, then check the deploy.`); return; }
  const { mergeSha } = result;
  summary(`✅ Merged PR #${pr.number} → main \`${mergeSha.slice(0, 7)}\``);
  if (headRef.startsWith(RELEASE_BRANCH_PREFIX)) await api('DELETE', `/git/refs/heads/${headRef}`).catch(() => {});
  setOutput('merged', 'true');
  setOutput('merge_sha', mergeSha);
  setOutput('pr_number', String(pr.number));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exitCode = 1; });
}

// Exposed for the workflow's post-merge "verify" step and for tests.
export { verifyDeployAndSite, makeApi, gatherGate };
