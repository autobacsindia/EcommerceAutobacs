import InstagramConversation from '../models/InstagramConversation.js';
import { createConversationRepository } from './whatsappConversationRepository.js';
import { instagramChatChanged } from '../services/rexa/liveChats.js';

/**
 * Data access for Instagram chats: every write WhatsApp chats have (once-only message
 * claims, the reply lease, "a person got there first"), on Instagram's own collection,
 * plus the few things only Instagram needs.
 */
const base = createConversationRepository(InstagramConversation, {
  onChange: instagramChatChanged,
  extraListFields: { username: 1 },
  searchFields: ['contactName', 'username'],
});

/** Kept per chat: enough for every part of the last few replies. */
const MAX_INFLIGHT = 12;
const MAX_KEYS = 200;

const PROFILE_FIELDS = { username: 1, contactName: 1, profileCheckedAt: 1 };

const instagramConversationRepository = Object.assign(base, {
  profileOf: (id) => InstagramConversation.findById(id).select(PROFILE_FIELDS).lean(),

  setProfile: (id, { name = '', username = '' }, at = new Date()) => InstagramConversation.updateOne(
    { _id: id },
    {
      $set: {
        profileCheckedAt: at,
        ...(name ? { contactName: String(name).slice(0, 100) } : {}),
        ...(username ? { username: String(username).slice(0, 60) } : {}),
      },
    },
  ),

  /** Remember text we are about to send, so its echo is not mistaken for a person's reply. */
  noteInflight: (id, texts, at = new Date()) => InstagramConversation.updateOne(
    { _id: id },
    { $push: { inflight: { $each: texts.map((text) => ({ text, at })), $slice: -MAX_INFLIGHT } } },
  ),

  /** Remember message ids Instagram gave our sends: an echo of one is then a duplicate. */
  rememberSent: (id, waIds) => InstagramConversation.updateOne(
    { _id: id },
    { $push: { outboundKeys: { $each: waIds.map((w) => `wa:${w}`), $slice: -MAX_KEYS } } },
  ),

  /**
   * Instagram echoed a message we had marked "not confirmed": it did go out.
   * @returns {Promise<boolean>} true when a message was corrected.
   */
  async confirmSent(id, { text, waId, since }) {
    const which = { dir: 'out', state: 'failed', text, at: { $gte: since } };
    const res = await InstagramConversation.updateOne(
      { _id: id, messages: { $elemMatch: which } },
      {
        $set: { 'messages.$[m].state': 'sent', 'messages.$[m].waId': waId, needsHuman: false },
        $unset: { 'messages.$[m].note': '' },
      },
      { arrayFilters: [{ 'm.dir': 'out', 'm.state': 'failed', 'm.text': text, 'm.at': { $gte: since } }] },
    );
    return res.modifiedCount === 1;
  },

  /** START after STOP: back to the AI, but never over a pause a person made. */
  autoResumeOptOut: (id) => InstagramConversation.updateOne(
    { _id: id, paused: true, 'handoff.reason': 'opted_out' },
    { $set: { paused: false } },
  ),

  /**
   * The customer unsent a message: its text goes, and if nobody had answered it yet,
   * nobody will. @returns {Promise<boolean>} true when a message changed.
   */
  async removeInbound(id, waId) {
    const res = await InstagramConversation.updateOne(
      { _id: id, messages: { $elemMatch: { dir: 'in', waId, type: { $ne: 'deleted' } } } },
      {
        $set: {
          'messages.$[m].text': '',
          'messages.$[m].type': 'deleted',
          'messages.$[m].note': 'The customer deleted this message',
          'messages.$[p].state': 'skipped',
        },
        $unset: { 'messages.$[m].translation': '' },
      },
      { arrayFilters: [{ 'm.dir': 'in', 'm.waId': waId }, { 'p.dir': 'in', 'p.waId': waId, 'p.state': 'pending' }] },
    );
    return res.modifiedCount === 1;
  },
});

export default instagramConversationRepository;
