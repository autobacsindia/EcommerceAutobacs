// node --test .github/scripts/release-slot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SCHEDULE, SLOTS, OFFSETS, REQUIRED_WORKFLOWS, REQUIRED_CHECKS,
  resolveRun, runLabel, findLateSlots, evaluateGate, decideRelease, remediation, evaluateDeploy, evaluateSite, renderBody,
  snapshotBranch, isReleasePr, planSnapshot, currentReleasePr, alertForSkip, alertForCheck, alertLine, ALERT_MARK,
} from './release-slot.mjs';

const SHA = 'a'.repeat(40);
const t = (m) => `2026-12-11T10:${String(m).padStart(2, '0')}:00Z`;
const run = (path, extra = {}) => ({
  id: Math.floor(Math.random() * 1e6), path, event: 'workflow_dispatch', status: 'completed',
  conclusion: 'success', run_attempt: 1, created_at: t(1), pull_requests: [], ...extra,
});
const greenRuns = () => REQUIRED_WORKFLOWS.map((p) => run(p));
const greenChecks = () => REQUIRED_CHECKS.map((name) => ({ name, status: 'completed', conclusion: 'success', started_at: t(2) }));
const facts = (over = {}) => ({
  paused: null, pendingCount: 3, mainInHead: true, workflowChanges: [], prNumber: 7,
  prHeadSha: SHA, headSha: SHA, gate: evaluateGate({ runs: greenRuns(), checkRuns: greenChecks() }), ...over,
});

test('the workflow crons and SCHEDULE agree; four slots, each with prepare → check → release → backup', () => {
  const yml = readFileSync(fileURLToPath(new URL('../workflows/release-slots.yml', import.meta.url)), 'utf8');
  const crons = [...yml.matchAll(/- cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...crons].sort(), Object.keys(SCHEDULE).sort());
  const toIst = (cron) => { const [m, h] = cron.split(' ').map(Number); const mins = (h * 60 + m + 330) % 1440; return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`; };
  const ist = (mode, backup) => Object.entries(SCHEDULE).filter(([, v]) => v.mode === mode && !!v.backup === backup).map(([c]) => toIst(c)).sort();
  assert.deepEqual(ist('release', false), ['8:04', '14:04', '17:34', '22:04'].sort());
  assert.deepEqual(ist('release', true), ['8:27', '14:27', '17:57', '22:27'].sort());
  assert.deepEqual(ist('prepare', false), ['7:29', '13:29', '16:59', '21:29'].sort());
  assert.deepEqual(ist('check', false), ['7:46', '13:46', '17:16', '21:46'].sort());
  assert.equal(SLOTS.length, 4);
  assert.ok(OFFSETS.prepare < OFFSETS.check && OFFSETS.check < 0 && OFFSETS.release > 0 && OFFSETS.backup > OFFSETS.release);
});

test('the cut-off leaves room for the worst CI run measured (24 min) before the release run', () => {
  // 16 Dec 2026: backend full suite p90 12 min, worst 24 min (42 runs on develop).
  assert.ok(OFFSETS.release - OFFSETS.prepare >= 24 + 10, 'cut-off → release must cover worst CI + 10 min margin');
  // the check run comes after a typical CI finished and leaves a flaky re-run (~11 min) time to finish
  assert.ok(-OFFSETS.prepare - -OFFSETS.check >= 12, 'check after a typical CI run');
  assert.ok(OFFSETS.release - OFFSETS.check >= 11 + 5, 'flaky re-run fits before the release');
});

test('no run sits on a busy minute (:00 :15 :30 :45) — GitHub drops those', () => {
  for (const cron of Object.keys(SCHEDULE)) {
    assert.ok(![0, 15, 30, 45].includes(Number(cron.split(' ')[0])), cron);
  }
});

test('the workflow names each run so later runs can see which happened', () => {
  const yml = readFileSync(fileURLToPath(new URL('../workflows/release-slots.yml', import.meta.url)), 'utf8');
  assert.match(yml, /run-name: .*format\('Release slots · \{0\}', github\.event\.schedule\)/);
  assert.match(yml, /format\('Release slots · manual \{0\}', inputs\.mode\)/);
  assert.equal(runLabel({ event: 'schedule', schedule: '34 16 * * *' }), 'Release slots · 34 16 * * *');
  assert.equal(runLabel({ event: 'workflow_dispatch', inputMode: 'release' }), 'Release slots · manual release');
});

// Late-release alarms. 10:00 PM IST slot = 16:30 UTC.
const at = (hhmm, day = '2026-12-15') => Date.parse(`${day}T${hhmm}:00Z`);
const wr = (cron, hhmm, day, id = Math.floor(Math.random() * 1e6)) => ({ id, display_title: `Release slots · ${cron}`, created_at: `${day || '2026-12-15'}T${hhmm}:00Z` });
const man = (mode, hhmm) => ({ id: Math.floor(Math.random() * 1e6), display_title: `Release slots · manual ${mode}`, created_at: `2026-12-15T${hhmm}:00Z` });
const backup10 = resolveRun({ event: 'schedule', schedule: '57 16 * * *' });

test('late: backup finds the slot release never started → primary-missed (backup releases)', () => {
  const runs = [wr('59 15 * * *', '15:59'), wr('27 12 * * *', '12:27'), wr('4 12 * * *', '12:04')];
  const late = findLateSlots({ nowMs: at('16:58'), run: backup10, runs, selfId: 1 });
  assert.deepEqual(late.map((l) => [l.slot, l.kind]), [['10:00 PM', 'primary-missed']]);
});

test('late: backup is quiet when the slot release ran (even late) or a person released by hand', () => {
  const prev = [wr('4 12 * * *', '12:04')];
  assert.deepEqual(findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [...prev, wr('34 16 * * *', '16:40')], selfId: 1 }), []);
  assert.deepEqual(findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [...prev, man('release', '16:43')], selfId: 1 }), []);
});

test('late: a manual DRY RUN-style prepare/verify does not count as a release', () => {
  const late = findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [wr('4 12 * * *', '12:04'), man('verify', '16:40')], selfId: 1 });
  assert.deepEqual(late.map((l) => l.kind), ['primary-missed']);
});

test('late: next run finds a whole slot (release AND backup) never ran → slot-missed', () => {
  // Today's 10:00 PM slot: nothing at all. Checked by the 7:19 AM prepare next morning.
  const prep8 = resolveRun({ event: 'schedule', schedule: '59 1 * * *' });
  const late = findLateSlots({ nowMs: at('01:59', '2026-12-16'), run: prep8, runs: [wr('59 15 * * *', '15:59')], selfId: 1 });
  assert.deepEqual(late.map((l) => [l.slot, l.kind, new Date(l.at).toISOString()]), [['10:00 PM', 'slot-missed', '2026-12-15T16:30:00.000Z']]);
});

test('late: the backup run alone is enough for the slot to count as run', () => {
  const prep8 = resolveRun({ event: 'schedule', schedule: '59 1 * * *' });
  assert.deepEqual(findLateSlots({ nowMs: at('01:59', '2026-12-16'), run: prep8, runs: [wr('57 16 * * *', '16:57')], selfId: 1 }), []);
});

test('late: a run never counts itself', () => {
  const late = findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [wr('4 12 * * *', '12:04'), wr('57 16 * * *', '16:57', undefined, 42)], selfId: 42 });
  assert.deepEqual(late.map((l) => l.kind), ['primary-missed']);
});

test('resolveRun: schedules map to modes; unknown schedule throws; manual defaults to release', () => {
  assert.equal(resolveRun({ event: 'schedule', schedule: '4 12 * * *' }).slot, '5:30 PM');
  assert.equal(resolveRun({ event: 'schedule', schedule: '4 12 * * *' }).mode, 'release');
  assert.equal(resolveRun({ event: 'schedule', schedule: '4 12 * * *' }).backup, false);
  assert.equal(resolveRun({ event: 'schedule', schedule: '27 12 * * *' }).backup, true);
  assert.equal(resolveRun({ event: 'schedule', schedule: '27 12 * * *' }).mode, 'release');
  assert.throws(() => resolveRun({ event: 'schedule', schedule: '0 12 * * *' }), 'old busy-minute cron is gone');
  assert.equal(resolveRun({ event: 'workflow_dispatch' }).mode, 'release');
  assert.equal(resolveRun({ event: 'workflow_dispatch', inputMode: 'verify' }).mode, 'verify');
  assert.throws(() => resolveRun({ event: 'workflow_dispatch', inputMode: 'nuke' }));
});

test('gate: all four workflows green in full + all check names → green', () => {
  assert.equal(evaluateGate({ runs: greenRuns(), checkRuns: greenChecks() }).state, 'green');
});

test('gate: a plain push run does NOT count (it only tested the last delta)', () => {
  const runs = greenRuns().map((r) => ({ ...r, event: 'push' }));
  const g = evaluateGate({ runs, checkRuns: greenChecks() });
  assert.equal(g.state, 'missing');
  assert.deepEqual(remediation(g).dispatch, REQUIRED_WORKFLOWS);
});

test('gate: a pull_request run counts only when its base is main', () => {
  const toDevelop = greenRuns().map((r) => ({ ...r, event: 'pull_request', pull_requests: [{ base: { ref: 'develop' } }] }));
  assert.equal(evaluateGate({ runs: toDevelop, checkRuns: greenChecks() }).state, 'missing');
  const toMain = greenRuns().map((r) => ({ ...r, event: 'pull_request', pull_requests: [{ base: { ref: 'main' } }] }));
  assert.equal(evaluateGate({ runs: toMain, checkRuns: greenChecks() }).state, 'green');
});

test('gate: a newer run that never ran (waiting for approval) does not hide a green full run', () => {
  // The Release PR is opened by github-actions[bot]; GitHub parks its pull_request runs as
  // "action_required" (never started). They are newer than the dispatched full runs.
  const t = (s) => new Date(Date.parse('2026-12-14T12:12:00Z') + s * 1000).toISOString();
  const dispatched = greenRuns().map((r) => ({ ...r, created_at: t(0) }));
  const parked = greenRuns().map((r, i) => ({
    ...r, id: 900 + i, event: 'pull_request', pull_requests: [{ base: { ref: 'main' } }],
    status: 'completed', conclusion: 'action_required', created_at: t(30),
  }));
  assert.equal(evaluateGate({ runs: [...dispatched, ...parked], checkRuns: greenChecks() }).state, 'green');
  // ...but parked runs alone are not a pass
  assert.equal(evaluateGate({ runs: parked, checkRuns: greenChecks() }).state, 'missing');
});

test('gate: running → pending; failed → failed; failure beats pending', () => {
  const running = greenRuns(); running[1] = { ...running[1], status: 'in_progress', conclusion: null };
  assert.equal(evaluateGate({ runs: running, checkRuns: greenChecks() }).state, 'pending');
  const red = greenRuns(); red[0] = { ...red[0], conclusion: 'failure' };
  red[1] = { ...red[1], status: 'queued', conclusion: null };
  assert.equal(evaluateGate({ runs: red, checkRuns: greenChecks() }).state, 'failed');
});

test('gate: latest accepted run wins (a re-run that passed clears an older failure)', () => {
  const runs = greenRuns();
  runs.push(run(REQUIRED_WORKFLOWS[2], { conclusion: 'failure', created_at: t(0) }));
  assert.equal(evaluateGate({ runs, checkRuns: greenChecks() }).state, 'green');
});

test('gate: the flaky backend full suite is re-run once, never twice; other workflows never', () => {
  const runs = greenRuns();
  runs[2] = { ...runs[2], id: 42, conclusion: 'failure', run_attempt: 1 };
  assert.deepEqual(evaluateGate({ runs, checkRuns: greenChecks() }).rerun, [42]);
  runs[2] = { ...runs[2], run_attempt: 2 };
  assert.deepEqual(evaluateGate({ runs, checkRuns: greenChecks() }).rerun, []);
  const fe = greenRuns(); fe[1] = { ...fe[1], conclusion: 'failure' };
  assert.deepEqual(evaluateGate({ runs: fe, checkRuns: greenChecks() }).rerun, []);
});

test('gate: a required check name that never reported blocks (renamed job safety net)', () => {
  const checks = greenChecks().filter((c) => c.name !== 'Backend full suite');
  const g = evaluateGate({ runs: greenRuns(), checkRuns: checks });
  assert.notEqual(g.state, 'green');
  assert.deepEqual(remediation(g).dispatch, [], 'a check name is not a workflow to dispatch');
});

test('gate: a red check run whose latest attempt is red blocks even if workflows say success', () => {
  const checks = greenChecks();
  checks.push({ name: 'Lint', status: 'completed', conclusion: 'failure', started_at: t(9) });
  assert.equal(evaluateGate({ runs: greenRuns(), checkRuns: checks }).state, 'failed');
});

test('decideRelease: merges only when everything holds', () => {
  assert.equal(decideRelease(facts()).action, 'merge');
});

test('decideRelease: every skip reason', () => {
  assert.match(decideRelease(facts({ paused: 99 })).reason, /paused.*#99/);
  assert.match(decideRelease(facts({ pendingCount: 0 })).reason, /nothing new/);
  const notSynced = decideRelease(facts({ mainInHead: false }));
  assert.equal(notSynced.action, 'skip'); assert.equal(notSynced.fail, true);
  assert.match(decideRelease(facts({ workflowChanges: ['.github/workflows/ci.yml'] })).reason, /person must merge/);
  assert.equal(decideRelease(facts({ prNumber: undefined })).fail, true);
  assert.match(decideRelease(facts({ prHeadSha: 'b'.repeat(40) })).reason, /moved/);
  const red = greenRuns(); red[0].conclusion = 'failure';
  assert.match(decideRelease(facts({ gate: evaluateGate({ runs: red, checkRuns: greenChecks() }) })).reason, /failed: .github\/workflows\/ci.yml/);
  for (const f of [facts({ paused: 1 }), facts({ pendingCount: 0 }), facts({ prHeadSha: 'c' })]) assert.equal(decideRelease(f).action, 'skip');
});

test('decideRelease: pause wins over everything, even a fully green release', () => {
  assert.equal(decideRelease(facts({ paused: 5 })).action, 'skip');
});

const railwayStatus = (description, state = 'success') => [{ context: 'Autobacs India - EcommerceAutobacs', state, description }];
const vercelProd = { environment: 'Production', state: 'success' };
const railwayProd = (state) => ({ environment: 'Autobacs India / production', state });

test('deploy: Vercel Production + Railway production both success → success', () => {
  assert.equal(evaluateDeploy({ statuses: [], deployments: [vercelProd, railwayProd('success')] }).state, 'success');
});
test('deploy: frontend-only release — no Railway deployment, status "No deployment needed" → success', () => {
  const r = evaluateDeploy({ statuses: railwayStatus('No deployment needed - watched paths not modified'), deployments: [vercelProd] });
  assert.equal(r.state, 'success');
});
test('deploy: the test tier overwriting the status line does not hide a production result', () => {
  // status says the TEST deploy failed, production deployment record says success
  const r = evaluateDeploy({ statuses: railwayStatus('Failed - test', 'failure'), deployments: [vercelProd, railwayProd('success')] });
  assert.equal(r.state, 'success');
});
test('deploy: waiting states → pending', () => {
  assert.equal(evaluateDeploy({ statuses: railwayStatus('ok'), deployments: [] }).state, 'pending', 'no Vercel production yet');
  assert.equal(evaluateDeploy({ statuses: [], deployments: [vercelProd] }).state, 'pending', 'Railway silent');
  assert.equal(evaluateDeploy({ statuses: [], deployments: [vercelProd, railwayProd('in_progress')] }).state, 'pending');
  assert.equal(evaluateDeploy({ statuses: [], deployments: [{ ...vercelProd, state: 'queued' }, railwayProd('success')] }).state, 'pending');
});
test('deploy: any production failure → failure (beats pending)', () => {
  assert.equal(evaluateDeploy({ statuses: [], deployments: [vercelProd, railwayProd('failure')] }).state, 'failure');
  assert.equal(evaluateDeploy({ statuses: [], deployments: [{ ...vercelProd, state: 'error' }, railwayProd('in_progress')] }).state, 'failure');
  assert.equal(evaluateDeploy({ statuses: railwayStatus('Build failed', 'failure'), deployments: [vercelProd] }).state, 'failure');
});

test('site: 200 / 200 / 401 is the only pass', () => {
  assert.equal(evaluateSite({ apiHealth: 200, www: 200, badLogin: 401 }).ok, true);
  assert.equal(evaluateSite({ apiHealth: 503, www: 200, badLogin: 401 }).ok, false);
  assert.equal(evaluateSite({ apiHealth: 200, www: 0, badLogin: 401 }).ok, false);
  // a bad login that returns 200 (auth broken open) must fail, as must a 500
  assert.equal(evaluateSite({ apiHealth: 200, www: 200, badLogin: 200 }).ok, false);
  assert.equal(evaluateSite({ apiHealth: 200, www: 200, badLogin: 500 }).ok, false);
});

test('PR body lists the commits going live and the pinned head', () => {
  const body = renderBody({ commits: 'abc123 feat: x (Dev)\ndef456 fix: y (Dev)', sha: SHA, slot: '2:00 PM', files: 4 });
  assert.match(body, /abc123 feat: x/);
  assert.match(body, /def456 fix: y/);
  assert.ok(body.includes(SHA));
  assert.match(body, /2:00 PM IST slot/);
});

test('late: runs from before run-name existed count as releases (no false alarm on day one)', () => {
  const legacy = { id: 5, display_title: 'Release slots', event: 'schedule', created_at: '2026-12-15T16:35:00Z' };
  assert.deepEqual(findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [wr('4 12 * * *', '12:04'), legacy], selfId: 1 }), []);
  const pushRun = { ...legacy, event: 'push' };
  assert.equal(findLateSlots({ nowMs: at('16:58'), run: backup10, runs: [wr('4 12 * * *', '12:04'), pushRun], selfId: 1 })[0].kind, 'primary-missed');
});

test('the backend trigger fires at the same IST times as the workflow crons', () => {
  const src = readFileSync(fileURLToPath(new URL('../../Back-end/server/services/releaseSlots/trigger.js', import.meta.url)), 'utf8');
  const fromTrigger = [...src.matchAll(/mode: '(\w+)', ist: '(\d+:\d+)'/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  const toIst = (cron) => { const [m, h] = cron.split(' ').map(Number); const mins = (h * 60 + m + 330) % 1440; return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`; };
  const fromWorkflow = Object.entries(SCHEDULE).map(([c, v]) => `${v.mode} ${toIst(c)}`).sort();
  assert.deepEqual(fromTrigger, fromWorkflow);
});

// ── Cut-off snapshot ──────────────────────────────────────────────────────────
const pr = (number, ref, sha = SHA, base = 'main') => ({ number, head: { ref, sha }, base: { ref: base } });

test('snapshot branch is named for the IST moment of the cut-off', () => {
  assert.equal(snapshotBranch(Date.parse('2026-12-16T07:59:10Z')), 'release/20261216-1329');
  assert.equal(snapshotBranch(Date.parse('2026-12-16T18:40:00Z')), 'release/20261217-0010'); // IST rolls past midnight
});

test('only develop/release-branch PRs into main are Release PRs', () => {
  assert.ok(isReleasePr(pr(1, 'develop')));
  assert.ok(isReleasePr(pr(2, 'release/20261216-1329')));
  assert.ok(!isReleasePr(pr(3, 'hotfix/x')));
  assert.ok(!isReleasePr(pr(4, 'release/x', SHA, 'develop')));
  assert.equal(currentReleasePr([pr(3, 'hotfix/x'), pr(5, 'release/a'), pr(9, 'release/b')]).number, 9);
  assert.equal(currentReleasePr([pr(3, 'hotfix/x')]), null);
});

test('cut-off: no Release PR → snapshot develop', () => {
  assert.deepEqual(planSnapshot({ prs: [], developSha: SHA, workflowChanges: [] }), { action: 'snapshot', keep: null, close: [] });
});

test('cut-off: a snapshot already at develop head is kept (prepare twice = one PR)', () => {
  const p = planSnapshot({ prs: [pr(8, 'release/a', SHA)], developSha: SHA, workflowChanges: [] });
  assert.equal(p.action, 'keep'); assert.equal(p.keep.number, 8); assert.deepEqual(p.close, []);
});

test('cut-off: an older snapshot (skipped slot) is replaced by a new one and closed', () => {
  const old = pr(8, 'release/a', 'b'.repeat(40));
  const p = planSnapshot({ prs: [old, pr(3, 'hotfix/x')], developSha: SHA, workflowChanges: [] });
  assert.equal(p.action, 'snapshot'); assert.deepEqual(p.close.map((x) => x.number), [8]);
});

test('cut-off: workflow files change → a develop PR for a person, snapshots closed', () => {
  const wf = ['.github/workflows/ci.yml'];
  const p1 = planSnapshot({ prs: [pr(8, 'release/a')], developSha: SHA, workflowChanges: wf });
  assert.equal(p1.action, 'develop-pr'); assert.deepEqual(p1.close.map((x) => x.number), [8]);
  const p2 = planSnapshot({ prs: [pr(8, 'release/a'), pr(9, 'develop')], developSha: SHA, workflowChanges: wf });
  assert.equal(p2.action, 'keep'); assert.equal(p2.keep.number, 9);
});

test('cut-off: once workflow changes are released, the develop PR gives way to a snapshot', () => {
  const p = planSnapshot({ prs: [pr(9, 'develop', 'b'.repeat(40))], developSha: SHA, workflowChanges: [] });
  assert.equal(p.action, 'snapshot'); assert.deepEqual(p.close.map((x) => x.number), [9]);
});

// ── Alerts (phone, never email) ──────────────────────────────────────────────
const relRun = (slot = '10:00 PM', backup = false) => ({ mode: 'release', slot, backup });
const redGate = (paths, rerun = []) => ({ state: 'failed', failed: paths, pending: [], missing: [], rerun, notes: [] });
const FULL = '.github/workflows/ci-backend-full.yml';

test('alert: workflow-file release always pages (16 Dec 10 PM went out 41 min late, unseen)', () => {
  const a = alertForSkip({ run: relRun(), decision: decideRelease(facts({ workflowChanges: ['.github/workflows/ci.yml'] })), prNumber: 1233 });
  assert.equal(a.kind, 'needs-person'); assert.match(a.body, /#1233/); assert.match(a.title, /10:00 PM/);
});

test('alert: quiet skips — paused, nothing new, head moved', () => {
  for (const f of [facts({ paused: 1 }), facts({ pendingCount: 0 }), facts({ prHeadSha: 'c' })]) {
    assert.equal(alertForSkip({ run: relRun(), decision: decideRelease(f), gate: f.gate }), null);
  }
});

test('alert: primary release with checks still running or a flaky re-run underway → quiet (backup follows)', () => {
  const pending = { state: 'pending', failed: [], pending: [FULL], missing: [], rerun: [], notes: [] };
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: pending }), null);
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: redGate([FULL], [42]) }), null);
});

test('alert: a real failure, or anything at the backup run → page', () => {
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: redGate(['.github/workflows/ci.yml']) }).kind, 'not-green');
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: redGate([FULL]) }).kind, 'not-green', 'flaky shard already re-run once');
  const pending = { state: 'pending', failed: [], pending: [FULL], missing: [], rerun: [], notes: [] };
  assert.equal(alertForSkip({ run: relRun('10:00 PM', true), decision: { kind: 'not-green' }, gate: pending }).kind, 'not-green');
});

test('alert at the check run (slot −14): workflow files, no PR, real failure; flaky being re-run is quiet', () => {
  const run = { mode: 'check', slot: '2:00 PM' };
  const green = evaluateGate({ runs: greenRuns(), checkRuns: greenChecks() });
  assert.equal(alertForCheck({ run, gate: green, prNumber: 7, workflowChanges: [] }), null);
  assert.equal(alertForCheck({ run, gate: green, prNumber: 7, workflowChanges: ['.github/workflows/x.yml'] }).kind, 'needs-person');
  assert.equal(alertForCheck({ run, gate: green, prNumber: undefined, workflowChanges: [] }).kind, 'no-pr');
  assert.equal(alertForCheck({ run, gate: redGate([FULL], [42]), prNumber: 7, workflowChanges: [] }), null);
  assert.match(alertForCheck({ run, gate: redGate(['.github/workflows/ci-frontend.yml']), prNumber: 7, workflowChanges: [] }).body, /ci-frontend\.yml/);
});

test('alert line: one key per slot instance and problem, so check + release + backup = one notification', () => {
  const now = Date.parse('2026-12-16T16:16:00Z');
  const a = { kind: 'needs-person', title: 't', body: 'b' };
  const l1 = alertLine({ nowMs: now, run: { slot: '10:00 PM' }, alert: a });
  const l2 = alertLine({ nowMs: now + 11 * 60_000, run: { slot: '10:00 PM', backup: true }, alert: a });
  assert.ok(l1.startsWith(`${ALERT_MARK} {`));
  const key = (l) => JSON.parse(l.slice(ALERT_MARK.length + 1)).key;
  assert.equal(key(l1), 'release:2026-12-16:10:00 PM:needs-person');
  assert.equal(key(l1), key(l2));
  assert.equal(key(alertLine({ nowMs: now, run: { slot: 'x' }, alert: { ...a, key: 'release-broken:abc' } })), 'release-broken:abc');
});

test('PR body says a snapshot is frozen, and a workflow release needs a person', () => {
  assert.match(renderBody({ commits: 'a', sha: SHA, slot: '2:00 PM', files: 1 }), /snapshot of `develop` taken at the cut-off/);
  assert.match(renderBody({ commits: 'a', sha: SHA, slot: '2:00 PM', files: 1, frozen: false }), /a person merges it/);
});
