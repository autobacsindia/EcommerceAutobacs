/**
 * Release alerts → the developer team's phones (RV Workspace). Never email:
 * the owner asked for no more email (2026-12-16).
 *
 * The GitHub "Release slots" workflow (.github/scripts/release-slot.mjs) prints
 * a line `RELEASE-ALERT {"key","title","body"}` when something needs a person:
 * a release that changes workflow files, checks that will not go green, a slot
 * that never ran, a live check that failed after a release. This job reads the
 * logs of recently finished runs and turns each such line into one
 * notification for every active member of the developer team.
 *
 * Why pull (read the log) instead of the workflow calling us: it needs no new
 * secret anywhere. It reuses RELEASE_TRIGGER_TOKEN (Actions: read and write —
 * reading run logs is "Actions: read"), already set on production for the
 * trigger in ./trigger.js. Off when that token is unset (dev, test, preview).
 *
 * Idempotent twice over: a Redis mark per run (so a log is read once), and the
 * notification's own { user, key } uniqueness — the alert key names the slot
 * and the problem, so the check, release and backup runs repeating the same
 * problem still make one notification. Never throws into the cron loop.
 */
import cron from 'node-cron';
import { triggerConfig } from './trigger.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAMS } from '../../config/staff.js';

export const ALERT_MARK = 'RELEASE-ALERT';
/** How far back to look for finished runs (a run lasts at most 45 min; cron every 5). */
export const LOOKBACK_MIN = 120;
export const WATCH_CRON = '*/5 * * * *';
const SEEN_TTL_S = 3 * 24 * 3600;
const MAX_ALERTS_PER_RUN = 10;

/**
 * Alert lines in a job log. Log lines carry a timestamp prefix; anything after
 * the mark must be one JSON object with a key and a title.
 * @returns {{key:string, title:string, body:string}[]}
 */
export function parseAlerts(logText = '') {
  const out = [];
  for (const line of String(logText).split('\n')) {
    const at = line.indexOf(`${ALERT_MARK} {`);
    if (at === -1) continue;
    try {
      const a = JSON.parse(line.slice(at + ALERT_MARK.length + 1).trim());
      if (typeof a?.key !== 'string' || !a.key || typeof a.title !== 'string' || !a.title) continue;
      out.push({ key: a.key.slice(0, 100), title: a.title.slice(0, 120), body: String(a.body || '').slice(0, 300) });
    } catch { /* not ours */ }
    if (out.length >= MAX_ALERTS_PER_RUN) break;
  }
  return [...new Map(out.map((a) => [a.key, a])).values()];
}

/** One Inbox-shaped row per developer per alert (services/workspacePush kind `release_alert`). */
export function rowsFor(alerts, developerIds) {
  return alerts.flatMap((a) => developerIds.map((user) => ({ user, key: a.key, kind: 'release_alert', title: a.title, text: a.body })));
}

function gh(config, f) {
  return async (path, { raw = false } = {}) => {
    const url = path.startsWith('http') ? path : `https://api.github.com/repos/${config.repo}${path}`;
    const res = await f(url, {
      headers: {
        authorization: `Bearer ${config.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'autobacs-release-alerts',
      },
      redirect: 'follow', // job logs answer with a redirect to a signed download URL
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}`);
    return raw ? res.text() : res.json();
  };
}

/**
 * One pass: finished release-slot runs of the last LOOKBACK_MIN minutes, each read once.
 * @returns {Promise<{runs:number, alerts:number, written:number}>}
 */
export async function watchOnce({
  config = triggerConfig(), fetch: f = globalThis.fetch, redis = null, now = Date.now(),
  developers = async () => (await userRepository.findActiveStaff(STAFF_TEAMS.DEVELOPER)).map((u) => u._id),
  notify = notifyWorkspace,
} = {}) {
  const out = { runs: 0, alerts: 0, written: 0 };
  if (!config.enabled) return out;
  const api = gh(config, f);
  const since = new Date(now - LOOKBACK_MIN * 60_000).toISOString();
  const { workflow_runs: runs = [] } = await api(`/actions/workflows/${config.workflow}/runs?status=completed&created=%3E%3D${since}&per_page=30`);
  let devs = null;
  for (const run of runs) {
    // workflow_dispatch / schedule runs only: the pull_request and push jobs never alert.
    if (!['schedule', 'workflow_dispatch'].includes(run.event)) continue;
    const seenKey = `release-alert:seen:${run.id}:${run.run_attempt || 1}`;
    if (redis) {
      const fresh = await redis.set(seenKey, '1', 'NX', 'EX', SEEN_TTL_S).catch(() => 'OK');
      if (!fresh) continue;
    }
    out.runs += 1;
    try {
      const { jobs = [] } = await api(`/actions/runs/${run.id}/jobs?per_page=10`);
      const alerts = [];
      // A skipped job has no log: GitHub answers 404, which would drop the whole run's alerts.
      for (const job of jobs.filter((j) => j.conclusion !== 'skipped')) alerts.push(...parseAlerts(await api(`/actions/jobs/${job.id}/logs`, { raw: true })));
      if (!alerts.length) continue;
      devs ??= (await developers()).map(String);
      out.alerts += alerts.length;
      if (!devs.length) { console.warn('[ReleaseAlerts] no active developer-team member to tell:', alerts.map((a) => a.title).join(' · ')); continue; }
      const r = await notify(rowsFor(alerts, devs));
      out.written += r.written;
    } catch (err) {
      // Let the next pass read this run again.
      if (redis) await redis.del(seenKey).catch(() => {});
      console.error(`[ReleaseAlerts] run ${run.id}: ${err.message}`);
    }
  }
  return out;
}

/** Registered from services/cronService.js, next to the trigger. */
export function scheduleReleaseAlertWatcher(svc, config = triggerConfig()) {
  if (!config.enabled) return;
  const name = 'releaseAlertWatcher';
  const task = cron.schedule(WATCH_CRON, async () => {
    try {
      const r = await watchOnce({ config, redis: svc.redis });
      if (r.written) console.log(`[CronService] ${name}: ${r.alerts} release alert(s) → ${r.written} phone notification line(s)`);
    } catch (err) {
      console.error(`[CronService] ${name} failed: ${err.message}`);
    }
  }, { scheduled: true, timezone: 'Asia/Kolkata' });
  svc.scheduledTasks.push({ name, task, schedule: WATCH_CRON, description: 'Release-slot alerts → developer team phones (RV Workspace)' });
}
