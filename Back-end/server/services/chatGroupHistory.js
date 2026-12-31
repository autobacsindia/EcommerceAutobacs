/**
 * What was changed in a group, by whom and when: its Group info "Change history".
 * Read from the audit log, which never holds a message or anything typed.
 * For whoever runs the group. That an admin looked in is shown to admins only.
 */
import auditLogRepository from '../repositories/auditLogRepository.js';
import userRepository from '../repositories/userRepository.js';
import { fail, loadManageable, mayRunGroup } from './chatService.js';

export const HISTORY_PAGE = 30;

const JOIN_WORDS = { invite: 'only people added can join', ask: 'anyone at work can ask to join', open: 'anyone at work can join' };
const FIELD_WORDS = { name: 'the name', description: 'the description', whoPosts: 'who can send messages', whoEdits: 'who can change the details' };

/** "changed the name and who can send messages" */
function settingsText({ fields = [], whoJoins }) {
  const parts = fields.map((f) => FIELD_WORDS[f]).filter(Boolean);
  const changed = parts.length ? `changed ${parts.join(' and ')}` : '';
  const joining = whoJoins ? `set joining to: ${JOIN_WORDS[whoJoins] ?? whoJoins}` : '';
  return [changed, joining].filter(Boolean).join('; ') || 'changed the settings';
}

function sentence(details = {}, nameOf) {
  const who = nameOf(details.userId);
  const people = (details.userIds || []).map(nameOf).join(', ');
  const words = {
    created: 'created the group', deleted: 'deleted the group', restored: 'brought the group back', left: 'left the group',
    joined: 'joined the group', asked_to_join: 'asked to join', request_accepted: `let ${who} in`, request_declined: `did not let ${who} in`,
    members_added: `added ${people || 'people'}`, member_removed: `removed ${who}`,
    admin_added: `made ${who} a group admin`, admin_removed: `removed ${who} as group admin`,
    moderator_added: `made ${who} a moderator`, moderator_removed: `removed ${who} as moderator`,
    handed_over: `handed the group over to ${who}`, photo_changed: 'changed the photo', photo_removed: 'removed the photo',
    message_removed: `deleted a message from ${who}`,
    opened_by_admin: 'opened this chat without being in it', settings: settingsText(details),
  };
  return words[details.change] ?? 'changed the group';
}

export async function groupHistory(user, channelId, { before } = {}) {
  const channel = await loadManageable(user, channelId, mayRunGroup);
  const at = before ? new Date(before) : null;
  if (at && Number.isNaN(at.getTime())) throw fail('Invalid page', 400);
  const rows = await auditLogRepository.forRecord('ChatGroup', channel._id, {
    before: at, limit: HISTORY_PAGE, withoutAction: user.role === 'admin' ? null : 'VIEW',
  });
  const ids = new Set(rows.flatMap((r) => [r.user, r.details?.userId, ...(r.details?.userIds || [])]).filter(Boolean).map(String));
  const names = new Map((await userRepository.findDisplayByIds([...ids])).map((u) => [String(u._id), u.name]));
  const nameOf = (id) => names.get(String(id)) || 'someone';
  return {
    entries: rows.map((r) => ({ id: String(r._id), at: r.createdAt, by: r.user ? names.get(String(r.user)) || 'Someone' : 'Someone', text: sentence(r.details, nameOf) })),
    nextBefore: rows.length === HISTORY_PAGE ? rows[rows.length - 1].createdAt : null,
  };
}
