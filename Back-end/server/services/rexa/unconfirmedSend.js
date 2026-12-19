/**
 * A panel reply Waplify did not answer in time (owner 2026-12-19: "sure" to …8589 at
 * 10:51 IST sat as "Not delivered — may or may not have reached the customer").
 *
 * A timeout leaves us not knowing. Waplify settles it for us: every message it really
 * sends comes back as a `message.sent` webhook (services/rexa/inboxSendService.js), and
 * panel sends are echoed exactly like inbox sends. So:
 *
 *   0 – MATCH_WINDOW_MS     an echo for this chat with an id we do not know is THIS
 *                           message: it becomes "sent" with that id — not a second
 *                           "[Sent from the Waplify inbox]" bubble.
 *   0 – CHECKING_WINDOW_MS  the panel shows it as "Sending…, checking" and asks staff
 *                           not to send it again yet. Longer than the match window
 *                           plus the echo job's own delay, so a late echo still lands
 *                           before the panel gives its verdict.
 *   after that, no echo     "Not sent", and staff can send it again.
 *
 * Stored as state `failed` + `unconfirmed: true`; only what the panel shows changes with
 * time (no job needed — the panel's fallback poll picks the verdict up).
 */
export const MATCH_WINDOW_MS = 2 * 60 * 1000;
// Must stay > MATCH_WINDOW_MS + inboxSendService's CHECK_DELAY_MS (20 s); a test holds it.
export const CHECKING_WINDOW_MS = 3 * 60 * 1000;

export const CHECKING_NOTE = 'WhatsApp was slow to answer. Checking whether it went out (up to 3 minutes): please do not send it again yet.';
export const NOT_SENT_NOTE = 'Not sent: WhatsApp did not answer, and has not confirmed sending it since. Send it again.';

/**
 * What the panel shows for a stored message, at `now`. Only an unconfirmed send changes.
 * @param {{state: string, note?: string, unconfirmed?: boolean, at: Date|string}} m
 * @returns {{state: string, note: string|null}}
 */
export function shownState(m, now = new Date()) {
  if (!(m.state === 'failed' && m.unconfirmed)) return { state: m.state, note: m.note || null };
  const age = now.getTime() - new Date(m.at).getTime();
  return age < CHECKING_WINDOW_MS
    ? { state: 'sending', note: CHECKING_NOTE }
    : { state: 'failed', note: NOT_SENT_NOTE };
}

export default { shownState, MATCH_WINDOW_MS, CHECKING_WINDOW_MS, CHECKING_NOTE, NOT_SENT_NOTE };
