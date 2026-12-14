// node --test .github/scripts/release-slot.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  SCHEDULE, REQUIRED_WORKFLOWS, REQUIRED_CHECKS,
  resolveRun, evaluateGate, decideRelease, remediation, evaluateDeploy, evaluateSite, renderBody,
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
  paused: null, pendingCount: 3, mainInDevelop: true, workflowChanges: [], prNumber: 7,
  prHeadSha: SHA, developSha: SHA, gate: evaluateGate({ runs: greenRuns(), checkRuns: greenChecks() }), ...over,
});

test('the workflow crons and SCHEDULE agree, and the four slots are 8:00, 2:00, 5:30, 10:00 IST', () => {
  const yml = readFileSync(fileURLToPath(new URL('../workflows/release-slots.yml', import.meta.url)), 'utf8');
  const crons = [...yml.matchAll(/- cron: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...crons].sort(), Object.keys(SCHEDULE).sort());
  const toIst = (cron) => { const [m, h] = cron.split(' ').map(Number); const mins = (h * 60 + m + 330) % 1440; return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`; };
  const releases = Object.entries(SCHEDULE).filter(([, v]) => v.mode === 'release').map(([c]) => toIst(c)).sort();
  assert.deepEqual(releases, ['8:00', '14:00', '17:30', '22:00'].sort());
  // every slot has a prepare run 45 minutes earlier
  for (const [cron, v] of Object.entries(SCHEDULE)) {
    if (v.mode !== 'release') continue;
    const [m, h] = cron.split(' ').map(Number);
    const prep = (h * 60 + m - 45 + 1440) % 1440;
    const key = `${prep % 60} ${Math.floor(prep / 60)} * * *`;
    assert.deepEqual(SCHEDULE[key], { mode: 'prepare', slot: v.slot }, `prepare for ${v.slot}`);
  }
});

test('resolveRun: schedules map to modes; unknown schedule throws; manual defaults to release', () => {
  assert.equal(resolveRun({ event: 'schedule', schedule: '0 12 * * *' }).slot, '5:30 PM');
  assert.equal(resolveRun({ event: 'schedule', schedule: '0 12 * * *' }).mode, 'release');
  assert.throws(() => resolveRun({ event: 'schedule', schedule: '0 9 * * *' }));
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
  const notSynced = decideRelease(facts({ mainInDevelop: false }));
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
