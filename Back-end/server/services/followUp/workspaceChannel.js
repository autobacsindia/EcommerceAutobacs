/**
 * Follow-up alerts on RV Workspace phones (services/workspacePush). Same key as
 * the panel's Inbox line (channels.inboxKey), so a replayed alert writes and
 * pushes nothing. A `remind` is a notification-centre line only, like the
 * panel (no push), matching the `push` channel's rule.
 */
import { notifyWorkspace } from '../workspacePush/index.js';

export function workspaceRows(alert, key) {
  return alert.recipients.map((u) => ({
    user: u._id,
    key,
    kind: alert.kind,
    ...(alert.delay.order ? { order: alert.delay.order } : { subject: alert.delay.subject, ref: alert.delay.ref }),
    title: alert.push?.title || alert.title,
    text: alert.push?.body || alert.text,
    pushable: alert.level !== 'remind',
  }));
}

export const makeWorkspaceChannel = (inboxKey) => Object.freeze({
  name: 'workspace',
  async send(alert) {
    const { pushed } = await notifyWorkspace(workspaceRows(alert, inboxKey(alert.delay.key, alert.level, alert.cycle)));
    return pushed;
  },
});
