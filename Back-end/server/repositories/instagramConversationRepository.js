import InstagramConversation from '../models/InstagramConversation.js';
import { createConversationRepository } from './whatsappConversationRepository.js';

/**
 * Data access for Instagram chats: every write WhatsApp chats have (once-only message
 * claims, the reply lease, "a person got there first"), on Instagram's own collection,
 * plus the few things only Instagram needs.
 */
const base = createConversationRepository(InstagramConversation, {
  extraListFields: { username: 1 },
  searchFields: ['contactName', 'username'],
});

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
