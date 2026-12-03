/**
 * The hot-soup sweep: every non-order source (services/hotSoup/sources.js) on
 * the same follow-up ladder as orders — the same rows (models/FollowUpDelay,
 * one per item step, unique key), the same claims (each level once per cycle,
 * across replicas and retries), the same office clock and channels.
 *
 * Runs on its own schedule and lock (services/cronService.js), so a slow source
 * can never eat into the order sweep's time budget, and a failure in one source
 * is logged and the next source still runs.
 *
 * Mode: HOTSOUP_MODE (unset → FOLLOWUP_MODE). off → nothing; shadow → records
 * and claims, sends nothing; live → sends.
 */
import * as Sentry from '@sentry/node';
import { loadHotSoupConfig } from '../../config/hotSoup.js';
import { isOfficeTime } from '../followUp/officeClock.js';
import { loadPeople } from '../followUp/people.js';
import { dispatchAlert } from '../followUp/channels.js';
import { sweepSource, emptyCounts } from '../followUp/sweep.js';
import { SOUP_SOURCE_LIST } from './sources.js';

export async function runSoupSweep({ now = new Date(), env = process.env, deps = {}, sources = SOUP_SOURCE_LIST } = {}) {
  const cfg = loadHotSoupConfig(env);
  const out = { ...emptyCounts(cfg.mode), sources: {} };
  if (cfg.mode === 'off') { out.skipped = 'off'; return out; }
  if (!isOfficeTime(now, cfg.office)) { out.skipped = 'outside_office'; return out; }

  let people;
  try {
    people = await (deps.loadPeople || loadPeople)();
  } catch (err) {
    out.failed += 1;
    console.error('[HotSoup] loading people failed:', err.message);
    Sentry.captureException(err);
    return out;
  }
  const ctx = { now, cfg, mode: cfg.mode, out, people, deps: { dispatch: deps.dispatch || dispatchAlert } };
  const started = Date.now();
  for (const source of sources) {
    try {
      out.sources[source.subject] = await sweepSource(source, ctx, { max: cfg.maxPerSource, started });
    } catch (err) {
      out.failed += 1;
      out.sources[source.subject] = { failed: true };
      console.error(`[HotSoup] ${source.subject} failed:`, err.message);
      Sentry.captureException(err);
    }
    if (Date.now() - started > cfg.passBudgetMs) { out.truncated = true; break; }
  }
  return out;
}
