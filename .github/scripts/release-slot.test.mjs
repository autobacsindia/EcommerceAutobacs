// node --test .github/scripts/release-slot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SCHEDULE, SLOTS, OFFSETS, REQUIRED_WORKFLOWS, REQUIRED_CHECKS,
  resolveRun, runLabel, findLateSlots, evaluateGate as rawGate, decideRelease, remediation, evaluateDeploy, evaluateSite, renderBody,
  snapshotBranch, isReleasePr, planSnapshot, currentReleasePr, alertForSkip, alertForCheck, alertLine, ALERT_MARK,
  BRANCH_REQUIRED_CHECKS, WAIT_UNTIL_MIN, staleMinutes, normalizeContext, requiredNeverStarted, canWait, isChecksRefusal,
  runReleaseWindow, releasedThisSlot, releaseDeadline, withSlotFromClock, planAutoPush, startCountedChecks, notCountedAlert, AUTO_CI_PREFIX,
} from './release-slot.mjs';

const SHA = 'a'.repeat(40);
const t = (m) => `2026-12-11T10:${String(m).padStart(2, '0')}:00Z`;
const run = (path, extra = {}) => ({
  id: Math.floor(Math.random() * 1e6), path, event: 'workflow_dispatch', status: 'completed',
  conclusion: 'success', run_attempt: 1, created_at: t(1), pull_requests: [], ...extra,
});
const greenRuns = () => REQUIRED_WORKFLOWS.map((p) => run(p));
const greenChecks = () => REQUIRED_CHECKS.map((name) => ({ name, status: 'completed', conclusion: 'success', started_at: t(2) }));
const greenContexts = () => BRANCH_REQUIRED_CHECKS.map((name) => ({ name, state: 'success', startedAt: t(2) }));
const required = (contexts = greenContexts()) => ({ names: BRANCH_REQUIRED_CHECKS, contexts });
/** Gate with branch protection satisfied, unless the test says otherwise. */
const evaluateGate = (x) => rawGate({ required: required(), ...x });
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

test('stale: a timer GitHub starts after its slot is over does nothing (30 Dec 2026, released at 1:22 AM)', () => {
  const stale = (schedule, hhmm, day) => staleMinutes({ schedule, nowMs: at(hhmm, day) });
  // The four 5:30 PM timers, at the times GitHub really started them.
  assert.equal(stale('29 11 * * *', '18:57', '2026-12-29'), 448); // cut-off
  assert.ok(stale('46 11 * * *', '19:07', '2026-12-29'));
  assert.ok(stale('4 12 * * *', '19:52', '2026-12-29'));
  assert.ok(stale('27 12 * * *', '20:15', '2026-12-29'));
  // The 2:00 PM cut-off that started during the 10:00 PM slot.
  assert.ok(stale('59 7 * * *', '16:04', '2026-12-29'));
  // Past midnight UTC, and almost a full day late: just before the same slot next day.
  assert.ok(stale('57 16 * * *', '00:30', '2026-12-30'));
  assert.ok(stale('34 16 * * *', '16:20', '2026-12-30'));
});

test('stale: every timer on time, or late but inside its slot, still runs', () => {
  for (const [schedule, { utcMin, offset }] of Object.entries(SCHEDULE)) {
    const slot = Date.parse('2026-12-29T00:00:00Z') + utcMin * MIN;
    for (const nowMs of [slot + offset * MIN, slot + (offset + 5) * MIN, slot + (WAIT_UNTIL_MIN + 5) * MIN]) assert.equal(staleMinutes({ schedule, nowMs }), 0, schedule);
    assert.ok(staleMinutes({ schedule, nowMs: slot + (WAIT_UNTIL_MIN + 6) * MIN }), schedule);
  }
});

test('stale: runs by the backend or a person are never stale', () => {
  assert.equal(staleMinutes({ schedule: '', nowMs: at('19:52') }), 0);
  assert.equal(staleMinutes({ schedule: undefined, nowMs: at('19:52') }), 0);
});

test('stale: a timer from an earlier slot does not hide a slot that never ran', () => {
  const prep8 = resolveRun({ event: 'schedule', schedule: '59 1 * * *' });
  const late2pm = wr('57 8 * * *', '16:49');
  assert.deepEqual(findLateSlots({ nowMs: at('01:59', '2026-12-16'), run: prep8, runs: [late2pm], selfId: 1 }).map((l) => [l.slot, l.kind]), [['10:00 PM', 'slot-missed']]);
});

test('stale: the check sits before anything that changes the repo, and after the post-merge check', () => {
  const src = readFileSync(fileURLToPath(new URL('./release-slot.mjs', import.meta.url)), 'utf8');
  const body = src.slice(src.indexOf('export async function main('));
  const guard = body.indexOf('staleMinutes(');
  assert.ok(guard > body.indexOf('verifyDeployAndSite(') && guard < body.indexOf("api('PATCH'") && guard < body.indexOf('runReleaseWindow('));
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

test('alert: a release run that gave up waiting always pages, primary or backup', () => {
  const pending = { state: 'pending', failed: [], pending: [FULL], missing: [], rerun: [], notes: [] };
  assert.match(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: pending }).body, /did not finish in time/);
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: redGate([FULL], [42]) }).kind, 'not-green');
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

// ── Branch protection's required checks (21 Dec 2026: "green", then GitHub refused) ──
const gateWith = (contexts) => rawGate({ runs: greenRuns(), checkRuns: greenChecks(), required: required(contexts) });
const without = (name) => greenContexts().filter((c) => c.name !== name);

test('required: missing, queued or running on the PR → not green', () => {
  const missing = gateWith(without('Build'));
  assert.equal(missing.state, 'missing'); assert.deepEqual(missing.missing, ['required:Build']);
  for (const startedAt of [t(5), null]) { // running · queued (no start time yet), beside an older green one
    const g = gateWith([...greenContexts(), { name: 'Build', state: 'pending', startedAt }]);
    assert.equal(g.state, 'pending'); assert.deepEqual(g.pending, ['required:Build']);
  }
  assert.deepEqual(remediation(missing).dispatch, [], 'a required check is not a workflow to start');
});

test('required: red → failed; a newer green clears an older red', () => {
  assert.equal(gateWith([...without('Build'), { name: 'Build', state: 'failed', startedAt: t(3) }]).state, 'failed');
  assert.equal(gateWith([...greenContexts(), { name: 'Build', state: 'failed', startedAt: t(1) }]).state, 'green');
});

test('required: all pass while checks outside the gate are pending or red → green', () => {
  const g = gateWith([...greenContexts(), { name: 'Vercel', state: 'pending', startedAt: t(9) }, { name: 'Preview', state: 'failed', startedAt: t(9) }]);
  assert.equal(g.state, 'green');
});

test('required: our own Backend full suite still blocks although branch protection does not list it', () => {
  const runs = greenRuns(); runs[2] = { ...runs[2], status: 'in_progress', conclusion: null };
  assert.equal(evaluateGate({ runs, checkRuns: greenChecks() }).state, 'pending');
});

test('required: unknown list or no data fails closed', () => {
  for (const req of [undefined, { names: [], contexts: [] }]) {
    const g = rawGate({ runs: greenRuns(), checkRuns: greenChecks(), required: req });
    assert.equal(g.state, 'missing'); assert.equal(g.missing.length, BRANCH_REQUIRED_CHECKS.length);
  }
});

test('8 AM 21 Dec replay: full dispatched CI green but GitHub counts none of it → not green, and stuck', () => {
  const g = gateWith([{ name: 'Vercel', state: 'success', startedAt: t(1) }]);
  assert.equal(g.state, 'missing'); assert.ok(requiredNeverStarted(g));
  assert.equal(decideRelease(facts({ gate: g })).action, 'skip');
  assert.ok(!requiredNeverStarted(gateWith(without('Build'))), 'Build alone missing = lint/tests still running');
  assert.ok(!requiredNeverStarted(gateWith(greenContexts())));
  assert.equal(alertForCheck({ run: { mode: 'check', slot: '8:00 AM' }, gate: g, prNumber: 1368, workflowChanges: [] }), null, 'the start-checks job repairs or alerts');
  const a = notCountedAlert({ slot: '8:00 AM', headSha: SHA, prNumber: 1368 });
  assert.equal(a.kind, 'not-counted');
  assert.match(a.body, new RegExp(`git push origin ${SHA.slice(0, 12)}:refs/heads/ci/`));
  assert.ok(a.body.length <= 300 && a.title.length <= 120, 'the phone notification cuts longer text');
  assert.equal(alertForSkip({ run: relRun(), decision: { kind: 'not-green' }, gate: g, prNumber: 1368, headSha: SHA }).kind, 'not-counted');
});

test('10 PM 20 Dec replay: Build running for another branch on the same commit is not ours', () => {
  const runs = greenRuns().map((r, i) => ({ ...r, check_suite_id: i + 1 }));
  const ours = greenChecks().map((c) => ({ ...c, check_suite: { id: 1 } }));
  const other = { name: 'Lint', status: 'in_progress', conclusion: null, started_at: t(9), check_suite: { id: 99 } };
  assert.equal(evaluateGate({ runs, checkRuns: [...ours, other] }).state, 'green');
  assert.equal(evaluateGate({ runs, checkRuns: [...ours, { ...other, check_suite: { id: 1 } }] }).state, 'pending');
});

test('normalizeContext: only a completed success counts', () => {
  const cr = (status, conclusion) => normalizeContext({ __typename: 'CheckRun', name: 'Build', status, conclusion }).state;
  assert.equal(cr('COMPLETED', 'SUCCESS'), 'success');
  for (const c of ['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'SKIPPED']) assert.equal(cr('COMPLETED', c), 'failed', c);
  for (const st of ['QUEUED', 'IN_PROGRESS', 'WAITING']) assert.equal(cr(st, null), 'pending', st);
  const sc = (state) => normalizeContext({ __typename: 'StatusContext', context: 'x', state }).state;
  assert.deepEqual(['SUCCESS', 'PENDING', 'EXPECTED', 'ERROR', 'FAILURE'].map(sc), ['success', 'pending', 'pending', 'failed', 'failed']);
});

// ── Waiting for checks inside the slot window ────────────────────────────────
const MIN = 60_000;
const pendingGate = () => gateWith([...without('Build'), { name: 'Build', state: 'pending', startedAt: t(3) }]);
const failedGate = () => gateWith([...without('Build'), { name: 'Build', state: 'failed', startedAt: t(3) }]);
/** Run the window on a fake clock; `looks` = what each look sees (the last one repeats; an Error is thrown). */
async function windowRun(looks, { minutes = 36, merge = async () => 'm'.repeat(40) } = {}) {
  let clock = 0; let i = 0; const seen = { merges: 0, helps: 0, looks: 0 };
  const result = await runReleaseWindow({
    deadlineMs: minutes * MIN, now: () => clock, wait: async (ms) => { clock += ms; }, log: () => {},
    observe: async () => { const l = looks[Math.min(i, looks.length - 1)]; i += 1; seen.looks += 1; if (l instanceof Error) throw l; return l; },
    help: async () => { seen.helps += 1; },
    merge: async () => { seen.merges += 1; return merge(seen.merges); },
  });
  return { result, seen, minutes: clock / MIN };
}

test('window: green at the first look merges at once', async () => {
  const { result, minutes } = await windowRun([facts()]);
  assert.equal(result.outcome, 'merged'); assert.equal(minutes, 0);
});

test('window: still running → waits, then merges once green', async () => {
  const wait = facts({ gate: pendingGate() });
  const { result, seen, minutes } = await windowRun([wait, wait, wait, facts()]);
  assert.equal(result.outcome, 'merged'); assert.equal(minutes, 3); assert.equal(seen.merges, 1);
});

test('window: never green → expires inside the deadline, never merges, and alerts', async () => {
  const { result, seen, minutes } = await windowRun([facts({ gate: pendingGate() })]);
  assert.equal(result.outcome, 'skip'); assert.equal(result.expired, true);
  assert.equal(seen.merges, 0); assert.ok(minutes <= 36 && minutes >= 35);
  const a = alertForSkip({ run: relRun(), decision: result.decision, gate: result.gate, prNumber: 7, headSha: SHA });
  assert.equal(a.kind, 'not-green'); assert.match(a.body, /did not finish in time/);
});

test('window: red stops at once and never merges, also when it turns red while waiting', async () => {
  for (const looks of [[facts({ gate: failedGate() }), facts()], [facts({ gate: pendingGate() }), facts({ gate: failedGate() }), facts()]]) {
    const { result, seen } = await windowRun(looks);
    assert.equal(result.outcome, 'skip'); assert.equal(result.expired, false); assert.equal(seen.merges, 0);
    assert.equal(alertForSkip({ run: relRun(), decision: result.decision, gate: result.gate }).kind, 'not-green');
  }
});

test('window: head moved, pause, hotfix in main or a merge by hand while waiting → stops, no merge', async () => {
  const changes = { moved: { prHeadSha: 'b'.repeat(40) }, paused: { paused: 9 }, 'main-missing': { mainInHead: false }, nothing: { pendingCount: 0, prHeadSha: null } };
  for (const [kind, change] of Object.entries(changes)) {
    const { result, seen } = await windowRun([facts({ gate: pendingGate() }), facts(change), facts()]);
    assert.equal(result.decision.kind, kind); assert.equal(seen.merges, 0);
  }
});

test('window: the flaky suite is waited for while its one re-run is under way, not after it failed twice', () => {
  const skip = { kind: 'not-green' };
  assert.equal(canWait(skip, redGate([FULL], [42])), true);
  assert.equal(canWait(skip, redGate([FULL])), false);
  assert.equal(canWait(skip, redGate([FULL, 'required:Build'], [42])), false);
});

test('window: GitHub refusing over required checks is retried; any other refusal is final', async () => {
  const refusal = (status, message) => Object.assign(new Error(message), { status });
  const checks = refusal(405, 'PUT /pulls/1368/merge → 405: 5 of 5 required status checks are expected.');
  assert.ok(isChecksRefusal(checks));
  const ok = await windowRun([facts()], { merge: async (n) => { if (n === 1) throw checks; return 'sha'; } });
  assert.equal(ok.result.outcome, 'merged'); assert.equal(ok.seen.merges, 2);
  const never = await windowRun([facts()], { merge: async () => { throw checks; } });
  assert.equal(never.result.outcome, 'refused'); assert.equal(never.result.error, checks);
  const conflict = await windowRun([facts()], { merge: async () => { throw refusal(409, 'Head branch was modified'); } });
  assert.equal(conflict.result.outcome, 'refused'); assert.equal(conflict.seen.merges, 1);
});

test('window: a GitHub hiccup while waiting costs one look, never a merge on old facts', async () => {
  const { result, seen } = await windowRun([facts({ gate: pendingGate() }), new Error('502'), facts()]);
  assert.equal(result.outcome, 'merged'); assert.equal(seen.looks, 3);
  const down = await windowRun([facts({ gate: pendingGate() }), new Error('502')]);
  assert.equal(down.result.expired, true); assert.equal(down.seen.merges, 0);
  await assert.rejects(windowRun([new Error('502')]));
});

test('deadline: slot +40; a cron hours late looks once; by hand 30 min; dry run never waits', () => {
  const byHand = resolveRun({ event: 'workflow_dispatch', inputMode: 'release' });
  const cron = resolveRun({ event: 'schedule', schedule: '34 16 * * *' });
  const slot = at('16:30');
  for (const run of [byHand, cron, backup10]) assert.equal(releaseDeadline({ run, nowMs: at('16:57') }), slot + WAIT_UNTIL_MIN * MIN);
  assert.equal(releaseDeadline({ run: cron, nowMs: at('20:15') }), at('20:15'));
  assert.equal(releaseDeadline({ run: byHand, nowMs: at('20:15') }), at('20:45'));
  assert.equal(releaseDeadline({ run: byHand, nowMs: at('16:34'), dryRun: true }), at('16:34'));
});

test('a run started by the backend is named after its slot, so two bad slots a day = two alerts', () => {
  const byHand = resolveRun({ event: 'workflow_dispatch', inputMode: 'release' });
  assert.equal(withSlotFromClock(byHand, at('08:34')).slot, '2:00 PM');
  assert.equal(withSlotFromClock(byHand, at('11:29')).slot, '5:30 PM');
  assert.equal(withSlotFromClock(byHand, at('20:00')).slot, 'manual run');
  const key = (when) => alertLine({ nowMs: at(when), run: withSlotFromClock(byHand, at(when)), alert: { kind: 'not-green', title: 't', body: 'b' } });
  assert.notEqual(key('08:34'), key('12:04'));
  assert.equal(key('12:04'), key('12:27'));
});

test('the job outlives the longest wait plus the deploy check', () => {
  const yml = readFileSync(fileURLToPath(new URL('../workflows/release-slots.yml', import.meta.url)), 'utf8');
  const minutes = Number(yml.match(/name: Release slot\n[\s\S]*?timeout-minutes: (\d+)/)[1]);
  assert.ok(minutes >= 5 + WAIT_UNTIL_MIN + 27 + 5);
});

// ── Starting checks GitHub counts (deploy key) ───────────────────────────────
const autoRef = (sha) => `refs/heads/${AUTO_CI_PREFIX}${sha.slice(0, 12)}`;

test('auto push: this commit to a ci/ branch, older auto branches removed, nothing else touched', () => {
  const old = 'b'.repeat(40);
  const plan = planAutoPush({ sha: SHA, remote: [{ ref: autoRef(old), sha: old }, { ref: 'refs/heads/main', sha: old }] });
  assert.deepEqual(plan, { already: false, refspecs: [`${SHA}:${autoRef(SHA)}`, `:${autoRef(old)}`] });
  assert.ok(plan.refspecs.every((x) => x.split(':')[1].startsWith('refs/heads/ci/auto-release-')));
});

test('auto push: pushes once; the same commit again, no key, a bad sha or a git error → not ok', () => {
  const calls = [];
  const git = (listing) => (args) => { calls.push(args); return args[0] === 'ls-remote' ? listing : ''; };
  const base = { sha: SHA, key: 'k', repo: 'o/r' };
  assert.equal(startCountedChecks({ ...base, pushGit: git('') }).ok, true);
  assert.deepEqual(calls[1], ['push', 'git@github.com:o/r.git', `${SHA}:${autoRef(SHA)}`]);
  calls.length = 0;
  assert.match(startCountedChecks({ ...base, pushGit: git(`${SHA}\t${autoRef(SHA)}\n`) }).reason, /already pushed/);
  assert.equal(calls.length, 1, 'no push');
  const never = () => { throw new Error('git must not run'); };
  assert.match(startCountedChecks({ ...base, key: ' ', pushGit: never }).reason, /not set/);
  assert.match(startCountedChecks({ ...base, sha: 'main', pushGit: never }).reason, /no commit/);
  assert.match(startCountedChecks({ ...base, pushGit: () => { throw new Error('denied'); } }).reason, /denied/);
});

test('the deploy key is given to one job only, behind the main-only environment', () => {
  const yml = readFileSync(fileURLToPath(new URL('../workflows/release-slots.yml', import.meta.url)), 'utf8');
  assert.equal(yml.split('secrets.RELEASE_PUSH_KEY').length, 2);
  const job = yml.slice(yml.indexOf('\n  start-checks:'), yml.indexOf('\n  test:'));
  assert.match(job, /environment: release-slots/); assert.match(job, /secrets\.RELEASE_PUSH_KEY/);
});

test('backup: a slot that already released is not released again with work merged after the cut-off', () => {
  const day = '2026-12-21'; const now = at('08:57', day); // 2:27 PM IST
  const merged = (hhmm, ref = 'release/20261221-1346') => ({ ...pr(1392, ref), merged_at: hhmm && `${day}T${hhmm}:00Z` });
  assert.equal(releasedThisSlot({ prs: [merged('08:34')], nowMs: now }).number, 1392);
  assert.equal(releasedThisSlot({ prs: [merged('03:00')], nowMs: now }), null, 'an earlier slot');
  assert.equal(releasedThisSlot({ prs: [merged(null)], nowMs: now }), null, 'closed, not merged');
  assert.equal(releasedThisSlot({ prs: [merged('08:40', 'hotfix/x')], nowMs: now }), null, 'a hotfix is not the release');
  assert.equal(releasedThisSlot({ prs: [merged('09:50')], nowMs: at('10:00', day) }), null, 'by hand between slots: allowed');
});
