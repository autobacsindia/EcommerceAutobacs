/**
 * After a new Instagram message is stored: read the person's name (Instagram sends only
 * an id) and create or refresh their sales lead. The lead has no owner: GTM pick their
 * own (owner, 2026-12-24).
 *
 * Runs as a queued job so Meta gets its answer at once. Both steps are safe to repeat.
 */
import * as Sentry from '@sentry/node';
import * as queues from '../../queue/queues.js';
import conversations from '../../repositories/instagramConversationRepository.js';
import leadSyncService from '../leadSyncService.js';
import { DM_FOLLOW_UP_JOB } from '../../config/instagramAssistant.js';
import { INSTAGRAM_JOB_PRIORITY } from '../../config/instagramAutoDm.js';
import { LEAD_SYNC_EVERY_MS } from '../rexa/enquiryLeadService.js';
import { igUserIdOf } from './dmEvents.js';
import { fetchDmProfile, InstagramSendError } from './instagramGraphClient.js';

/** A name is read again after this long (people rename themselves). */
const PROFILE_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
const queueConfigured = () => !!(process.env.REDIS_URL || process.env.QUEUE_REDIS_URL);
const tail = (id) => `…${String(id).slice(-4)}`;
export const jobKey = (messageId) => String(messageId).replace(/[^A-Za-z0-9._=-]/g, '_');

/** Best effort: without a name the panel shows "Instagram user …1234". */
async function readProfile(chatId, conv, now, opts) {
  if (conv.profileCheckedAt && now - new Date(conv.profileCheckedAt) < PROFILE_EVERY_MS) return conv;
  try {
    const profile = await fetchDmProfile(igUserIdOf(chatId), opts);
    await conversations.setProfile(chatId, profile, now);
    return { ...conv, username: profile.username || conv.username, contactName: profile.name || conv.contactName };
  } catch (err) {
    console.warn(`[InstagramDM] Could not read the name of ${tail(chatId)}: ${err instanceof InstagramSendError ? err.reason : err.message}`);
    return conv;
  }
}

/** The worker. Throws only on a lead failure, so the queue tries again. */
export async function processNewDm({ chatId }, { now = new Date(), fetchImpl, config } = {}) {
  let conv = await conversations.profileOf(chatId);
  if (!conv) return { status: 'no_chat' };
  conv = await readProfile(chatId, conv, now, { ...(fetchImpl ? { fetchImpl } : {}), ...(config ? { config } : {}) });
  if (!(await conversations.claimLeadSync(chatId, LEAD_SYNC_EVERY_MS, now))) return { status: 'fresh' };
  try {
    const { lead, created } = await leadSyncService.upsertFromInstagramDm({
      igUserId: igUserIdOf(chatId), username: conv.username, name: conv.contactName,
    });
    if (!lead) return { status: 'no_lead' };
    await conversations.setLead(chatId, lead._id);
    if (created) {
      await leadSyncService.logActivity(lead._id, {
        type: 'status_change', notes: 'New Instagram message', meta: { instagramDm: true },
      });
    }
    return { status: created ? 'created' : 'updated' };
  } catch (err) {
    await conversations.releaseLeadSync(chatId).catch(() => {});
    Sentry.captureException(err, { tags: { component: 'instagram-dm', step: 'lead' } });
    throw err;
  }
}

/** Follow-ups running in this process (local dev / tests, where there is no queue). */
const running = new Set();
/** Resolves when they have all finished, however long that takes. */
export async function followUpsSettled() {
  while (running.size) await Promise.all(running);
}

/** Webhook side. THROWS when the queue refuses, so Meta delivers the event again. */
export async function followUpNewDm(chatId, messageId) {
  if (!queueConfigured()) {
    // Local dev / tests: in the background, no retries.
    const job = processNewDm({ chatId })
      .catch((err) => console.error(`[InstagramDM] Follow-up for ${tail(chatId)} failed:`, err.message))
      .finally(() => running.delete(job));
    running.add(job);
    return;
  }
  await queues.getNotificationsQueue().add(DM_FOLLOW_UP_JOB, { chatId }, {
    jobId: `ig-new|${jobKey(messageId)}`, attempts: 3, backoff: { type: 'exponential', delay: 5_000 }, priority: INSTAGRAM_JOB_PRIORITY,
  });
}

export default { processNewDm, followUpNewDm };
