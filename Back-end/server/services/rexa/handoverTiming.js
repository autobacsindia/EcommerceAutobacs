import { isWithinSupportHours } from '../../config/supportHours.js';
import { AUTO_RESUME_REASONS } from '../../config/whatsappAssistant.js';

/**
 * WHEN the AI salesman may answer (AI_REPLY_STYLE=salesman). Pure functions with no
 * database or queue, shared by the reply job (services/rexa/replyService.js) and the
 * panel's countdown (chatPanelService.getChat), so both always agree.
 *
 * Owner 2026-12-16: "AI should only respond when the sales team is unavailable or not
 * actively handling the conversation ... If there is no response within a specified
 * time, AI can step in."
 */

/**
 * A message from a person on the team that counts as "someone is on this chat".
 * A reply that failed to send does not: the customer never got it, so the AI must not
 * stay quiet because of it (the customer would hear from nobody). `sending` counts —
 * it may already be on its way.
 */
export const isTeamMessage = (m) => m?.dir === 'out' && m.by === 'staff' && m.state !== 'failed';

/** salesman: how long a customer message written at `at` waits for a person. */
export const baseWaitMs = (config, at) => (isWithinSupportHours(at) ? config.salesWaitMs : config.salesWaitClosedMs);

/**
 * A team reply answers only what the customer wrote BEFORE it. Anything written after
 * it is still open, so the AI can step in if nobody answers that either.
 * @returns {{ answered: object[], open: object[] }}
 */
export function splitByTeamReply(conv, pending) {
  const lastTeamAt = (conv.messages || [])
    .filter(isTeamMessage)
    .reduce((max, m) => Math.max(max, new Date(m.at).getTime()), -Infinity);
  const isAnswered = (m) => new Date(m.at).getTime() <= lastTeamAt;
  return { answered: pending.filter(isAnswered), open: pending.filter((m) => !isAnswered(m)) };
}

/**
 * salesman: when the AI may answer the unanswered customer messages, or null when it
 * should not (a person already answered). Pure, so the panel shows the same countdown
 * the job obeys.
 *   due   ms timestamp: the newest message + the wait (or the grace, if a person is on it)
 *   why   'wait' | 'grace'
 */
export function aiReplyDue(conv, pending, config, now = new Date()) {
  const { open } = splitByTeamReply(conv, pending);
  if (!open.length) return null;
  const since = new Date(Math.min(...open.map((m) => new Date(m.at).getTime())));
  const human = humanOnChat(conv, since, config, now);
  const newestAt = new Date(open[open.length - 1].at);
  const base = baseWaitMs(config, newestAt);
  const grace = human.activeUntil ? Math.max(base, config.humanGraceMs) : 0;
  return { due: newestAt.getTime() + Math.max(base, grace), why: grace > base ? 'grace' : 'wait', name: human.name || null };
}

/**
 * A chat a person paused from the panel ("I'll handle this") goes back to the AI once
 * nobody from the team has written on it for `pauseResumeMs`. So does a chat the AI handed
 * over for a discount (owner 2026-12-21); with no team reply the time runs from the
 * hand-over. Any other hand-over (complaint, refund, payment…) waits for a person.
 * @returns {number|null} ms timestamp the pause ends, or null when it does not end by itself.
 */
export function pauseEndsAt(conv, config) {
  if (!conv?.paused || !AUTO_RESUME_REASONS.includes(conv.handoff?.reason) || !conv.handoff?.at) return null;
  const lastTeam = (conv.messages || [])
    .filter(isTeamMessage)
    .reduce((max, m) => Math.max(max, new Date(m.at).getTime()), new Date(conv.handoff.at).getTime());
  return lastTeam + config.pauseResumeMs;
}

/**
 * salesman: is a person handling this chat? Their latest panel reply decides.
 *   answered     a team reply came at or after the first unanswered customer message
 *   activeUntil  a team reply came within AI_HUMAN_ACTIVE_MINUTES (ms timestamp)
 */
export function humanOnChat(conv, since, config, now = new Date()) {
  const staff = (conv.messages || []).filter(isTeamMessage);
  if (!staff.length) return {};
  const last = staff.reduce((a, b) => (new Date(b.at) > new Date(a.at) ? b : a));
  const lastAt = new Date(last.at).getTime();
  const name = last.staffName || 'A team member';
  if (lastAt >= since.getTime()) return { answered: true, name, lastAt };
  const activeUntil = lastAt + config.humanActiveMs;
  return activeUntil > now.getTime() ? { activeUntil, name, lastAt } : {};
}

export default { isTeamMessage, splitByTeamReply, baseWaitMs, aiReplyDue, pauseEndsAt, humanOnChat };
