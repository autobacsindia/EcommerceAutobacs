/**
 * The Instagram chat behind a lead, read only. Its own small file on purpose: the lead
 * service is loaded by the AI's tools (rexa/tools → sprocket/tools → teamLeadService), so
 * it must never import dmPanelService or dmChannel, which load the AI back again.
 */
import conversations from '../../repositories/instagramConversationRepository.js';
import { previewOf, windowClosesAt } from '../rexa/chatPanelService.js';

export const profileUrl = (c) => (/^[A-Za-z0-9._]{1,60}$/.test(c.username || '') ? `https://www.instagram.com/${c.username}/` : null);

/** For the lead's card: when they last wrote, waiting or not, and until when we may reply. */
export async function dmForLead(chatId, now = new Date()) {
  const c = await conversations.summaryOf(`ig:${chatId}`);
  if (!c) return null;
  return { id: chatId, needsHuman: !!c.needsHuman, lastMessageAt: c.lastMessageAt, preview: previewOf(c), profileUrl: profileUrl(c), replyUntil: windowClosesAt(c, now) };
}
