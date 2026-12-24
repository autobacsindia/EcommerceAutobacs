/**
 * Instagram comment auto-DM: someone comments a keyword under our reel/post → they
 * get the rule's fixed DM (a private reply) and become a sales lead.
 *
 *   webhook (middleware/instagramWebhook.js)
 *     verifies the signature, pulls the comments out (extractComments), drops our own,
 *     queues one job per comment (enqueueComment) and answers 200 — fast.
 *   worker (queue/workers/notificationWorker.js → processComment)
 *     1. match the comment against the active rules (first match wins; none → stop,
 *        nothing stored)
 *     2. claim the comment — a UNIQUE row per comment id; a duplicate stops here, so a
 *        webhook retry or a second job can never DM twice
 *     3. send the private reply (unless the comment is past Meta's 7-day window)
 *     4. create / refresh the lead (leadSyncService.upsertFromInstagramComment)
 *     5. record sent / failed / retrying with a plain-English reason
 *
 * Never crashes and never swallows: every failure lands on the log row (the staff
 * screen) and the server log; a lost login token or permission also goes to Sentry.
 * Fixed templates only — no AI writes anything that is sent.
 */
import * as Sentry from '@sentry/node';
import repo from '../../repositories/instagramAutoDmRepository.js';
import leadSyncService from '../leadSyncService.js';
import * as queues from '../../queue/queues.js';
import {
  instagramConfig, PRIVATE_REPLY_WINDOW_MS, DM_MAX_CHARS, COMMENT_TEXT_KEEP,
  COMMENT_JOB, INSTAGRAM_JOB_PRIORITY, JOB_ATTEMPTS, JOB_BACKOFF_MS,
} from '../../config/instagramAutoDm.js';
import { pickRule } from './keywordMatch.js';
import { sendPrivateReply, dmText, InstagramSendError } from './instagramGraphClient.js';

/** Thrown to make BullMQ try the job again (Instagram busy / rate limited). */
export class InstagramRetryLater extends Error {
  constructor(reason) {
    super(`Instagram DM will retry: ${reason}`);
    this.name = 'InstagramRetryLater';
  }
}

const ALERT_KINDS = new Set(['token', 'permission', 'config']);
const str = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const who = (c) => (c.username ? `@${c.username}` : `user …${String(c.commenterId).slice(-4)}`);

/** entry.time is unix seconds (sometimes ms). Anything unreadable → null. */
function timeOf(t) {
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n > 1e12 ? n : n * 1000);
}

/**
 * Every comment event in a webhook payload, as plain data for the queue.
 * Ignores other fields (mentions, messages…) and malformed entries.
 */
export function extractComments(payload) {
  const out = [];
  if (payload?.object && payload.object !== 'instagram') return out;
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== 'comments') continue;
      const v = change.value || {};
      const commentId = str(v.id, 64);
      const commenterId = str(v.from?.id, 64);
      if (!commentId || !commenterId) continue;
      const at = timeOf(entry.time);
      out.push({
        commentId,
        commenterId,
        username: str(v.from?.username, 60),
        text: str(v.text, 2200),
        mediaId: str(v.media?.id, 64),
        accountId: str(entry.id, 64),
        commentedAt: at ? at.toISOString() : null,
      });
    }
  }
  return out;
}

/** Our own account commenting (replies under our reel) — never answered. */
export const isOwnComment = (c, config = instagramConfig()) =>
  (!!config.igUserId && c.commenterId === config.igUserId) || (!!c.accountId && c.commenterId === c.accountId);

const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);

export const commentJobId = (commentId) => `igc|${String(commentId).replace(/[^A-Za-z0-9._=-]/g, '_')}`;

/**
 * Queue one comment. Same comment id → same job id → BullMQ queues it once.
 * THROWS when the queue refuses: the webhook then answers 500 and Meta re-delivers,
 * so a Redis blip does not lose a comment. Without a queue (local dev) it runs
 * in-process in the background, with no retries.
 */
export async function enqueueComment(comment) {
  if (!queueConfigured()) {
    processComment(comment, { finalAttempt: true })
      .catch((err) => console.error(`[InstagramDM] ${comment.commentId} failed in-process:`, err.message));
    return null;
  }
  return queues.getNotificationsQueue().add(COMMENT_JOB, comment, {
    jobId: commentJobId(comment.commentId),
    priority: INSTAGRAM_JOB_PRIORITY,
    attempts: JOB_ATTEMPTS,
    backoff: { type: 'exponential', delay: JOB_BACKOFF_MS },
  });
}

/** Lead step. Never throws — a lead problem is written on the log row and to Sentry. */
async function ensureLead(comment, rule, keyword) {
  try {
    const { lead, created } = await leadSyncService.upsertFromInstagramComment({
      igUserId: comment.commenterId,
      username: comment.username,
      rule,
      keyword,
      mediaId: comment.mediaId,
      commentId: comment.commentId,
    });
    if (lead && created) {
      // 'status_change', not 'note': a note counts as "we contacted them", and nobody has yet.
      await leadSyncService.logActivity(lead._id, {
        type: 'status_change',
        notes: `New Instagram lead: commented "${keyword}"`,
        meta: { instagramComment: true, ruleId: String(rule._id) },
      });
    }
    await repo.setLead(comment.commentId, { lead: lead?._id || null, leadError: '' });
    return lead ? (created ? 'created' : 'updated') : 'none';
  } catch (err) {
    console.error(`[InstagramDM] Lead for ${who(comment)} failed:`, err.message);
    Sentry.captureException(err, { tags: { component: 'instagram-autodm', step: 'lead' } });
    await repo.setLead(comment.commentId, { lead: null, leadError: 'Could not save the lead.' }).catch(() => {});
    return 'failed';
  }
}

/**
 * The worker. Returns a status; throws InstagramRetryLater only for a retryable send
 * failure on a non-final attempt.
 *
 * @param {object} comment - from extractComments
 * @param {{ finalAttempt?: boolean, now?: Date, fetchImpl?: typeof fetch, config?: object }} [opts]
 * @returns {Promise<{ status: string, lead?: string, reason?: string }>}
 */
export async function processComment(comment, { finalAttempt = false, now = new Date(), fetchImpl, config = instagramConfig() } = {}) {
  if (!config.enabled) return { status: 'off' };
  if (!comment?.commentId || !comment?.commenterId) return { status: 'invalid' };
  if (isOwnComment(comment, config)) return { status: 'own_comment' };

  const rules = await repo.activeRules();
  const match = pickRule(rules, { text: comment.text, mediaId: comment.mediaId });
  if (!match) return { status: 'no_match' };
  const { rule, keyword } = match;

  const commentedAt = comment.commentedAt ? new Date(comment.commentedAt) : null;
  const row = {
    commentId: comment.commentId,
    mediaId: comment.mediaId || '',
    commenterId: comment.commenterId,
    username: comment.username || '',
    text: String(comment.text || '').slice(0, COMMENT_TEXT_KEEP),
    commentedAt: commentedAt && !Number.isNaN(commentedAt.getTime()) ? commentedAt : null,
    rule: rule._id,
    ruleName: rule.name || '',
    keyword,
  };

  // Past Meta's window: no DM is possible, but the person still asked — keep the lead.
  if (row.commentedAt && now - row.commentedAt > PRIVATE_REPLY_WINDOW_MS) {
    const fresh = await repo.recordSkipped(row, 'Comment is older than 7 days. Instagram no longer allows an automatic reply.', now);
    if (!fresh) return { status: 'duplicate' };
    const lead = await ensureLead(comment, rule, keyword);
    return { status: 'skipped', lead };
  }

  if ((await repo.claimComment(row, now)) === 'duplicate') return { status: 'duplicate' };

  let outcome;
  try {
    const { messageId } = await sendPrivateReply(
      { commentId: comment.commentId, text: dmText(rule.message, rule.link).slice(0, DM_MAX_CHARS) },
      { config, ...(fetchImpl ? { fetchImpl } : {}) },
    );
    await repo.settle(comment.commentId, { status: 'sent', messageId, sentAt: now, reason: '', errorCode: '' }, now);
    console.log(`[InstagramDM] DM sent to ${who(comment)} for "${keyword}"`);
    outcome = { status: 'sent' };
  } catch (err) {
    const known = err instanceof InstagramSendError;
    const reason = known ? err.reason : 'Unexpected error while sending. The team has been alerted.';
    const errorCode = known ? err.code : '';
    if (known && err.retryable && !finalAttempt) {
      await repo.settle(comment.commentId, { status: 'retrying', reason, errorCode }, now);
      console.warn(`[InstagramDM] ${who(comment)}: ${reason} Will retry.`);
      outcome = { status: 'retrying', reason };
    } else {
      await repo.settle(comment.commentId, { status: 'failed', reason, errorCode }, now);
      console.error(`[InstagramDM] DM to ${who(comment)} not sent: ${reason}${errorCode ? ` (code ${errorCode})` : ''}`);
      if (!known || ALERT_KINDS.has(err.kind)) {
        Sentry.captureException(err, { tags: { component: 'instagram-autodm', step: 'send', kind: known ? err.kind : 'unexpected' } });
      }
      outcome = { status: 'failed', reason };
    }
  }

  outcome.lead = await ensureLead(comment, rule, keyword);
  if (outcome.status === 'retrying') throw new InstagramRetryLater(outcome.reason);
  return outcome;
}

export default { extractComments, isOwnComment, enqueueComment, processComment };
