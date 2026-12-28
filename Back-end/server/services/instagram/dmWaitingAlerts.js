/**
 * "An Instagram customer is waiting": an alert to the person who owns the chat, or to
 * everyone in GTM who sells when nobody owns it (owner, 2026-12-28).
 *
 *   which chats   handed to the team (`needsHuman`) and still inside Instagram's 24-hour
 *                 reply time: after that the panel cannot send, so an alert would not help
 *   how often     swept every SWEEP_EVERY_MIN minutes in office hours, one alert per
 *                 person per sweep however many chats; a chat counts again only after the
 *                 customer writes again
 *   once          each chat is claimed first (compare-and-set), so overlapping sweeps or
 *                 replicas tell people once
 *   its own       does not depend on LEAD_AUTO_ASSIGN: that switch is about handing out
 *                 leads, which is off because GTM pick their own
 *
 * Staff only: nothing here writes to a customer. No name or message text is in the alert.
 */
import * as Sentry from '@sentry/node';
import conversations from '../../repositories/instagramConversationRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAMS, canSell } from '../../config/staff.js';
import { LEAD_AUTO_ASSIGN } from '../../config/leadConstants.js';
import { readsInstagramDms } from '../../config/instagramAssistant.js';
import { isOfficeTime } from '../../utils/officeHours.js';
import { WINDOW_MS } from '../rexa/chatPanelService.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { deliver } from '../leadAutoAssign/alerts.js';

export const SWEEP_EVERY_MIN = 30;
const MIN_MS = 60_000;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** Pure: the alert for `chats` (one person's). */
export function waitingBundle(chats, now) {
  const one = chats.length === 1 ? String(chats[0]._id).replace(/^ig:/, '') : null;
  const list = '/team/sales-inbox?tab=instagram';
  return {
    title: one ? 'An Instagram customer is waiting' : `${chats.length} Instagram customers are waiting`,
    text: 'They need a reply from a person. We can reply here only within 24 hours of their last message.',
    url: one ? `${list}&chat=${one}` : list,
    path: one ? `/instagram-chat/${one}` : '/sales-inbox',
    tag: `dm-waiting-${now.getTime()}`,
  };
}

/** One sweep, called every minute by the lead sweep. Never throws. → { chats, people } */
export async function alertWaitingDms(now = new Date(), deps = {}) {
  const d = { send: sendToUsers, notify: notifyWorkspace, ...deps };
  const out = { chats: 0, people: 0 };
  const minute = Math.floor(now.getTime() / MIN_MS);
  if (minute % SWEEP_EVERY_MIN !== 0 || !isOfficeTime(now) || !readsInstagramDms()) return out;
  try {
    const since = new Date(now.getTime() - WINDOW_MS);
    // A little under the sweep gap: cron runs a few ms early or late and must not skip a round.
    const throttleMs = (SWEEP_EVERY_MIN - 5) * MIN_MS;
    const waiting = await conversations.findWaitingToAlert(since, now, throttleMs, LEAD_AUTO_ASSIGN.batch);
    if (!waiting.length) return out;
    // Read before claiming: a failed read must not use up a chat's alert.
    const sellers = (await userRepository.findActiveStaff(STAFF_TEAMS.SALES)).filter(canSell).map(idOf);
    const byPerson = new Map();
    for (const c of waiting) {
      // An owner who has left cannot answer: then everyone hears.
      const people = c.owner && sellers.includes(idOf(c.owner)) ? [idOf(c.owner)] : sellers;
      if (!people.length || !(await conversations.claimWaitingAlert(c._id, now, throttleMs))) continue;
      out.chats += 1;
      for (const u of people) byPerson.set(u, [...(byPerson.get(u) || []), c]);
    }
    for (const [userId, chats] of byPerson) {
      await deliver(userId, waitingBundle(chats, now), { kind: 'dm_waiting', key: `dm-waiting:${minute}` }, d);
      out.people += 1;
    }
  } catch (err) {
    console.error('[InstagramDM] waiting alerts failed (ignored):', err.message);
    Sentry.captureException(err, { tags: { component: 'instagram-dm', step: 'waiting-alerts' } });
  }
  return out;
}

export default { alertWaitingDms, waitingBundle };
