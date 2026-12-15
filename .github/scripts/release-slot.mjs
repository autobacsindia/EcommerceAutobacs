// Release slots — the logic behind .github/workflows/release-slots.yml.
//
// Four times a day (8:00 AM, 2:00 PM, 5:30 PM, 10:00 PM IST) whatever is on
// `develop` and not yet on `main` goes live as ONE develop→main release. About
// 41 minutes before each slot a "prepare" run opens/refreshes the Release PR and
// starts the full CI on it, so the checks are green by slot time. The release
// run fires 4 min after the slot and a backup release run 27 min after it (see
// OFFSETS — GitHub drops scheduled runs at busy minutes).
//
// Modes
//   prepare  open/refresh the Release PR; start the full CI on its head
//   release  if everything is green → merge (pinned to the checked commit),
//            carry main back into develop, wait for the deploy, check the site
//   verify   only the post-deploy checks, against the current main head
//
// Safety rules (all enforced below, all covered by release-slot.test.mjs):
//   • skip when: paused by an open `release-paused` issue · nothing new ·
//     main not contained in develop · develop moved during the run · any
//     required CI not green on the exact head commit · workflow files changed
//     (GITHUB_TOKEN may not merge those — a person merges that release)
//   • the merge is pinned with `sha` (= gh's --match-head-commit)
//   • a failed post-release check opens a `release-paused` issue (assigned to
//     the repo owner) and fails the run. Nothing is ever reverted automatically.
//   • DRY_RUN=1 performs no writes at all: no PR, no dispatch, no merge, no issue.
//
// No dependencies: Node 20 built-ins only (fetch, node:test).

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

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
export const OFFSETS = { prepare: -41, release: 4, backup: 27 };

/** How long after the slot a release still counts as "the slot ran". */
export const LATE_WINDOW_MIN = 90;

const cronOf = (utcMin) => { const m = ((utcMin % 1440) + 1440) % 1440; return `${m % 60} ${Math.floor(m / 60)} * * *`; };

/** UTC cron (as written in the workflow) → what that run does. */
export const SCHEDULE = Object.fromEntries(SLOTS.flatMap(({ slot, utcMin }) => [
  [cronOf(utcMin + OFFSETS.prepare), { mode: 'prepare', slot }],
  [cronOf(utcMin + OFFSETS.release), { mode: 'release', slot }],
  [cronOf(utcMin + OFFSETS.backup), { mode: 'release', slot, backup: true }],
]));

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
  return SCHEDULE[cron]?.mode === 'release';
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

export const LATE_LABEL = 'release-late';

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
  if (!['prepare', 'release', 'verify'].includes(mode)) throw new Error(`Unknown mode "${mode}"`);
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
 * @returns {{state:'green'|'pending'|'failed'|'missing', missing:string[],
 *            pending:string[], failed:string[], rerun:number[], notes:string[]}}
 */
export function evaluateGate({ runs, checkRuns }) {
  const out = { missing: [], pending: [], failed: [], rerun: [], notes: [] };
  for (const path of REQUIRED_WORKFLOWS) {
    const latest = runs
      .filter((r) => r.path === path && isAcceptedFullRun(r))
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    if (!latest) { out.missing.push(path); continue; }
    if (latest.status !== 'completed') { out.pending.push(path); continue; }
    if (latest.conclusion === 'success') continue;
    out.failed.push(path);
    if (AUTO_RERUN_WORKFLOWS.includes(path) && (latest.run_attempt || 1) < 2) out.rerun.push(latest.id);
  }
  // Sanity net on the check names — only meaningful once the workflows finished.
  if (!out.missing.length && !out.pending.length && !out.failed.length) {
    for (const name of REQUIRED_CHECKS) {
      const ofName = checkRuns.filter((c) => c.name === name);
      if (!ofName.length) { out.notes.push(`check "${name}" never reported`); out.missing.push(`check:${name}`); continue; }
      const anyRunning = ofName.some((c) => c.status !== 'completed');
      const anyRed = ofName.some((c) => c.status === 'completed' && !['success', 'skipped', 'neutral'].includes(c.conclusion));
      const latestPer = latestByStart(ofName);
      if (anyRunning) out.pending.push(`check:${name}`);
      else if (latestPer.conclusion !== 'success' && anyRed) out.failed.push(`check:${name}`);
    }
  }
  const state = out.failed.length ? 'failed' : out.pending.length ? 'pending' : out.missing.length ? 'missing' : 'green';
  return { state, ...out };
}

function latestByStart(list) {
  return [...list].sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))[0];
}

/**
 * The release decision. Inputs are plain facts gathered by main().
 * @returns {{action:'skip'|'merge', reason:string, fail?:boolean}}
 */
export function decideRelease(f) {
  if (f.paused) return { action: 'skip', reason: `paused — issue #${f.paused} is open with label "${PAUSE_LABEL}". Close it once the site is fine.` };
  if (!f.pendingCount) return { action: 'skip', reason: 'nothing new on develop' };
  if (!f.mainInDevelop) return { action: 'skip', fail: true, reason: 'main has commits develop lacks (a hotfix was not carried back) — fix develop first' };
  if (f.workflowChanges.length) return { action: 'skip', reason: `this release changes workflow files (${f.workflowChanges.join(', ')}); GitHub does not let the automatic token merge those — a person must merge this Release PR` };
  if (!f.prNumber) return { action: 'skip', fail: true, reason: 'no Release PR could be opened' };
  if (f.prHeadSha !== f.developSha) return { action: 'skip', reason: 'develop moved while checking — next slot' };
  if (f.gate.state !== 'green') {
    const what = [...f.gate.failed.map((x) => `failed: ${x}`), ...f.gate.pending.map((x) => `still running: ${x}`), ...f.gate.missing.map((x) => `not run yet: ${x}`)];
    return { action: 'skip', reason: `checks not green on ${f.developSha.slice(0, 7)} (${what.join('; ')})` };
  }
  return { action: 'merge', reason: `all checks green on ${f.developSha.slice(0, 7)}` };
}

/** What prepare/release should do to get the checks moving (never in dry run). */
export function remediation(gate) {
  return {
    dispatch: gate.missing.filter((m) => !m.startsWith('check:')),
    rerun: gate.rerun,
  };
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

export function renderBody({ commits, sha, slot, files }) {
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
    '- At the slot time the **Release slots** workflow merges this PR **only if** every check is green on the commit above.',
    '- Not green, or nothing new → the slot is skipped and everything waits for the next one (8:00 AM · 2:00 PM · 5:30 PM · 10:00 PM IST).',
    '- After merging it waits for Railway + Vercel, then checks the API health, the home page and that a wrong password is refused. If anything fails it opens a `release-paused` issue and no more automatic releases happen until that issue is closed.',
    '- Changes merged into `develop` after this was opened ride along; the list is refreshed at each run.',
    '- You can still merge it by hand any time (use **Create a merge commit**). Urgent fix → hotfix PR straight to `main`.',
    '',
    '_Kept up to date by the release-slots workflow._',
  ].join('\n');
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

async function openPause(api, { dryRun, title, body, owner }) {
  if (dryRun) { summary(`DRY RUN — would open issue: ${title}`); return; }
  try { await api('POST', '/labels', { name: PAUSE_LABEL, color: 'B60205', description: 'Automatic releases are paused until this is closed' }); } catch (e) { if (e.status !== 422) throw e; }
  const issue = await api('POST', '/issues', { title, body, labels: [PAUSE_LABEL] });
  try { await api('POST', `/issues/${issue.number}/assignees`, { assignees: [owner] }); } catch { /* best effort */ }
  summary(`🚨 Opened issue #${issue.number} — automatic releases paused.`);
}

async function raiseLateAlarms(api, { run, owner, dryRun, selfId }) {
  try {
    const since = new Date(Date.now() - 26 * 3_600_000).toISOString();
    const runs = (await api('GET', `/actions/workflows/release-slots.yml/runs?created=%3E%3D${since}&per_page=100`)).workflow_runs;
    const late = findLateSlots({ nowMs: Date.now(), run, runs, selfId });
    if (!late.length) return;
    const open = await api('GET', `/issues?labels=${LATE_LABEL}&state=all&per_page=30`);
    for (const l of late) {
      const day = new Date(l.at + 330 * 60_000).toISOString().slice(0, 10); // IST date
      const title = l.kind === 'primary-missed'
        ? `⏰ GitHub did not start the ${l.slot} release on ${day} — the backup run took over`
        : `⏰ The ${l.slot} release on ${day} never ran — nothing went live at that slot`;
      if (open.some((i) => i.title === title)) continue;
      const body = l.kind === 'primary-missed'
        ? `@${owner} GitHub skipped (or is very late with) the scheduled ${l.slot} IST release run. The backup run ${run.slot === l.slot ? 'that opened this issue is releasing instead' : 'ran'}, about 27 minutes after the slot. Nothing to do — this is a note, not a pause.\n\nClose this issue whenever you like.`
        : `@${owner} neither the ${l.slot} IST release run nor its backup started on ${day} (GitHub's scheduler dropped both). Whatever was waiting on \`develop\` goes out at the next slot.\n\nTo release now instead: GitHub → Actions → Release slots → Run workflow → mode **release**, untick **Dry run**.\n\nThis does **not** pause releases. Close it once seen.`;
      if (dryRun) { summary(`DRY RUN — would open issue: ${title}`); continue; }
      try { await api('POST', '/labels', { name: LATE_LABEL, color: 'FBCA04', description: 'A release slot ran late or not at all (does not pause releases)' }); } catch (e) { if (e.status !== 422) throw e; }
      const issue = await api('POST', '/issues', { title, body, labels: [LATE_LABEL] });
      try { await api('POST', `/issues/${issue.number}/assignees`, { assignees: [owner] }); } catch { /* best effort */ }
      summary(`⏰ Opened issue #${issue.number}: ${title}`);
    }
  } catch (e) {
    // The alarm must never block a release.
    summary(`(late-release check skipped: ${e.message})`);
  }
}

async function gatherGate(api, sha) {
  const runs = (await api('GET', `/actions/runs?head_sha=${sha}&per_page=100`)).workflow_runs;
  const checkRuns = [];
  for (let page = 1; page <= 5; page += 1) {
    const r = await api('GET', `/commits/${sha}/check-runs?per_page=100&page=${page}`);
    checkRuns.push(...r.check_runs);
    if (r.check_runs.length < 100) break;
  }
  return evaluateGate({ runs, checkRuns });
}

async function remediate(api, gate, dryRun) {
  const { dispatch, rerun } = remediation(gate);
  for (const path of dispatch) {
    const file = path.split('/').pop();
    if (dryRun) summary(`DRY RUN — would start ${file} on develop`);
    else { await api('POST', `/actions/workflows/${file}/dispatches`, { ref: 'develop' }); summary(`Started ${file} on develop`); }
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
  const run = env.FORCE_MODE
    ? { ...resolveRun({ event: env.EVENT_NAME, schedule: env.SCHEDULE, inputMode: env.INPUT_MODE }), mode: env.FORCE_MODE }
    : resolveRun({ event: env.EVENT_NAME, schedule: env.SCHEDULE, inputMode: env.INPUT_MODE });
  summary(`## Release slots — ${run.mode} · ${run.slot}${dryRun ? ' · DRY RUN (no changes made)' : ''}`);
  setOutput('merged', 'false');

  if (run.mode === 'verify') {
    const sha = env.MERGE_SHA || git('rev-parse', 'origin/main');
    summary(`Checking the live deploy of main \`${sha.slice(0, 7)}\``);
    const ok = await verifyDeployAndSite(api, { sha, owner, dryRun, prNumber: env.PR_NUMBER });
    if (!ok) process.exitCode = 1;
    return;
  }

  await raiseLateAlarms(api, { run, owner, dryRun, selfId: Number(env.GITHUB_RUN_ID) || 0 });

  // Facts
  const paused = (await api('GET', `/issues?labels=${PAUSE_LABEL}&state=open&per_page=1`))[0]?.number || null;
  const developSha = git('rev-parse', 'origin/develop');
  const commits = git('log', '--no-merges', '--format=%h %s (%an)', 'origin/main..origin/develop');
  const pendingCount = commits ? commits.split('\n').length : 0;
  const mainInDevelop = (() => { try { git('merge-base', '--is-ancestor', 'origin/main', 'origin/develop'); return true; } catch { return false; } })();
  const changed = git('diff', '--name-only', 'origin/main', 'origin/develop').split('\n').filter(Boolean);
  const workflowChanges = changed.filter((f) => f.startsWith('.github/workflows/'));
  summary(`develop \`${developSha.slice(0, 7)}\` · ${pendingCount} new commit(s) · ${changed.length} file(s)${paused ? ` · ⏸ paused by #${paused}` : ''}`);
  if (commits) summary(`\n\`\`\`\n${commits}\n\`\`\`\n`);

  // Open / refresh the standing Release PR (prepare and release both do this).
  let pr = (await api('GET', `/pulls?state=open&base=main&head=${owner}:develop&per_page=1`))[0] || null;
  if (pendingCount && !paused) {
    const title = `Release — ${run.slot === 'manual run' ? 'next slot' : `${run.slot} IST`} (${pendingCount} change(s))`;
    const body = renderBody({ commits, sha: developSha, slot: run.slot === 'manual run' ? 'next' : run.slot, files: changed.length });
    if (dryRun) summary(`DRY RUN — would ${pr ? `refresh PR #${pr.number}` : 'open a Release PR develop → main'} titled "${title}"`);
    else if (pr) { await api('PATCH', `/pulls/${pr.number}`, { title, body }); summary(`Refreshed Release PR #${pr.number}`); }
    else {
      try {
        pr = await api('POST', '/pulls', { base: 'main', head: 'develop', title, body });
        summary(`Opened Release PR #${pr.number}`);
      } catch (e) {
        summary(`❌ Could not open the Release PR: ${e.message}`);
        if (e.status === 403) summary('→ Owner: Settings → Actions → General → Workflow permissions → tick "Allow GitHub Actions to create and approve pull requests" → Save.');
      }
    }
  }
  const prHeadSha = pr ? pr.head.sha : null;

  const gate = pendingCount ? await gatherGate(api, developSha) : { state: 'missing', missing: [], pending: [], failed: [], rerun: [], notes: [] };
  if (pendingCount) summary(`Checks on \`${developSha.slice(0, 7)}\`: **${gate.state}**${[...gate.failed, ...gate.pending, ...gate.missing].length ? ` — ${[...gate.failed.map((x) => `failed ${x}`), ...gate.pending.map((x) => `running ${x}`), ...gate.missing.map((x) => `missing ${x}`)].join(', ')}` : ''}`);

  if (run.mode === 'prepare') {
    if (pendingCount && !paused && !workflowChanges.length) await remediate(api, gate, dryRun);
    if (workflowChanges.length) summary(`⚠ Workflow files change in this release (${workflowChanges.join(', ')}) — the slot will leave it for a person to merge.`);
    return;
  }

  // release
  const decision = decideRelease({
    paused, pendingCount, mainInDevelop, workflowChanges,
    prNumber: dryRun && !pr ? 'dry-run' : pr?.number,
    prHeadSha: dryRun && !pr ? developSha : prHeadSha,
    developSha, gate,
  });
  summary(`**Decision: ${decision.action.toUpperCase()}** — ${decision.reason}`);
  if (decision.action === 'skip') {
    // Get the checks moving so the NEXT slot can go.
    if (pendingCount && !paused && !workflowChanges.length && gate.state !== 'green') await remediate(api, gate, dryRun);
    if (decision.fail) process.exitCode = 1;
    return;
  }

  if (dryRun) { summary(`DRY RUN — would merge PR #${pr?.number ?? '(new)'} pinned to ${developSha}, carry main into develop, then check the deploy.`); return; }

  let mergeSha;
  try {
    const res = await api('PUT', `/pulls/${pr.number}/merge`, {
      sha: developSha, // = --match-head-commit: refuse if the head moved
      merge_method: 'merge',
      commit_title: `Merge pull request #${pr.number} from ${owner}/develop`,
      commit_message: `${pr.title}\n\nAutomatic ${run.slot} IST release.`,
    });
    mergeSha = res.sha;
  } catch (e) {
    summary(`Merge refused, slot skipped: ${e.message}`);
    return;
  }
  summary(`✅ Merged PR #${pr.number} → main \`${mergeSha.slice(0, 7)}\``);
  setOutput('merged', 'true');
  setOutput('merge_sha', mergeSha);
  setOutput('pr_number', String(pr.number));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exitCode = 1; });
}

// Exposed for the workflow's post-merge "verify" step and for tests.
export { verifyDeployAndSite, makeApi };
