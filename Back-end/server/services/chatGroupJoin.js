/**
 * Company groups: finding a group you are not in, and getting into it.
 *
 * Every group is private until whoever runs it opens it (ChatChannel.whoJoins).
 * An opened one is listed for everyone who works here — its name, description and
 * size, never a message, a file or who is in it. Joining makes the person an
 * ordinary member, so every other rule (chatService.canAccess, mayPost) applies
 * unchanged and there is no second kind of access.
 */
import mongoose from 'mongoose';
import chatRepository from '../repositories/chatRepository.js';
import userRepository from '../repositories/userRepository.js';
import { publishChatEvent } from './chatEvents.js';
import { pushConfigured, sendToUsers } from './pushService.js';
import { sendToPhones } from './chatPhonePush.js';
import {
  addSpaceMembers, audienceOf, channelNameFor, descriptionFor, fail, isAutomatic, isListed, loadManageable, mayManageMembers,
} from './chatService.js';

export const LISTED_GROUPS_MAX = 200;
/** People waiting on one group. Far above our size; stops a list growing without end. */
export const JOIN_REQUESTS_MAX = 100;

const idOf = (v) => String(v?._id ?? v);
const has = (ids, uid) => (ids || []).some((m) => idOf(m) === uid);
const asked = (channel, uid) => (channel.joinRequests || []).some((r) => idOf(r.user) === uid);

/** Every group opened to the company, and where I stand with it. */
export async function listCompanyGroups(user) {
  const [groups, everyone] = await Promise.all([chatRepository.findListedGroups(LISTED_GROUPS_MAX), userRepository.findChatUsers()]);
  const uid = idOf(user);
  return {
    groups: groups
      // Taken out of a built-in chat by the admin: not a door back in.
      .filter((c) => !has(c.removed, uid))
      .map((c) => ({
        id: idOf(c),
        name: channelNameFor(c, user),
        description: descriptionFor(c, user),
        audience: c.audience,
        key: c.key ?? null,
        memberCount: isAutomatic(c) ? everyone.filter((u) => isListed(u, c)).length : (c.members || []).length,
        whoJoins: c.whoJoins,
        state: isListed(user, c) ? 'in' : asked(c, uid) ? 'asked' : 'out',
      })),
  };
}

/** A group this person could get into. "Not found" for any other, so a private group is never confirmed to exist. */
async function loadListed(user, channelId) {
  const channel = mongoose.isValidObjectId(channelId) ? await chatRepository.findChannelById(channelId) : null;
  const listed = channel && channel.kind === 'space' && !channel.archived
    && ['ask', 'open'].includes(channel.whoJoins) && !has(channel.removed, idOf(user));
  if (!listed && !(channel && !channel.archived && channel.kind === 'space' && isListed(user, channel))) throw fail('Group not found', 404);
  return channel;
}

/** Join an open group, or ask to join one that takes requests. Doing it twice changes nothing. */
export async function joinGroup(user, channelId) {
  const channel = await loadListed(user, channelId);
  const id = idOf(channel);
  if (isListed(user, channel)) return { state: 'in', channelId: id };
  if (channel.whoJoins === 'open') {
    const joined = await chatRepository.joinGroup(channel._id, user._id);
    if (!joined) throw fail('This group just changed who can join. Please look again.', 409);
    await publishChatEvent({ type: 'channel', channelId: id, route: audienceOf(joined) });
    return { state: 'in', channelId: id, joined: true };
  }
  if (asked(channel, idOf(user))) return { state: 'asked', channelId: id };
  if ((channel.joinRequests || []).length >= JOIN_REQUESTS_MAX) throw fail('Too many people are waiting to join this group. Please ask its admin.', 409);
  const updated = await chatRepository.askToJoin(channel._id, user._id, { at: new Date(), max: JOIN_REQUESTS_MAX });
  if (updated) {
    await publishChatEvent({ type: 'channel', channelId: id, route: audienceOf(updated) });
    void alertManagers(updated, user);
  }
  return { state: 'asked', channelId: id, ...(updated ? { asked: true } : {}) };
}

/** Take back my request. */
export async function withdrawJoin(user, channelId) {
  const channel = await loadListed(user, channelId);
  const updated = await chatRepository.dropJoinRequest(channel._id, user._id);
  if (updated) await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(updated) });
  return { state: isListed(user, channel) ? 'in' : 'out', channelId: idOf(channel) };
}

/** Let someone who asked in, or not. Two people answering at once is safe: the second finds no request. */
export async function answerJoin(user, channelId, personId, accept) {
  const channel = await loadManageable(user, channelId, mayManageMembers);
  if (!asked(channel, String(personId))) throw fail('Someone already answered this request', 409);
  if (!accept) {
    const updated = await chatRepository.dropJoinRequest(channel._id, personId);
    if (updated) await publishChatEvent({ type: 'channel', channelId: idOf(channel), route: audienceOf(updated) });
    return { accepted: false };
  }
  await addSpaceMembers(user, channelId, [String(personId)]); // checks they still work here; clears the request
  void alertPeople([{ _id: personId }], channel, { title: channelNameFor(channel, null), body: 'You are in. You can read and write in this group now.' });
  return { accepted: true };
}

async function alertManagers(channel, who) {
  try {
    const automatic = isAutomatic(channel);
    // The admin runs the built-in chats; a group people made is looked after by its own people.
    const people = (await userRepository.findChatUsers()).filter((u) => mayManageMembers(u, channel) && (automatic || isListed(u, channel)));
    await alertPeople(people, channel, { title: channelNameFor(channel, null), body: `${who.name || 'Someone'} asked to join. Open Group info to answer.` });
  } catch (err) {
    console.error('[chat] join request alert failed (ignored):', err.message);
  }
}

async function alertPeople(people, channel, message) {
  const id = idOf(channel);
  try {
    await Promise.all([
      sendToPhones(people.map((u) => ({ userId: idOf(u), data: { type: 'chat', channelId: id, reason: 'message' } })), message),
      pushConfigured()
        ? sendToUsers(people.map((u) => ({ userId: idOf(u), url: `${u.role === 'admin' ? '/admin/chat' : '/team/chat'}?c=${id}` })), { ...message, tag: `chat-join-${id}` })
        : null,
    ]);
  } catch (err) {
    console.error('[chat] join alert failed (ignored):', err.message);
  }
}
