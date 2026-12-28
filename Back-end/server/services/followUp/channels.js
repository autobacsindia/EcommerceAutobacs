/**
 * How a follow-up alert reaches people. The sweep builds ONE alert per ladder
 * level and hands it to every registered channel; it never knows which exist.
 *
 *   inbox   a StaffTaskInbox line (kinds followup_due / followup_escalated) —
 *           /notifications/summary `alerts` → the panel's pop-up card
 *           (NewWorkPopup.tsx). Keyed per person per level per cycle, so a
 *           replayed alert can never make a second line.
 *   push    the phone/computer notification (pushService). Not for `remind`:
 *           a reminder is panel-only.
 *
 * Wave 2 piece E adds staff WhatsApp with registerFollowUpChannel(), without
 * touching the sweep. A channel is { name, send(alert) → Promise<number> }; a
 * channel that throws is logged and skipped — the others still go out.
 *
 * alert = { level, kind, delay (the row), cycle, recipients: [{ _id, role, name }],
 *           title, text, push: { title, body, tag } }
 */
import crypto from 'crypto';
import staffTaskInboxRepository from '../../repositories/staffTaskInboxRepository.js';
import { sendToUsers } from '../pushService.js';
import { makeWorkspaceChannel } from './workspaceChannel.js';
import { STAGE } from '../../utils/teamWorkflow.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** The Inbox key for one person's line of one level in one cycle (< 120 chars, stable). */
export const inboxKey = (delayKey, level, cycle) => `fu:${crypto.createHash('sha1')
  .update(`${delayKey}|${level}|${new Date(cycle).getTime()}`).digest('hex')}`;

/**
 * Where the line / notification opens: the order, in the panel the person uses.
 * An out-of-stock item waiting on the customer's answer opens on "Customer
 * decisions" with that order open, because that is the one team page every
 * person who may answer it has (a seller, the sales head, the marketing head) —
 * "Order processing" refuses the marketing head and has no wait / refund buttons.
 */
export const orderHref = (orderId, role, stage) => {
  const id = encodeURIComponent(idOf(orderId));
  if (role === 'admin') return `/admin/orders?order=${id}`;
  if (stage === STAGE.CUSTOMER_DECISION || stage === STAGE.CUSTOMER_PAYMENT) return `/team/decisions?order=${id}`;
  // The order itself, not the list it is in: the teams that work orders (accounts,
  // procurement, operations, the GTM head) all have this page.
  return id ? `/team/orders/${id}` : '/team/orders';
};

/**
 * Where any follow-up row opens: an order in its panel, or the link its source
 * stored on the row (hrefAdmin / hrefTeam) — the panel the person uses.
 */
export function rowHref(row, role) {
  if (!row.subject || row.subject === 'order') return orderHref(row.order, role, row.stage);
  return (role === 'admin' ? row.hrefAdmin : row.hrefTeam) || row.hrefAdmin || row.hrefTeam || (role === 'admin' ? '/admin' : '/team');
}

export const inboxChannel = Object.freeze({
  name: 'inbox',
  async send(alert) {
    const key = inboxKey(alert.delay.key, alert.level, alert.cycle);
    return staffTaskInboxRepository.insertMany(alert.recipients.map((u) => ({
      user: u._id,
      key,
      kind: alert.kind,
      ...(alert.delay.order ? { order: alert.delay.order } : {}),
      // An order row's link depends on the stage (orderHref), so it is stored too:
      // the panel pop-up opens exactly where the push notification does.
      href: rowHref(alert.delay, u.role),
      state: 'alert', // never in the task Inbox list or its badge (models/StaffTaskInbox.js)
      title: alert.title.slice(0, 200),
      text: alert.text.slice(0, 200),
    })));
  },
});

export const pushChannel = Object.freeze({
  name: 'push',
  async send(alert) {
    if (alert.level === 'remind') return 0;
    return sendToUsers(
      alert.recipients.map((u) => ({ userId: idOf(u._id), url: rowHref(alert.delay, u.role) })),
      alert.push,
    );
  },
});

/** RV Workspace phones (services/followUp/workspaceChannel.js). */
export const workspaceChannel = makeWorkspaceChannel(inboxKey);

const registry = new Map([[inboxChannel.name, inboxChannel], [pushChannel.name, pushChannel], [workspaceChannel.name, workspaceChannel]]);

/** Add (or replace, by name) a channel. */
export function registerFollowUpChannel(channel) {
  if (!channel || typeof channel.name !== 'string' || !channel.name || typeof channel.send !== 'function') {
    throw new Error('A follow-up channel needs a name and a send(alert) function.');
  }
  registry.set(channel.name, channel);
}

/** Test / rollback hook: remove a channel by name. */
export const unregisterFollowUpChannel = (name) => registry.delete(name);
export const followUpChannels = () => [...registry.values()];

/** Send through every channel. Returns { [channel]: count }; never throws. */
export async function dispatchAlert(alert, log = console.error) {
  const out = {};
  for (const ch of registry.values()) {
    try {
      out[ch.name] = Number(await ch.send(alert)) || 0;
    } catch (err) {
      out[ch.name] = 0;
      log(`[FollowUp] channel ${ch.name} failed for ${alert.delay.key} ${alert.level}:`, err.message);
    }
  }
  return out;
}

/**
 * A newer line for the same step replaces the older one for the same people: a
 * reminder and then the due line would otherwise show as two cards for one job.
 * `row` is the step as read BEFORE this level was claimed.
 */
export async function clearEarlierAlerts(row, recipients) {
  const keys = [...new Set((row.levelsReached || []).map((r) => inboxKey(row.key, r.level, r.cycle)))];
  return keys.length ? staffTaskInboxRepository.clearAlertKeys(recipients.map((u) => idOf(u._id)), keys) : 0;
}

/** The pop-up lines of a finished step, taken off the panel (they stay nowhere else). */
export async function clearAlertsFor(row) {
  const reached = row.levelsReached || [];
  if (!reached.length) return 0;
  const keys = [...new Set(reached.map((r) => inboxKey(row.key, r.level, r.cycle)))];
  const users = [...new Set(reached.flatMap((r) => (r.recipients || []).map(idOf)))];
  return staffTaskInboxRepository.clearAlertKeys(users, keys);
}
