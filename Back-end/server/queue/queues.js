/**
 * Queue singletons.
 *
 * Use getNotificationsQueue() / getOrderQueue() everywhere instead of
 * constructing Queue objects ad-hoc — each call to new Queue() opens a new
 * Redis connection.
 *
 * Queues are lazily created so tests that never touch Redis don't fail.
 */

import { Queue } from 'bullmq';
import { createConnection } from './connection.js';
import { reelConvertJobId } from '../config/reels.js';

const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: 86_400 },       // keep completed jobs 24 h
  removeOnFail:    { age: 7 * 86_400 },    // keep failed jobs 7 days
};

let notificationsQueue = null;
let orderQueue         = null;
let mediaQueue         = null;
let reelConvertQueue   = null;

export function getNotificationsQueue() {
  if (!notificationsQueue) {
    notificationsQueue = new Queue('notifications', {
      connection: createConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
  }
  return notificationsQueue;
}

export function getOrderQueue() {
  if (!orderQueue) {
    orderQueue = new Queue('order-processing', {
      connection: createConnection(),
      defaultJobOptions: {
        ...DEFAULT_JOB_OPTIONS,
        backoff: { type: 'exponential', delay: 2000 },
      },
    });
  }
  return orderQueue;
}

/**
 * Image derivatives (AVIF/WebP variants) for freshly uploaded originals.
 *
 * A THIRD queue rather than a job name on `notifications`, for two reasons that
 * both bite in production:
 *   - resource profile. Encoding ~14 variants with sharp is CPU-bound and takes
 *     seconds; sharing a worker with order-confirmation emails would let a big
 *     gallery upload delay mail the customer is waiting on.
 *   - failure isolation. A variant job that keeps retrying against a missing
 *     object must not occupy the same attempt budget as the money path.
 *
 * Fewer attempts than the default, spaced further apart: the common failure is
 * "the browser has not finished its PUT yet", which needs patience, not speed.
 */
export function getMediaQueue() {
  if (!mediaQueue) {
    mediaQueue = new Queue('media', {
      connection: createConnection(),
      defaultJobOptions: {
        ...DEFAULT_JOB_OPTIONS,
        attempts: 5,
        backoff: { type: 'exponential', delay: 15_000 },
      },
    });
  }
  return mediaQueue;
}

/**
 * Ask for variants for a freshly uploaded original.
 *
 * Best-effort by design: variants are an OPTIMISATION, and the image Worker
 * already falls back to serving the original when one is missing. So a queue
 * outage must degrade to "larger images for a while", never to a failed upload
 * — which is why this swallows its errors like enqueueNotification does.
 *
 * `delayMs` exists because this is called when the presigned URL is ISSUED, not
 * when the browser finishes uploading. The object usually does not exist yet.
 * The worker re-checks and retries, so the delay is just to avoid burning the
 * first attempt on a certainty.
 */
/**
 * Job id for one original's variant render.
 *
 * ⚠ BullMQ REJECTS a custom id containing ':' unless it has exactly three
 * ':'-separated parts ("Custom Id cannot contain :"). The id used to be
 * `variants:<key>` — two parts — so EVERY upload-time enqueue threw, the catch
 * below swallowed it, and no photo uploaded after the one-off backfill ever got
 * variants: product grids served 1–2 MB originals. '|' is the separator, and any
 * ':' in the key itself is neutralised so this can never recur.
 */
export const variantJobId = (key, ...scope) =>
  [scope.length ? `variants-${scope.join('-')}` : 'variants', String(key).replace(/:/g, '_')].join('|');

export function enqueueVariantGeneration(key, { delayMs = 20_000, jobId } = {}) {
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return;
  if (!key) return;
  try {
    getMediaQueue()
      .add('generate-variants', { key }, {
        delay: delayMs,
        // The key identifies the work completely, so a duplicate enqueue (a
        // retried signature request, a double-clicked save) collapses onto one
        // job instead of encoding everything twice. The nightly sweep passes its
        // own id: a FAILED job keeps its id for 7 days, and reusing it would make
        // the retry a silent no-op.
        jobId: jobId || variantJobId(key),
      })
      .catch((err) => console.error(`[Queue] variant enqueue failed for ${key}: ${err.message}`));
  } catch (err) {
    console.error(`[Queue] variant enqueue failed for ${key}: ${err.message}`);
  }
}

/**
 * Fire-and-forget enqueue onto the notifications queue. Best-effort by design:
 * a Redis/queue outage must never break the originating HTTP request, so a
 * missing queue Redis is a silent no-op and enqueue errors are logged and
 * swallowed. Use for non-critical alerts (e.g. admin notifications), NOT for
 * work that must not be lost.
 */
export function enqueueNotification(jobName, data) {
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return;
  try {
    getNotificationsQueue()
      .add(jobName, data)
      .catch((err) => console.error(`[Queue] Failed to enqueue ${jobName}:`, err.message));
  } catch (err) {
    console.error(`[Queue] Failed to enqueue ${jobName}:`, err.message);
  }
}

/** How long a price change waits before saved-item alerts go out: time to correct a mistake. */
export const PRICE_DROP_DELAY_MS = 15 * 60_000;

/**
 * Check a product for a price drop, 15 minutes after its first price change. One job
 * per product: later changes in the window are ignored, so it keeps the price from
 * before the first one. Removed when done, or the same jobId could never run again.
 */
export function enqueuePriceDropCheck(productId, before) {
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return;
  try {
    getNotificationsQueue()
      .add('check-price-drop', { productId, before }, {
        jobId: `price-drop|${productId}`, delay: PRICE_DROP_DELAY_MS, removeOnComplete: true, removeOnFail: true,
      })
      .catch((err) => console.error('[Queue] Failed to enqueue check-price-drop:', err.message));
  } catch (err) {
    console.error('[Queue] Failed to enqueue check-price-drop:', err.message);
  }
}

/**
 * One delayed flush job per window. Same jobId = BullMQ keeps one job, so a burst
 * of edits is one write. Returns the add() promise; a missing queue Redis is a
 * no-op (the 5-minute sync writes it instead).
 */
export function enqueueMetaLeadSheetWrite({ jobId, delay }) {
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return null;
  return getNotificationsQueue().add('write-meta-lead-sheet', {}, { jobId, delay, attempts: 5, backoff: { type: 'exponential', delay: 30_000 } });
}

/**
 * Reel video conversion (ffmpeg → H.264/AAC), services/reelConvertService.js.
 *
 * Its own queue, not a job on `media`: one encode is up to two minutes of CPU, and
 * sharing a worker would let a reel hold up image variants (and the reverse). The
 * worker runs ONE at a time per replica.
 */
export function getReelConvertQueue() {
  if (!reelConvertQueue) {
    reelConvertQueue = new Queue('reel-convert', {
      connection: createConnection(),
      defaultJobOptions: {
        ...DEFAULT_JOB_OPTIONS,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    });
  }
  return reelConvertQueue;
}


/**
 * Queue one reel for conversion. Never throws: the reel is already saved as
 * `processing`, and the sweep re-queues anything that did not make it onto the
 * queue. The reel id as job id collapses a double submit onto one job; the sweep
 * passes its own id because a FAILED job keeps its id for 7 days.
 * @returns {Promise<boolean>} true when the job was added
 */
export async function enqueueReelConversion(reelId, { jobId } = {}) {
  if (!process.env.REDIS_URL && !process.env.QUEUE_REDIS_URL) return false;
  try {
    await getReelConvertQueue().add('convert-reel', { reelId: String(reelId) }, { jobId: jobId || reelConvertJobId(reelId) });
    return true;
  } catch (err) {
    console.error(`[Queue] reel conversion enqueue failed for ${reelId}: ${err.message}`);
    return false;
  }
}

export async function closeQueues() {
  await Promise.all([
    reelConvertQueue?.close(),
    notificationsQueue?.close(),
    orderQueue?.close(),
    mediaQueue?.close(),
  ]);
}
