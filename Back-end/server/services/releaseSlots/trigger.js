/**
 * Release-slot trigger: our own server starts the GitHub "Release slots"
 * workflow at each slot, instead of relying only on GitHub's own scheduler.
 *
 * Why: GitHub runs `schedule:` workflows "best effort". On 2026-12-15 it ran the
 * 5:30 PM release 54 min late, then started NO scheduled run at all for 16+
 * hours (no status incident; workflow enabled). A `workflow_dispatch` call, by
 * contrast, starts at once. So this job calls workflow_dispatch at the same
 * times the workflow's own crons name (.github/workflows/release-slots.yml).
 * Both firing is harmless: the release logic is idempotent (a slot that already
 * went out finds "nothing new on develop" and skips) and the workflow's
 * concurrency group runs them one after another.
 *
 * Safety:
 *   - OFF unless RELEASE_TRIGGER_TOKEN is set — so the test environment and
 *     local dev never trigger production releases. The token is a fine-grained
 *     GitHub token for this one repo with only "Actions: read and write".
 *   - It can only START the workflow; every release rule (all checks green on
 *     the pinned commit, pause issues, post-deploy checks) still lives there.
 *   - Once per slot run across all server copies: a Redis key that is NOT
 *     deleted afterwards (the cron service's lock is released when the job
 *     ends, so a second copy firing a moment later would dispatch again).
 *   - Never throws into the cron loop; failures are logged, and the workflow's
 *     late-release alarm opens a `release-late` issue if a slot never ran.
 */
import cron from 'node-cron';

/** IST times — must match the crons in .github/workflows/release-slots.yml. */
export const SLOT_RUNS = [
  { slot: '8:00 AM', mode: 'prepare', ist: '7:29' },
  { slot: '8:00 AM', mode: 'check', ist: '7:46' },
  { slot: '8:00 AM', mode: 'release', ist: '8:04' },
  { slot: '8:00 AM', mode: 'release', ist: '8:27', backup: true },
  { slot: '2:00 PM', mode: 'prepare', ist: '13:29' },
  { slot: '2:00 PM', mode: 'check', ist: '13:46' },
  { slot: '2:00 PM', mode: 'release', ist: '14:04' },
  { slot: '2:00 PM', mode: 'release', ist: '14:27', backup: true },
  { slot: '5:30 PM', mode: 'prepare', ist: '16:59' },
  { slot: '5:30 PM', mode: 'check', ist: '17:16' },
  { slot: '5:30 PM', mode: 'release', ist: '17:34' },
  { slot: '5:30 PM', mode: 'release', ist: '17:57', backup: true },
  { slot: '10:00 PM', mode: 'prepare', ist: '21:29' },
  { slot: '10:00 PM', mode: 'check', ist: '21:46' },
  { slot: '10:00 PM', mode: 'release', ist: '22:04' },
  { slot: '10:00 PM', mode: 'release', ist: '22:27', backup: true },
];

/** "8:04" → "4 8 * * *" (node-cron, evaluated in Asia/Kolkata). */
export function istCron(ist) {
  const [h, m] = ist.split(':').map(Number);
  return `${m} ${h} * * *`;
}

export function triggerConfig(env = process.env) {
  const token = (env.RELEASE_TRIGGER_TOKEN || '').trim();
  return {
    enabled: Boolean(token) && env.RELEASE_TRIGGER_ENABLED !== 'false' && env.NODE_ENV !== 'test',
    token,
    repo: env.RELEASE_TRIGGER_REPO || 'autobacsindia/EcommerceAutobacs',
    workflow: env.RELEASE_TRIGGER_WORKFLOW || 'release-slots.yml',
    ref: env.RELEASE_TRIGGER_REF || 'main',
  };
}

/** Redis key that marks one slot run as dispatched (IST date + time + mode). */
export function onceKey(run, now = new Date()) {
  const istDate = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  return `release-trigger:${istDate}:${run.ist}:${run.mode}`;
}

/**
 * Start the workflow for one slot run. Returns a short result object; never throws.
 * @param deps.fetch  injectable for tests
 * @param deps.redis  ioredis-like client or null (no Redis → dispatch anyway; idempotent)
 */
export async function dispatchSlotRun(run, { config = triggerConfig(), fetch: f = globalThis.fetch, redis = null, now = new Date() } = {}) {
  if (!config.enabled) return { ok: false, skipped: 'disabled' };
  if (redis) {
    const claimed = await redis.set(onceKey(run, now), '1', 'NX', 'EX', 3 * 3600).catch(() => 'OK');
    if (!claimed) return { ok: true, skipped: 'already-dispatched' };
  }
  const url = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflow}/dispatches`;
  try {
    const res = await f(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
        'user-agent': 'autobacs-release-trigger',
      },
      body: JSON.stringify({ ref: config.ref, inputs: { mode: run.mode, dry_run: false } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 204) return { ok: true, status: 204 };
    const text = await res.text().catch(() => '');
    // Let a later copy / the backup run retry: give the claim back on failure.
    if (redis) await redis.del(onceKey(run, now)).catch(() => {});
    return { ok: false, status: res.status, error: text.slice(0, 200) };
  } catch (err) {
    if (redis) await redis.del(onceKey(run, now)).catch(() => {});
    return { ok: false, error: err.message };
  }
}

/** Registered from services/cronService.js. */
export function scheduleReleaseSlotTriggers(svc, config = triggerConfig()) {
  if (!config.enabled) {
    if (process.env.NODE_ENV !== 'test') console.log('[CronService] Release-slot trigger DISABLED (set RELEASE_TRIGGER_TOKEN to enable)');
    return;
  }
  for (const run of SLOT_RUNS) {
    const name = `releaseTrigger ${run.ist} ${run.mode}${run.backup ? ' (backup)' : ''}`;
    const schedule = istCron(run.ist);
    const task = cron.schedule(schedule, async () => {
      const r = await dispatchSlotRun(run, { config, redis: svc.redis });
      if (r.skipped === 'already-dispatched') return;
      if (r.ok) console.log(`[CronService] ${name}: started the ${run.slot} ${run.mode} run`);
      else console.error(`[CronService] ${name} FAILED: ${r.status || ''} ${r.error || ''}`.trim());
    }, { scheduled: true, timezone: 'Asia/Kolkata' });
    svc.scheduledTasks.push({ name, task, schedule, description: `Start GitHub release-slot ${run.mode} for ${run.slot} IST` });
  }
  console.log(`[CronService] Release-slot trigger enabled: ${SLOT_RUNS.length} runs/day → ${config.repo}`);
}
